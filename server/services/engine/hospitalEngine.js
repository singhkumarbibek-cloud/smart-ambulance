/**
 * hospitalEngine.js — Hospital Recommendation Engine
 * --------------------------------------------------
 * Hard filters (a hospital MUST satisfy all of these to be a full match):
 *   F1. It offers ALL required facilities.
 *   F2. available_beds > 0.
 *   F3. icu_available > 0 when ICU is required (facilities includes "ICU").
 *
 * Scoring for full matches:
 *   score = travel ETA minutes (patient -> hospital) + low-bed penalty
 *   Low-bed penalty: <= 5 free beds -> +6 min, <= 10 free beds -> +3 min, else 0.
 *   Lower score is better. Top 3 full matches are returned with reasons.
 *
 * No full match:
 *   If no hospital passes every hard filter, the engine sets noFullMatch=true,
 *   provides a clear warning, and ranks the "best partial matches" by
 *   (number of missing items, score). Each partial match lists exactly what is
 *   missing: facilities (e.g. "Burns"), "ICU bed" or "No beds available".
 */
const { defaultRouter, round } = require("./geo");

/** Low-bed penalty table: fewer free beds => higher penalty (in equivalent ETA minutes). */
const LOW_BED_THRESHOLDS = [
  { maxBeds: 5, penaltyMin: 6 },
  { maxBeds: 10, penaltyMin: 3 },
];

/** Maximum number of recommendations returned per list. */
const TOP_N = 3;

/** Penalty (minutes) for a given number of available general beds. */
function bedPenalty(availableBeds) {
  for (const rule of LOW_BED_THRESHOLDS) {
    if (availableBeds <= rule.maxBeds) return rule.penaltyMin;
  }
  return 0;
}

/** Clean + de-duplicate the requested facility list. */
function normalizeFacilities(facilities) {
  if (!Array.isArray(facilities)) return [];
  return [...new Set(facilities.filter((f) => typeof f === "string" && f.trim() !== ""))];
}

/**
 * Rank hospitals for an emergency patient.
 *
 * @param {{lat:number,lng:number,facilities:string[],traffic:"Low"|"Medium"|"High"}} emergency
 * @param {Array} hospitals  rows/objects with {id,name,lat,lng,available_beds,icu_available,icu_total,facilities[],...}
 * @param {{router?:Function, topN?:number}} [options]
 */
async function recommendHospitals(emergency, hospitals = [], options = {}) {
  const router = options.router || defaultRouter;
  const topN = options.topN || TOP_N;
  const patient = { lat: Number(emergency.lat) || 0, lng: Number(emergency.lng) || 0 };
  const traffic = emergency.traffic || "Medium";
  const required = normalizeFacilities(emergency.facilities);
  const icuNeeded = required.includes("ICU");

  // Partition hospitals using the HARD FILTERS first (no routing call needed).
  const fullCandidates = [];
  const partialCandidates = [];

  for (const hospital of hospitals) {
    const hFacilities = Array.isArray(hospital.facilities)
      ? hospital.facilities
      : JSON.parse(hospital.facilities || "[]");

    const missing = required.filter((f) => !hFacilities.includes(f));
    const bedsOk = hospital.available_beds > 0;
    const icuOk = !icuNeeded || hospital.icu_available > 0;

    if (missing.length === 0 && bedsOk && icuOk) {
      fullCandidates.push(hospital);
    } else {
      // Build an explicit list of what this hospital is missing (for the partial-match warning).
      const missingItems = [...missing];
      if (icuNeeded && hFacilities.includes("ICU") && !icuOk) missingItems.push("ICU bed");
      if (!bedsOk) missingItems.push("No beds available");
      partialCandidates.push({ hospital, missingItems });
    }
  }

  // Score full matches (ETA from patient -> hospital + low-bed penalty).
  const fullRanked = await Promise.all(
    fullCandidates.map(async (hospital) => {
      const route = await router(patient, { lat: hospital.lat, lng: hospital.lng }, traffic);
      const penaltyMin = bedPenalty(hospital.available_beds);
      const score = round(route.durationMin + penaltyMin, 2);
      const facilityList = required.length ? required.join(", ") : "no specific facility";
      const icuText =
        icuNeeded || hospital.icu_available > 0 ? `, ${hospital.icu_available} ICU beds free` : "";
      const reason =
        `Has all required facilities (${facilityList}), ${hospital.available_beds} of ${hospital.total_beds} ` +
        `beds free${icuText}; ETA ${route.durationMin} min from the patient` +
        (penaltyMin ? `, including +${penaltyMin} min low-bed penalty.` : ".");

      return {
        hospital,
        distanceKm: route.distanceKm,
        etaMin: route.durationMin,
        penaltyMin,
        score,
        facilitiesMatched: required,
        reason,
        routeSource: route.source,
        geometry: route.geometry,
      };
    })
  );

  fullRanked.sort(
    (a, b) =>
      a.score - b.score ||
      a.etaMin - b.etaMin ||
      b.hospital.available_beds - a.hospital.available_beds ||
      Number(a.hospital.id || 0) - Number(b.hospital.id || 0)
  );

  const fullMatches = fullRanked.slice(0, topN);
  const noFullMatch = fullRanked.length === 0;

  // Only when nobody passes every hard filter do we rank the partial matches.
  let partialRanked = [];
  if (noFullMatch) {
    partialRanked = await Promise.all(
      partialCandidates.map(async ({ hospital, missingItems }) => {
        const hFacilities = Array.isArray(hospital.facilities)
          ? hospital.facilities
          : JSON.parse(hospital.facilities || "[]");
        const route = await router(patient, { lat: hospital.lat, lng: hospital.lng }, traffic);
        const penaltyMin = bedPenalty(hospital.available_beds);
        const score = round(route.durationMin + penaltyMin, 2);
        const missingText = missingItems.length
          ? `Missing: ${missingItems.join(", ")}`
          : "Meets every requirement";

        return {
          hospital,
          distanceKm: route.distanceKm,
          etaMin: route.durationMin,
          penaltyMin,
          score,
          missing: missingItems,
          facilitiesPresent: hFacilities,
          reason: `${missingText}; ETA ${route.durationMin} min (${route.distanceKm} km) from the patient.`,
          routeSource: route.source,
          geometry: route.geometry,
        };
      })
    );

    // Fewest missing items first, then best score.
    partialRanked.sort(
      (a, b) =>
        a.missing.length - b.missing.length ||
        a.score - b.score ||
        a.etaMin - b.etaMin ||
        Number(a.hospital.id || 0) - Number(b.hospital.id || 0)
    );
  }

  const partialMatches = partialRanked.slice(0, topN);

  let warning = null;
  if (noFullMatch) {
    if (partialRanked.length === 0) {
      warning = "No hospitals are registered in the system. Add a hospital before dispatching.";
    } else {
      const needText = required.length ? required.join(" + ") : "an available bed";
      warning =
        `No hospital meets all requirements (${needText}). ` +
        `Showing the best partial match${partialMatches.length > 1 ? "es" : ""} — check the missing facilities/beds below before taking a decision.`;
    }
  }

  return {
    fullMatches,
    fullRanked,
    partialMatches,
    partialRanked,
    noFullMatch,
    warning,
    requiredFacilities: required,
    icuNeeded,
    totalHospitals: hospitals.length,
    topN,
  };
}

module.exports = {
  LOW_BED_THRESHOLDS,
  TOP_N,
  bedPenalty,
  normalizeFacilities,
  recommendHospitals,
};
