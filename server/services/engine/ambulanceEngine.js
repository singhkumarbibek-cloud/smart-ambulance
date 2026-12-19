/**
 * ambulanceEngine.js — Ambulance Recommendation Engine
 * ----------------------------------------------------
 * Rules (matching the project synopsis):
 *   1. Only ambulances whose status is "Available" are considered.
 *   2. ETA minutes (ambulance -> patient) is computed with the router
 *      (OSRM road ETA, or Haversine x 1.3 fallback with traffic speed).
 *   3. ALS is required when:
 *        - severity === "Critical", OR
 *        - category is "Heart Attack" or "Stroke" (even if severity is lower).
 *      If the ambulance type does not satisfy an ALS requirement, a fixed
 *      additive penalty (ALS_MISMATCH_PENALTY_MIN) is added to its score.
 *   4. Score = ETA minutes + (type mismatch ? penalty : 0). Lower score is better.
 *   5. The top 3 ambulances (with distance, ETA, type and a reason sentence)
 *      are returned, plus the full ranking for evaluation/verification.
 *
 * The router is injectable so unit tests and the evaluation page can run
 * offline & deterministically with fallbackRouter.
 */
const { defaultRouter, round } = require("./geo");
const { CATEGORY_FACILITIES, ALS_REQUIRED_CATEGORIES } = require("../../../seed/data");

/**
 * Penalty (in equivalent ETA minutes) when a BLS ambulance is used where ALS is required.
 * 20 minutes is deliberately strong: a BLS unit lacks paramedics / advanced life support,
 * so an ALS ambulance is preferred unless it is dramatically farther away.
 */
const ALS_MISMATCH_PENALTY_MIN = 20;

/** Maximum number of recommendations returned to the caller. */
const TOP_N = 3;

/** True when the emergency needs an Advanced Life Support (ALS) ambulance. */
function requiresALS(category, severity) {
  return severity === "Critical" || ALS_REQUIRED_CATEGORIES.includes(category);
}

/** Human-readable reason why ALS is required (used in the "why recommended" sentence). */
function alsReasonText(category, severity) {
  if (ALS_REQUIRED_CATEGORIES.includes(category) && severity !== "Critical") {
    return `${category} cases require ALS even at ${severity} severity`;
  }
  return `a ${severity} patient requires ALS`;
}

/**
 * Default facilities auto-selected for a category + severity (also sent to the UI via /api/meta).
 * Critical emergencies also need ICU.
 */
function autoFacilities(category, severity) {
  const base = Array.isArray(CATEGORY_FACILITIES[category]) ? [...CATEGORY_FACILITIES[category]] : [];
  if (severity === "Critical" && !base.includes("ICU")) base.push("ICU");
  return base;
}

/**
 * Rank available ambulances for an emergency.
 *
 * @param {{lat:number,lng:number,category:string,severity:string,traffic:"Low"|"Medium"|"High"}} emergency
 * @param {Array} ambulances  rows/objects with {id, vehicle_number, type, lat, lng, status,...}
 * @param {{router?:Function, topN?:number}} [options]
 */
async function recommendAmbulances(emergency, ambulances = [], options = {}) {
  const router = options.router || defaultRouter;
  const topN = options.topN || TOP_N;
  const patient = { lat: numberOr(emergency.lat, 0), lng: numberOr(emergency.lng, 0) };
  const traffic = emergency.traffic || "Medium";
  const needALS = requiresALS(emergency.category, emergency.severity);

  // HARD FILTER: only Available ambulances can be dispatched.
  const available = ambulances.filter((a) => a.status === "Available");

  // Score every available ambulance in parallel (routing calls are I/O bound).
  const ranked = await Promise.all(
    available.map(async (amb) => {
      const route = await router({ lat: amb.lat, lng: amb.lng }, patient, traffic);
      const typeMatch = !needALS || amb.type === "ALS";
      const penaltyMin = typeMatch ? 0 : ALS_MISMATCH_PENALTY_MIN;
      const score = round(route.durationMin + penaltyMin, 2);

      let reason;
      if (typeMatch && needALS) {
        reason =
          `Available ${amb.type} ambulance ${amb.vehicle_number}, ${route.distanceKm} km away with ETA ` +
          `${route.durationMin} min — matches the ALS requirement because ${alsReasonText(emergency.category, emergency.severity)}.`;
      } else if (typeMatch) {
        reason =
          `Available ${amb.type} ambulance ${amb.vehicle_number}, ${route.distanceKm} km away with ETA ` +
          `${route.durationMin} min — suitable for ${emergency.severity || "this"} ${emergency.category || "emergency"} (ALS not required).`;
      } else {
        reason =
          `${amb.type} ambulance ${amb.vehicle_number} is close (${route.distanceKm} km, ETA ${route.durationMin} min) ` +
          `but BLS cannot meet the ALS requirement (${alsReasonText(emergency.category, emergency.severity)}), ` +
          `so +${ALS_MISMATCH_PENALTY_MIN} min penalty is added.`;
      }

      return {
        ambulance: amb,
        distanceKm: route.distanceKm,
        etaMin: route.durationMin,
        score,
        penaltyMin,
        typeMatch,
        requiresALS: needALS,
        reason,
        routeSource: route.source,
        geometry: route.geometry,
      };
    })
  );

  // Lowest score first. Tie-breakers keep the ordering deterministic.
  ranked.sort(
    (a, b) =>
      a.score - b.score ||
      a.etaMin - b.etaMin ||
      Number(a.ambulance.id || 0) - Number(b.ambulance.id || 0)
  );

  const recommendations = ranked.slice(0, topN);
  const alsAvailable = available.some((a) => a.type === "ALS");

  let warning = null;
  if (available.length === 0) {
    warning = "No ambulance is currently Available. Please try again once a unit is free.";
  } else if (needALS && !alsAvailable) {
    warning =
      "No ALS ambulance is Available right now. BLS ambulances are shown with a penalty — " +
      "basic life support only, paramedic support may be limited.";
  }

  return {
    recommendations,
    ranked, // full eligible ranking (used for verification in the evaluation page)
    eligibleCount: ranked.length,
    totalFleet: ambulances.length,
    requiresALS: needALS,
    noAvailable: available.length === 0,
    alsAvailable,
    warning,
    topN,
  };
}

function numberOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

module.exports = {
  ALS_MISMATCH_PENALTY_MIN,
  TOP_N,
  requiresALS,
  autoFacilities,
  recommendAmbulances,
};
