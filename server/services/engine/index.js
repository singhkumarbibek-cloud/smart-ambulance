/**
 * index.js — Recommendation orchestrator.
 *
 * Runs the ambulance engine and the hospital engine in parallel (they are
 * independent), measures the total engine time in milliseconds and combines
 * the results into the shape consumed by the dashboard API and the evaluation page.
 *
 * Total response time (shown on the dashboard) =
 *     best ambulance ETA (ambulance -> patient)
 *   + best hospital ETA  (patient -> hospital)
 */
const { performance } = require("perf_hooks");
const { defaultRouter, round } = require("./geo");
const { recommendAmbulances, autoFacilities, requiresALS, ALS_MISMATCH_PENALTY_MIN } = require("./ambulanceEngine");
const { recommendHospitals, bedPenalty, normalizeFacilities } = require("./hospitalEngine");

/**
 * Combine route sources so the UI can show whether OSRM or the offline
 * Haversine fallback produced the ETAs.
 */
function combineRoutingSources(lists) {
  const sources = new Set();
  for (const list of lists) {
    for (const item of list || []) {
      if (item && item.routeSource) sources.add(item.routeSource);
    }
  }
  if (sources.size === 0) return "none";
  if (sources.size === 1) return [...sources][0];
  return "mixed";
}

/**
 * Run both recommendation engines for one emergency.
 *
 * @param {{lat:number,lng:number,category:string,severity:string,facilities:string[],traffic:string}} emergency
 * @param {{ambulances:Array, hospitals:Array}} data
 * @param {{router?:Function, topN?:number}} [options]
 */
async function recommendEmergency(emergency, data, options = {}) {
  const startedAt = performance.now();
  const router = options.router || defaultRouter;

  const facilities = normalizeFacilities(emergency.facilities);
  const normalizedEmergency = {
    lat: Number(emergency.lat),
    lng: Number(emergency.lng),
    category: emergency.category || "Other",
    severity: emergency.severity || "Serious",
    traffic: emergency.traffic || "Medium",
    facilities,
  };

  // Both engines only READ the data, so run them concurrently.
  const [ambulanceResult, hospitalResult] = await Promise.all([
    recommendAmbulances(normalizedEmergency, data.ambulances || [], { router, topN: options.topN }),
    recommendHospitals(normalizedEmergency, data.hospitals || [], { router, topN: options.topN }),
  ]);

  const engineTimeMs = round(performance.now() - startedAt, 2);

  const bestAmbulance = ambulanceResult.recommendations[0] || null;
  const bestHospital = hospitalResult.fullMatches[0] || null;
  const bestPartialHospital = hospitalResult.partialMatches[0] || null;

  // Total time is only meaningful when a fully suitable hospital exists.
  const totalTimeMin =
    bestAmbulance && bestHospital ? round(bestAmbulance.etaMin + bestHospital.etaMin, 2) : null;

  const warnings = [];
  if (ambulanceResult.warning) warnings.push(ambulanceResult.warning);
  if (hospitalResult.warning) warnings.push(hospitalResult.warning);

  const routingSource = combineRoutingSources([
    ambulanceResult.ranked,
    hospitalResult.fullRanked,
    hospitalResult.partialRanked,
  ]);

  return {
    engineTimeMs,
    routingSource,
    requiresALS: ambulanceResult.requiresALS,
    facilitiesRequired: facilities,
    icuNeeded: hospitalResult.icuNeeded,
    totalTimeMin,
    bestAmbulance,
    bestHospital,
    bestPartialHospital,
    warnings,
    ambulances: {
      recommendations: ambulanceResult.recommendations,
      eligibleCount: ambulanceResult.eligibleCount,
      totalFleet: ambulanceResult.totalFleet,
      requiresALS: ambulanceResult.requiresALS,
      noAvailable: ambulanceResult.noAvailable,
      alsAvailable: ambulanceResult.alsAvailable,
      warning: ambulanceResult.warning,
      // Full ranking is only attached when the caller asks for it (evaluation page).
      ...(options.includeRanked ? { ranked: ambulanceResult.ranked } : {}),
    },
    hospitals: {
      fullMatches: hospitalResult.fullMatches,
      partialMatches: hospitalResult.partialMatches,
      noFullMatch: hospitalResult.noFullMatch,
      warning: hospitalResult.warning,
      requiredFacilities: hospitalResult.requiredFacilities,
      icuNeeded: hospitalResult.icuNeeded,
      totalHospitals: hospitalResult.totalHospitals,
      ...(options.includeRanked
        ? { fullRanked: hospitalResult.fullRanked, partialRanked: hospitalResult.partialRanked }
        : {}),
    },
  };
}

module.exports = {
  recommendEmergency,
  autoFacilities,
  requiresALS,
  ALS_MISMATCH_PENALTY_MIN,
  bedPenalty,
  normalizeFacilities,
};
