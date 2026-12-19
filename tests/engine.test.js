/**
 * tests/engine.test.js — Jest unit tests for the recommendation engine.
 *
 * These tests use the deterministic offline fallback router (Haversine x 1.3
 * + traffic speed) so they never touch the network and always produce the same
 * result. Run with:  npm test
 */
const {
  haversineKm,
  fallbackRoute,
  fallbackRouter,
  osrmRoute,
  pointAlongRoute,
  round,
  ROAD_FACTOR,
  TRAFFIC_SPEED_KMH,
} = require("../server/services/engine/geo");
const {
  recommendAmbulances,
  requiresALS,
  autoFacilities,
  ALS_MISMATCH_PENALTY_MIN,
} = require("../server/services/engine/ambulanceEngine");
const { recommendHospitals, bedPenalty } = require("../server/services/engine/hospitalEngine");
const { recommendEmergency } = require("../server/services/engine");

const CENTER = { lat: 12.9716, lng: 77.5946 };

/** Make an ambulance fixture. */
function makeAmb(id, overrides = {}) {
  return {
    id,
    vehicle_number: `KA-01-T-${String(id).padStart(4, "0")}`,
    type: "BLS",
    lat: CENTER.lat,
    lng: CENTER.lng,
    status: "Available",
    ...overrides,
  };
}

/** Make a hospital fixture. */
function makeHosp(id, overrides = {}) {
  return {
    id,
    name: `Test Hospital ${id}`,
    area: "Test Area",
    lat: CENTER.lat,
    lng: CENTER.lng,
    total_beds: 100,
    available_beds: 50,
    icu_total: 20,
    icu_available: 10,
    facilities: ["ICU"],
    ...overrides,
  };
}

/** Emergency payload fixture. */
function makeEmergency(overrides = {}) {
  return {
    lat: CENTER.lat,
    lng: CENTER.lng,
    category: "Accident/Trauma",
    severity: "Serious",
    facilities: [],
    traffic: "Medium",
    ...overrides,
  };
}

/* ==================================================================== */
/* Geo helpers                                                          */
/* ==================================================================== */

describe("geo helpers", () => {
  test("haversineKm: same point is 0 and 1° latitude is ~111 km", () => {
    expect(haversineKm(CENTER, CENTER)).toBe(0);
    const oneDegree = haversineKm({ lat: 12, lng: 77 }, { lat: 13, lng: 77 });
    expect(oneDegree).toBeGreaterThan(110);
    expect(oneDegree).toBeLessThan(112.5);
    // Bengaluru centre -> Koramangala is roughly 4.5-5 km straight line.
    const koramangala = haversineKm(CENTER, { lat: 12.9352, lng: 77.6245 });
    expect(koramangala).toBeGreaterThan(4);
    expect(koramangala).toBeLessThan(5.5);
  });

  test("fallbackRoute applies Haversine x 1.3 and traffic-dependent speed", () => {
    const target = { lat: 12.9352, lng: 77.6245 };
    const route = fallbackRoute(CENTER, target, "Medium");

    const expectedKm = round(haversineKm(CENTER, target) * ROAD_FACTOR, 2);
    expect(ROAD_FACTOR).toBe(1.3);
    expect(route.distanceKm).toBeCloseTo(expectedKm, 2);
    expect(route.durationMin).toBeCloseTo(round((expectedKm / TRAFFIC_SPEED_KMH.Medium) * 60, 2), 2);
    expect(route.source).toBe("fallback");
    expect(route.geometry).toHaveLength(2);
    expect(route.geometry[0]).toEqual(CENTER);
    expect(route.geometry[1]).toEqual(target);
  });

  test("fallback ETA grows as traffic gets worse (Low < Medium < High)", () => {
    const target = { lat: 12.9352, lng: 77.6245 };
    const low = fallbackRoute(CENTER, target, "Low").durationMin;
    const medium = fallbackRoute(CENTER, target, "Medium").durationMin;
    const high = fallbackRoute(CENTER, target, "High").durationMin;
    expect(low).toBeLessThan(medium);
    expect(medium).toBeLessThan(high);
    expect(high / low).toBeGreaterThan(1.8);
  });

  test("osrmRoute falls back to Haversine x 1.3 when the OSRM server is unreachable", async () => {
    const target = { lat: 12.9352, lng: 77.6245 };
    // Port 9 (discard) on localhost refuses connections immediately -> offline case.
    const route = await osrmRoute(CENTER, target, "Medium", { baseUrl: "http://127.0.0.1:9", timeoutMs: 800 });
    expect(route.source).toBe("fallback");
    expect(route.distanceKm).toBe(fallbackRoute(CENTER, target, "Medium").distanceKm);
  });

  test("pointAlongRoute returns endpoints and interpolates by distance", () => {
    const geometry = [
      { lat: 12.9, lng: 77.5 },
      { lat: 13.0, lng: 77.5 },
      { lat: 13.0, lng: 77.7 },
    ];
    expect(pointAlongRoute(geometry, 0)).toEqual(geometry[0]);
    expect(pointAlongRoute(geometry, 1)).toEqual(geometry[2]);
    // The north leg (~11 km) is shorter than the east leg (~21.7 km), so the halfway
    // point (16.4 km) lies a quarter of the way along the second leg.
    const mid = pointAlongRoute(geometry, 0.5);
    expect(mid.lat).toBeCloseTo(13.0, 5);
    expect(mid.lng).toBeGreaterThan(77.5);
    expect(mid.lng).toBeLessThan(77.6);
    // A quarter of the total distance lies inside the first leg.
    const quarter = pointAlongRoute(geometry, 0.25);
    expect(quarter.lat).toBeGreaterThan(12.9);
    expect(quarter.lat).toBeLessThan(13.0);
    expect(quarter.lng).toBe(77.5);
  });
});

/* ==================================================================== */
/* Rule helpers                                                         */
/* ==================================================================== */

describe("classification rules", () => {
  test("requiresALS: Critical, Heart Attack and Stroke need ALS", () => {
    expect(requiresALS("Accident/Trauma", "Critical")).toBe(true);
    expect(requiresALS("Burns", "Critical")).toBe(true);
    expect(requiresALS("Heart Attack", "Serious")).toBe(true);
    expect(requiresALS("Stroke", "Moderate")).toBe(true);
    expect(requiresALS("Burns", "Serious")).toBe(false);
    expect(requiresALS("Accident/Trauma", "Moderate")).toBe(false);
    expect(requiresALS("Maternity", "Serious")).toBe(false);
  });

  test("autoFacilities selects category defaults and adds ICU for Critical", () => {
    expect(autoFacilities("Heart Attack", "Serious")).toEqual(["Cardiology", "ICU"]);
    expect(autoFacilities("Accident/Trauma", "Serious")).toEqual(["Trauma", "ICU"]);
    expect(autoFacilities("Stroke", "Moderate")).toEqual(["Neurology", "ICU"]);
    expect(autoFacilities("Maternity", "Serious")).toEqual(["Maternity"]);
    expect(autoFacilities("Maternity", "Critical")).toEqual(["Maternity", "ICU"]);
    expect(autoFacilities("Burns", "Critical")).toEqual(["Burns", "ICU"]); // no duplicate ICU
    expect(autoFacilities("Other", "Moderate")).toEqual([]);
  });

  test("bedPenalty gives +6 for <=5 beds, +3 for <=10 beds and 0 above 10", () => {
    expect(bedPenalty(0)).toBe(6);
    expect(bedPenalty(5)).toBe(6);
    expect(bedPenalty(6)).toBe(3);
    expect(bedPenalty(10)).toBe(3);
    expect(bedPenalty(11)).toBe(0);
    expect(bedPenalty(150)).toBe(0);
  });
});

/* ==================================================================== */
/* Ambulance engine                                                     */
/* ==================================================================== */

describe("ambulance recommendation engine", () => {
  test("considers ONLY Available ambulances", async () => {
    const ambulances = [
      makeAmb(1, { status: "Available", lat: 12.99 }),
      makeAmb(2, { status: "On Duty" }), // at the patient — must be ignored
      makeAmb(3, { status: "Offline" }), // at the patient — must be ignored
    ];
    const result = await recommendAmbulances(makeEmergency(), ambulances, { router: fallbackRouter });
    expect(result.recommendations).toHaveLength(1);
    expect(result.recommendations[0].ambulance.id).toBe(1);
    expect(result.recommendations.every((r) => r.ambulance.status === "Available")).toBe(true);
    expect(result.eligibleCount).toBe(1);
    expect(result.noAvailable).toBe(false);
  });

  test("BLS mismatch is penalised and ALS wins for Critical / Heart Attack / Stroke", async () => {
    // BLS is very close (fast ETA); ALS is farther away.
    const ambulances = [
      makeAmb(1, { type: "BLS", lat: CENTER.lat + 0.01, lng: CENTER.lng }),
      makeAmb(2, { type: "ALS", lat: CENTER.lat + 0.06, lng: CENTER.lng }),
    ];

    const critical = await recommendAmbulances(
      makeEmergency({ severity: "Critical" }),
      ambulances,
      { router: fallbackRouter }
    );
    const bls = critical.recommendations.find((r) => r.ambulance.type === "BLS");
    const als = critical.recommendations.find((r) => r.ambulance.type === "ALS");

    // Score formula = ETA + penalty
    expect(bls.penaltyMin).toBe(ALS_MISMATCH_PENALTY_MIN);
    expect(bls.score).toBeCloseTo(bls.etaMin + ALS_MISMATCH_PENALTY_MIN, 2);
    expect(als.penaltyMin).toBe(0);
    expect(critical.recommendations[0].ambulance.type).toBe("ALS");
    expect(critical.recommendations[0].score).toBeLessThan(bls.score);
    expect(bls.reason).toMatch(/penalty/i);
    expect(als.reason).toMatch(/ALS requirement/i);

    // Same positions, but a Serious accident does NOT need ALS -> the closer BLS wins.
    const serious = await recommendAmbulances(
      makeEmergency({ category: "Accident/Trauma", severity: "Serious" }),
      ambulances,
      { router: fallbackRouter }
    );
    expect(serious.requiresALS).toBe(false);
    expect(serious.recommendations[0].ambulance.type).toBe("BLS");
    expect(serious.recommendations[0].penaltyMin).toBe(0);
  });

  test("returns at most 3 ambulances sorted by ascending score, with reason/distance/ETA/type", async () => {
    const ambulances = [
      makeAmb(1, { lat: CENTER.lat + 0.05 }),
      makeAmb(2, { lat: CENTER.lat + 0.01, type: "ALS" }),
      makeAmb(3, { lat: CENTER.lat + 0.03 }),
      makeAmb(4, { lat: CENTER.lat + 0.02, type: "ALS" }),
      makeAmb(5, { lat: CENTER.lat + 0.04 }),
    ];
    const result = await recommendAmbulances(
      makeEmergency({ severity: "Critical" }),
      ambulances,
      { router: fallbackRouter }
    );
    expect(result.recommendations).toHaveLength(3);
    expect(result.eligibleCount).toBe(5);

    const scores = result.recommendations.map((r) => r.score);
    expect(scores).toEqual([...scores].sort((a, b) => a - b));

    for (const rec of result.recommendations) {
      expect(typeof rec.distanceKm).toBe("number");
      expect(typeof rec.etaMin).toBe("number");
      expect(["BLS", "ALS"]).toContain(rec.ambulance.type);
      expect(typeof rec.reason).toBe("string");
      expect(rec.reason.length).toBeGreaterThan(20);
    }
  });

  test("warns when an ALS ambulance is required but none is Available", async () => {
    const ambulances = [
      makeAmb(1, { type: "BLS", lat: CENTER.lat + 0.01 }),
      makeAmb(2, { type: "ALS", status: "Offline" }),
    ];
    const result = await recommendAmbulances(
      makeEmergency({ severity: "Critical" }),
      ambulances,
      { router: fallbackRouter }
    );
    expect(result.requiresALS).toBe(true);
    expect(result.alsAvailable).toBe(false);
    expect(result.warning).toMatch(/No ALS ambulance/i);
    expect(result.recommendations[0].ambulance.type).toBe("BLS");
    expect(result.recommendations[0].penaltyMin).toBe(ALS_MISMATCH_PENALTY_MIN);
  });

  test("returns an empty list with a warning when no ambulance is Available", async () => {
    const ambulances = [makeAmb(1, { status: "On Duty" }), makeAmb(2, { status: "Offline" })];
    const result = await recommendAmbulances(makeEmergency(), ambulances, { router: fallbackRouter });
    expect(result.recommendations).toEqual([]);
    expect(result.noAvailable).toBe(true);
    expect(result.warning).toMatch(/No ambulance is currently Available/i);
  });
});

/* ==================================================================== */
/* Hospital engine                                                      */
/* ==================================================================== */

describe("hospital recommendation engine", () => {
  test("hard filters: needs ALL facilities, beds > 0 and ICU beds > 0 when ICU is required", async () => {
    const hospitals = [
      makeHosp(1, { facilities: ["ICU"] }), // missing Burns
      makeHosp(2, { facilities: ["ICU", "Burns"], available_beds: 0 }), // no free beds
      makeHosp(3, { facilities: ["ICU", "Burns"], icu_available: 0 }), // no free ICU bed
      makeHosp(4, { facilities: ["ICU", "Burns"], available_beds: 12, icu_available: 3 }), // OK
    ];
    const result = await recommendHospitals(
      makeEmergency({ facilities: ["Burns", "ICU"] }),
      hospitals,
      { router: fallbackRouter }
    );
    expect(result.noFullMatch).toBe(false);
    expect(result.fullMatches).toHaveLength(1);
    expect(result.fullMatches[0].hospital.id).toBe(4);
    expect(result.icuNeeded).toBe(true);
    expect(result.requiredFacilities).toEqual(["Burns", "ICU"]);
  });

  test("ICU availability is NOT required when ICU is not in the required facilities", async () => {
    const hospitals = [
      makeHosp(1, { facilities: ["Burns"], available_beds: 20, icu_available: 0 }),
      makeHosp(2, { facilities: ["Maternity"], available_beds: 20 }),
    ];
    const result = await recommendHospitals(
      makeEmergency({ facilities: ["Burns"] }),
      hospitals,
      { router: fallbackRouter }
    );
    expect(result.icuNeeded).toBe(false);
    expect(result.noFullMatch).toBe(false);
    expect(result.fullMatches.map((m) => m.hospital.id)).toEqual([1]);
  });

  test("low-bed penalty can flip the ranking towards a hospital with more free beds", async () => {
    const nearLowBeds = makeHosp(1, { lat: CENTER.lat + 0.03, facilities: ["ICU"], available_beds: 4 });
    const fartherFree = makeHosp(2, { lat: CENTER.lat + 0.05, facilities: ["ICU"], available_beds: 40 });
    const result = await recommendHospitals(
      makeEmergency({ facilities: ["ICU"] }),
      [nearLowBeds, fartherFree],
      { router: fallbackRouter }
    );
    const near = result.fullMatches.find((m) => m.hospital.id === 1);
    const far = result.fullMatches.find((m) => m.hospital.id === 2);
    expect(near.penaltyMin).toBe(6);
    expect(far.penaltyMin).toBe(0);
    expect(near.score).toBeCloseTo(near.etaMin + 6, 2);
    // The nearer hospital has a better raw ETA but a worse (higher) final score.
    expect(near.etaMin).toBeLessThan(far.etaMin);
    expect(far.score).toBeLessThan(near.score);
    expect(result.fullMatches[0].hospital.id).toBe(2);
    expect(far.reason).toMatch(/all required facilities/i);
  });

  test("returns top 3 sorted by score and includes facility/bed details in reasons", async () => {
    const hospitals = [1, 2, 3, 4, 5].map((i) =>
      makeHosp(i, { lat: CENTER.lat + i * 0.01, available_beds: 30, facilities: ["ICU", "Trauma"] })
    );
    const result = await recommendHospitals(
      makeEmergency({ facilities: ["Trauma", "ICU"] }),
      hospitals,
      { router: fallbackRouter }
    );
    expect(result.fullMatches).toHaveLength(3);
    expect(result.fullMatches.map((m) => m.hospital.id)).toEqual([1, 2, 3]);
    const scores = result.fullMatches.map((m) => m.score);
    expect(scores).toEqual([...scores].sort((a, b) => a - b));
    expect(result.fullMatches[0].reason).toContain("Trauma, ICU");
    expect(result.fullMatches[0].reason).toContain("30 of 100 beds free");
  });

  test("no full match: warning + best partial match with missing facilities listed", async () => {
    const hospitals = [
      makeHosp(1, { facilities: ["ICU", "Burns", "Neurology"], lat: CENTER.lat + 0.02 }), // missing Maternity
      makeHosp(2, { facilities: ["ICU", "Burns"], lat: CENTER.lat + 0.005 }), // missing Neurology + Maternity
      makeHosp(3, { facilities: ["Neurology", "Maternity"], lat: CENTER.lat + 0.08 }), // missing Burns
      makeHosp(4, { facilities: ["Burns", "Neurology", "Maternity"], available_beds: 0 }), // missing beds
      makeHosp(5, { facilities: ["Burns", "Neurology", "Maternity", "ICU"], icu_available: 0, lat: CENTER.lat + 0.04 }), // missing ICU bed
    ];
    const result = await recommendHospitals(
      makeEmergency({ facilities: ["ICU", "Burns", "Neurology", "Maternity"] }),
      hospitals,
      { router: fallbackRouter, topN: 10 }
    );

    expect(result.noFullMatch).toBe(true);
    expect(result.fullMatches).toEqual([]);
    expect(result.warning).toMatch(/No hospital meets all requirements/i);

    // Partial matches sorted by fewest missing items first.
    const missingCounts = result.partialMatches.map((m) => m.missing.length);
    expect(missingCounts).toEqual([...missingCounts].sort((a, b) => a - b));

    // Best partial = hospital 1 (only Maternity missing, close by).
    expect(result.partialMatches[0].hospital.id).toBe(1);
    expect(result.partialMatches[0].missing).toEqual(["Maternity"]);
    expect(result.partialMatches[0].reason).toMatch(/Missing: Maternity/);

    const h2 = result.partialMatches.find((m) => m.hospital.id === 2);
    expect(h2.missing).toEqual(["Neurology", "Maternity"]);

    const h4 = result.partialMatches.find((m) => m.hospital.id === 4);
    expect(h4.missing).toContain("No beds available");

    const h5 = result.partialMatches.find((m) => m.hospital.id === 5);
    expect(h5.missing).toContain("ICU bed");
  });
});

/* ==================================================================== */
/* Orchestrator                                                         */
/* ==================================================================== */

describe("recommendEmergency orchestrator", () => {
  const data = {
    ambulances: [
      makeAmb(1, { type: "ALS", lat: CENTER.lat + 0.02 }),
      makeAmb(2, { type: "BLS", lat: CENTER.lat + 0.01 }),
      makeAmb(3, { type: "ALS", status: "Offline" }),
    ],
    hospitals: [
      makeHosp(1, { facilities: ["ICU", "Cardiology"], lat: CENTER.lat + 0.03, available_beds: 30 }),
      makeHosp(2, { facilities: ["ICU", "Cardiology"], lat: CENTER.lat + 0.01, available_beds: 4 }),
    ],
  };

  test("combines best ambulance + best hospital and total time = ambulance ETA + hospital ETA", async () => {
    const result = await recommendEmergency(
      makeEmergency({ category: "Heart Attack", severity: "Critical", facilities: ["Cardiology", "ICU"] }),
      data,
      { router: fallbackRouter }
    );

    expect(result.requiresALS).toBe(true);
    expect(result.bestAmbulance.ambulance.type).toBe("ALS");
    expect(result.bestHospital).not.toBeNull();
    expect(result.totalTimeMin).toBeCloseTo(result.bestAmbulance.etaMin + result.bestHospital.etaMin, 2);
    expect(result.routingSource).toBe("fallback");
    expect(typeof result.engineTimeMs).toBe("number");
    expect(result.engineTimeMs).toBeGreaterThanOrEqual(0);
    expect(result.warnings).toEqual([]);
    expect(result.hospitals.fullMatches.length).toBeLessThanOrEqual(3);
    expect(result.ambulances.recommendations.length).toBeLessThanOrEqual(3);
  });

  test("no full hospital match -> totalTimeMin is null and warnings explain why", async () => {
    const result = await recommendEmergency(
      makeEmergency({ category: "Other", severity: "Critical", facilities: ["Burns", "Pediatrics", "Neurology", "Maternity"] }),
      data,
      { router: fallbackRouter }
    );
    expect(result.hospitals.noFullMatch).toBe(true);
    expect(result.bestHospital).toBeNull();
    expect(result.bestPartialHospital).not.toBeNull();
    expect(result.totalTimeMin).toBeNull();
    expect(result.warnings.some((w) => /No hospital meets all requirements/i.test(w))).toBe(true);
  });
});
