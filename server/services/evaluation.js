/**
 * evaluation.js — Testing & Evaluation service.
 *
 * Runs the recommendation engine on the 10 simulated emergency scenarios using
 * a CLEAN COPY of the seed dataset every time (no live DB state is touched).
 *
 * The offline Haversine fallback router is used here on purpose:
 *   - deterministic results on every run (no network dependency),
 *   - very fast execution, so the measured engine time is not dominated by
 *     internet latency.
 *
 * For each scenario we verify the rules from the synopsis:
 *   - only Available ambulances are recommended,
 *   - ALS is used when required (Critical / Heart Attack / Stroke),
 *   - the top ambulance has the lowest score,
 *   - the hospital offers ALL required facilities, beds > 0, ICU > 0 if needed,
 *   - the top hospital has the lowest score (or best partial match is chosen),
 *   - the expected ambulance + hospital match the actual recommendation,
 *   - at most 3 recommendations are returned,
 *   - the no-full-match warning + missing items are correct.
 *
 * Decision-time comparison:
 *   prototype time (sec) = form-entry time (constant) + measured engine time (ms -> sec)
 *   time saved (%)        = (manual time - prototype time) / manual time * 100
 */
const { performance } = require("perf_hooks");
const { recommendEmergency } = require("./engine");
const { fallbackRouter, round } = require("./engine/geo");
const { SCENARIOS, SEED_AMBULANCES, SEED_HOSPITALS } = require("../../seed/data");

/** Average time (seconds) a dispatcher needs to type the emergency details into the form. */
const FORM_ENTRY_TIME_SEC = Number(process.env.FORM_ENTRY_TIME_SEC) || 20;

/** Fresh deep copy of the seed fleet + hospitals (ids are added for deterministic tie-breaks). */
function cleanSeedData() {
  return {
    ambulances: SEED_AMBULANCES.map((a, index) => ({ ...a, id: index + 1 })),
    hospitals: SEED_HOSPITALS.map((h, index) => ({
      ...h,
      id: index + 1,
      facilities: [...h.facilities],
    })),
  };
}

/** Merge user-edited manual times with the scenario defaults (clamped to 1..3600 sec). */
function normalizeManualTimes(manualTimes = {}) {
  const out = {};
  for (const scenario of SCENARIOS) {
    const value = Number(manualTimes[scenario.id]);
    out[scenario.id] = Number.isFinite(value) && value > 0 ? Math.min(value, 3600) : scenario.manualTimeSec;
  }
  return out;
}

/** Scenarios enriched with the currently saved manual selection times. */
function getScenarios(manualTimes = {}) {
  const times = normalizeManualTimes(manualTimes);
  return SCENARIOS.map((s) => ({
    ...s,
    facilities: [...s.facilities],
    expectedMissing: [...s.expectedMissing],
    manualTimeSec: times[s.id],
  }));
}

function makeCheck(rule, expected, actual, pass) {
  return { rule, expected, actual, pass: Boolean(pass) };
}

/**
 * Execute all 10 scenarios and return detailed results + summary.
 * @param {Object<string, number>} [manualTimes]  e.g. { S01: 95, S02: 110, ... }
 */
async function runEvaluation(manualTimes = {}) {
  const times = normalizeManualTimes(manualTimes);
  const results = [];

  for (const scenario of SCENARIOS) {
    const data = cleanSeedData(); // clean copy for every scenario
    const emergency = {
      lat: scenario.lat,
      lng: scenario.lng,
      category: scenario.category,
      severity: scenario.severity,
      facilities: [...scenario.facilities],
      traffic: scenario.traffic,
    };

    const engineStarted = performance.now();
    const result = await recommendEmergency(emergency, data, {
      router: fallbackRouter,
      includeRanked: true,
    });
    const engineTimeMs = round(performance.now() - engineStarted, 3);

    const amb = result.ambulances;
    const hosp = result.hospitals;
    const bestAmb = result.bestAmbulance;
    const bestHosp = result.bestHospital;
    const bestPartial = result.bestPartialHospital;
    const needALS = result.requiresALS;
    const required = result.facilitiesRequired;

    const checks = [];

    /* 1 — Only Available ambulances */
    const recs = amb.recommendations;
    checks.push(
      makeCheck(
        "Available ambulance only",
        "All recommended ambulances have status Available",
        recs.length ? `${recs.length} recommended, all Available` : "No Available ambulance",
        recs.length > 0 && recs.every((r) => r.ambulance.status === "Available")
      )
    );

    /* 2 — ALS requirement */
    checks.push(
      makeCheck(
        "ALS requirement",
        needALS ? "ALS ambulance" : "ALS not required",
        bestAmb ? `${bestAmb.ambulance.type} (${bestAmb.ambulance.vehicle_number})` : "None",
        Boolean(bestAmb) && (!needALS || bestAmb.ambulance.type === "ALS")
      )
    );

    /* 3 — Top ambulance has the lowest score among all eligible ambulances */
    const rankedAmb = amb.ranked || [];
    const ambScoresSorted = rankedAmb.every((r, i) => i === 0 || rankedAmb[i - 1].score <= r.score);
    checks.push(
      makeCheck(
        "Lowest ambulance score",
        "Top ambulance has the minimum score among Available units",
        bestAmb ? `${bestAmb.ambulance.vehicle_number} — score ${bestAmb.score}` : "None",
        Boolean(bestAmb) && rankedAmb.length > 0 && ambScoresSorted && bestAmb.score === rankedAmb[0].score
      )
    );

    /* 4 — Facility filter / no-full-match warning */
    let facilityExpected;
    let facilityActual;
    let facilityPass;
    if (scenario.expectNoFullMatch) {
      facilityExpected = `No full match warning + partial match missing: ${scenario.expectedMissing.join(", ")}`;
      const partialMissing = bestPartial ? bestPartial.missing : [];
      facilityActual = hosp.noFullMatch && bestPartial
        ? `${bestPartial.hospital.name} — missing: ${partialMissing.join(", ")}`
        : "Full match found / no partial match";
      facilityPass =
        hosp.noFullMatch === true &&
        Boolean(result.warnings.find((w) => /no hospital meets all requirements/i.test(w))) &&
        Boolean(bestPartial) &&
        scenario.expectedMissing.every((m) => partialMissing.includes(m));
    } else {
      facilityExpected = `All required facilities: ${required.length ? required.join(", ") : "(none)"}`;
      facilityActual = bestHosp
        ? `${bestHosp.hospital.name} — ${required.length ? required.join(", ") : "no specific facility"}`
        : "No full match";
      facilityPass = Boolean(bestHosp) && required.every((f) => bestHosp.hospital.facilities.includes(f));
    }
    checks.push(makeCheck("Required facilities", facilityExpected, facilityActual, facilityPass));

    /* 5 — Beds available */
    const bedsPass = scenario.expectNoFullMatch ? true : Boolean(bestHosp && bestHosp.hospital.available_beds > 0);
    checks.push(
      makeCheck(
        "Beds available (> 0)",
        scenario.expectNoFullMatch ? "N/A — no full match" : "Hospital has at least 1 free bed",
        scenario.expectNoFullMatch
          ? "N/A — warning shown instead"
          : bestHosp
            ? `${bestHosp.hospital.available_beds} beds free at ${bestHosp.hospital.name}`
            : "None",
        bedsPass
      )
    );

    /* 6 — ICU beds available when ICU is required */
    const icuPass = scenario.expectNoFullMatch
      ? true
      : !result.icuNeeded || Boolean(bestHosp && bestHosp.hospital.icu_available > 0);
    checks.push(
      makeCheck(
        "ICU beds (when ICU needed)",
        scenario.expectNoFullMatch
          ? "N/A — no full match"
          : result.icuNeeded
            ? "Hospital has at least 1 free ICU bed"
            : "ICU not required",
        scenario.expectNoFullMatch
          ? "N/A — warning shown instead"
          : bestHosp
            ? `${bestHosp.hospital.icu_available} ICU beds free${result.icuNeeded ? "" : " (not required)"}`
            : "None",
        icuPass
      )
    );

    /* 7 — Top hospital has the lowest score (or best partial match) */
    let hospScorePass;
    let hospScoreActual;
    let hospScoreExpected;
    if (scenario.expectNoFullMatch) {
      const partial = hosp.partialRanked || [];
      const sorted = partial.every((r, i) => i === 0 || partial[i - 1].missing.length <= r.missing.length);
      hospScoreExpected = "Partial match with the fewest missing items (then lowest score)";
      hospScoreActual = bestPartial
        ? `${bestPartial.hospital.name} — ${bestPartial.missing.length} missing (score ${bestPartial.score})`
        : "None";
      hospScorePass = Boolean(bestPartial) && sorted && bestPartial.missing.length === partial[0].missing.length;
    } else {
      const full = hosp.fullRanked || [];
      const sorted = full.every((r, i) => i === 0 || full[i - 1].score <= r.score);
      hospScoreExpected = "Top hospital has the minimum score among full matches";
      hospScoreActual = bestHosp ? `${bestHosp.hospital.name} — score ${bestHosp.score}` : "None";
      hospScorePass = Boolean(bestHosp) && full.length > 0 && sorted && bestHosp.score === full[0].score;
    }
    checks.push(makeCheck("Lowest hospital score", hospScoreExpected, hospScoreActual, hospScorePass));

    /* 8 — Expected vs actual recommendation */
    const actualHospital = hosp.noFullMatch ? bestPartial && bestPartial.hospital : bestHosp && bestHosp.hospital;
    const actualHospitalName = actualHospital ? actualHospital.name : "None";
    const actualAmbNum = bestAmb ? bestAmb.ambulance.vehicle_number : "None";
    const expectedPass =
      actualAmbNum === scenario.expectedAmbulance &&
      actualHospitalName === scenario.expectedHospital &&
      hosp.noFullMatch === scenario.expectNoFullMatch;
    checks.push(
      makeCheck(
        "Expected recommendation",
        `${scenario.expectedAmbulance} + ${scenario.expectedHospital}${scenario.expectNoFullMatch ? " (no full match)" : ""}`,
        `${actualAmbNum} + ${actualHospitalName}${hosp.noFullMatch ? " (no full match)" : ""}`,
        expectedPass
      )
    );

    /* 9 — Top-3 limit respected */
    const hospCount = hosp.noFullMatch ? hosp.partialMatches.length : hosp.fullMatches.length;
    checks.push(
      makeCheck(
        "Top 3 limit",
        "At most 3 ambulances and 3 hospitals returned",
        `${recs.length} ambulance(s), ${hospCount} hospital(s)`,
        recs.length <= 3 && recs.length > 0 && hospCount <= 3 && hospCount > 0
      )
    );

    const passed = checks.every((c) => c.pass);
    const manualTimeSec = times[scenario.id];
    const prototypeTimeSec = round(FORM_ENTRY_TIME_SEC + engineTimeMs / 1000, 3);
    const timeSavedPct = manualTimeSec > 0 ? round(((manualTimeSec - prototypeTimeSec) / manualTimeSec) * 100, 1) : 0;

    results.push({
      id: scenario.id,
      name: scenario.name,
      description: scenario.description,
      area: scenario.area,
      category: scenario.category,
      severity: scenario.severity,
      traffic: scenario.traffic,
      facilities: [...scenario.facilities],
      requiresALS: needALS,
      passed,
      checks,
      expected: {
        ambulance: scenario.expectedAmbulance,
        hospital: scenario.expectedHospital,
        noFullMatch: scenario.expectNoFullMatch,
        missing: [...scenario.expectedMissing],
      },
      actual: {
        ambulance: bestAmb
          ? {
              vehicle_number: bestAmb.ambulance.vehicle_number,
              type: bestAmb.ambulance.type,
              etaMin: bestAmb.etaMin,
              distanceKm: bestAmb.distanceKm,
              score: bestAmb.score,
            }
          : null,
        hospital: actualHospital
          ? {
              name: actualHospital.name,
              area: actualHospital.area,
              etaMin: hosp.noFullMatch ? bestPartial.etaMin : bestHosp.etaMin,
              distanceKm: hosp.noFullMatch ? bestPartial.distanceKm : bestHosp.distanceKm,
              score: hosp.noFullMatch ? bestPartial.score : bestHosp.score,
              available_beds: actualHospital.available_beds,
              icu_available: actualHospital.icu_available,
            }
          : null,
        noFullMatch: hosp.noFullMatch,
        missing: bestPartial && hosp.noFullMatch ? [...bestPartial.missing] : [],
        warnings: result.warnings,
      },
      engineTimeMs,
      formEntryTimeSec: FORM_ENTRY_TIME_SEC,
      manualTimeSec,
      prototypeTimeSec,
      timeSavedPct,
      passedCount: checks.filter((c) => c.pass).length,
      totalChecks: checks.length,
      routingSource: result.routingSource,
    });
  }

  const total = results.length;
  const passed = results.filter((r) => r.passed).length;
  const avg = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
  const avgManualSec = round(avg(results.map((r) => r.manualTimeSec)), 2);
  const avgPrototypeSec = round(avg(results.map((r) => r.prototypeTimeSec)), 3);
  const avgEngineMs = round(avg(results.map((r) => r.engineTimeMs)), 3);
  const timeSavedPct =
    avgManualSec > 0 ? round(((avgManualSec - avgPrototypeSec) / avgManualSec) * 100, 1) : 0;

  return {
    generatedAt: new Date().toISOString(),
    summary: {
      total,
      passed,
      failed: total - passed,
      accuracyPct: total ? round((passed / total) * 100, 1) : 0,
      avgManualSec,
      avgPrototypeSec,
      avgEngineMs,
      timeSavedPct,
      formEntryTimeSec: FORM_ENTRY_TIME_SEC,
      routingMode: "Haversine x 1.3 fallback router (offline, deterministic)",
    },
    results,
  };
}

module.exports = {
  FORM_ENTRY_TIME_SEC,
  cleanSeedData,
  normalizeManualTimes,
  getScenarios,
  runEvaluation,
};
