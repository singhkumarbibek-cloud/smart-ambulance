/**
 * Seed data — realistic (simulated) Bengaluru dataset.
 * This module is PURE DATA + tiny builders, it never touches the database.
 * It is used by:
 *   1. seed/seed.js               -> fills PostgreSQL (Supabase) with this data
 *   2. server/services/evaluation -> runs the 10 test scenarios on a CLEAN COPY of this data
 *   3. tests/                     -> unit tests build their own small fixtures
 */

const BENGALURU_CENTER = { lat: 12.9716, lng: 77.5946 };

/** Medical facilities recognised by the system. */
const FACILITIES = ["ICU", "Trauma", "Cardiology", "Neurology", "Burns", "Maternity", "Pediatrics"];

/** Emergency categories. */
const CATEGORIES = ["Accident/Trauma", "Heart Attack", "Stroke", "Burns", "Maternity", "Child Emergency", "Other"];

/** Severity levels. */
const SEVERITIES = ["Critical", "Serious", "Moderate"];

/** Traffic levels used to scale ETA. */
const TRAFFIC_LEVELS = ["Low", "Medium", "High"];

/** Emergency request categories that need ALS even if severity is not "Critical". */
const ALS_REQUIRED_CATEGORIES = ["Heart Attack", "Stroke"];

/**
 * Base facilities auto-selected for each category (severity "Critical" additionally adds ICU).
 * This is only a UI default — the dispatcher can edit the checkboxes before searching.
 */
const CATEGORY_FACILITIES = {
  "Accident/Trauma": ["Trauma", "ICU"],
  "Heart Attack": ["Cardiology", "ICU"],
  Stroke: ["Neurology", "ICU"],
  Burns: ["Burns", "ICU"],
  Maternity: ["Maternity"],
  "Child Emergency": ["Pediatrics"],
  Other: [],
};

/** Popular Bengaluru areas for the "search by area name" box (used for quick location picking). */
const AREAS = [
  { name: "Majestic", lat: 12.9767, lng: 77.5713 },
  { name: "Mekhri Circle", lat: 13.0102, lng: 77.585 },
  { name: "Hebbal", lat: 13.0358, lng: 77.597 },
  { name: "Sahakar Nagar", lat: 13.0587, lng: 77.5906 },
  { name: "Yelahanka", lat: 13.1007, lng: 77.5963 },
  { name: "Yeshwanthpur", lat: 13.0235, lng: 77.552 },
  { name: "Rajajinagar", lat: 12.9915, lng: 77.552 },
  { name: "Malleshwaram", lat: 13.0035, lng: 77.564 },
  { name: "Shivajinagar", lat: 12.982, lng: 77.605 },
  { name: "KR Market", lat: 12.961, lng: 77.573 },
  { name: "Cunningham Road", lat: 12.99, lng: 77.595 },
  { name: "Indiranagar", lat: 12.9784, lng: 77.6408 },
  { name: "Koramangala", lat: 12.9352, lng: 77.6245 },
  { name: "HSR Layout", lat: 12.9121, lng: 77.6446 },
  { name: "BTM Layout", lat: 12.9166, lng: 77.6101 },
  { name: "Jayanagar", lat: 12.925, lng: 77.5938 },
  { name: "JP Nagar", lat: 12.9063, lng: 77.5857 },
  { name: "Banashankari", lat: 12.9255, lng: 77.5468 },
  { name: "Rajarajeshwari Nagar", lat: 12.925, lng: 77.518 },
  { name: "Kengeri", lat: 12.9081, lng: 77.482 },
  { name: "Peenya", lat: 13.028, lng: 77.519 },
  { name: "Sarjapur Road", lat: 12.901, lng: 77.687 },
  { name: "Bellandur", lat: 12.926, lng: 77.676 },
  { name: "Marathahalli", lat: 12.956, lng: 77.701 },
  { name: "Whitefield", lat: 12.9698, lng: 77.75 },
  { name: "Old Airport Road", lat: 12.96, lng: 77.648 },
  { name: "Electronic City", lat: 12.8399, lng: 77.677 },
  { name: "Bommasandra", lat: 12.801, lng: 77.699 },
];

/** Demo users — credentials are shown on the login page (academic demo only). */
const SEED_USERS = [
  { name: "Ananya Rao", email: "admin@smartamb.org", password: "Admin@123", role: "admin", hospitalIndex: null },
  { name: "Vikram Mehta", email: "dispatcher@smartamb.org", password: "Dispatcher@123", role: "dispatcher", hospitalIndex: null },
  { name: "Dr. Priya Nair", email: "hospital@smartamb.org", password: "Hospital@123", role: "hospital", hospitalIndex: 0 },
];

/** 8 ambulances around Bengaluru (6 available, 1 offline, 1 available in the south-east). */
const SEED_AMBULANCES = [
  { vehicle_number: "KA-01-AB-1234", type: "ALS", driver_name: "Ramesh Kumar", driver_phone: "9845012345", lat: 13.0372, lng: 77.6004, status: "Available" },
  { vehicle_number: "KA-01-CD-5678", type: "BLS", driver_name: "Suresh Babu", driver_phone: "9845012346", lat: 12.9767, lng: 77.5713, status: "Available" },
  { vehicle_number: "KA-03-EF-9012", type: "ALS", driver_name: "Imran Khan", driver_phone: "9845012347", lat: 12.9352, lng: 77.6245, status: "Available" },
  { vehicle_number: "KA-05-GH-3456", type: "BLS", driver_name: "Lakshmi Devi", driver_phone: "9845012348", lat: 12.9812, lng: 77.6452, status: "Available" },
  { vehicle_number: "KA-51-IJ-7890", type: "ALS", driver_name: "Prakash Rao", driver_phone: "9845012349", lat: 12.9915, lng: 77.552, status: "Offline" },
  { vehicle_number: "KA-01-KL-2345", type: "BLS", driver_name: "Vinod Shetty", driver_phone: "9845012350", lat: 13.0235, lng: 77.552, status: "Available" },
  { vehicle_number: "KA-03-MN-6789", type: "ALS", driver_name: "Arjun Reddy", driver_phone: "9845012351", lat: 12.9121, lng: 77.6446, status: "Available" },
  { vehicle_number: "KA-01-QR-4321", type: "BLS", driver_name: "Kavita Joshi", driver_phone: "9845012352", lat: 13.0962, lng: 77.6005, status: "Available" },
];

/**
 * 8 hospitals with different facility mixes & capacity so that
 * "all facilities present" and "beds/ICU > 0" filters actually matter.
 * Note: no single hospital has Burns + Pediatrics + Maternity together —
 * that gap is deliberately used by scenario S10 to test the no-full-match warning.
 */
const SEED_HOSPITALS = [
  {
    name: "Manipal Hospital, Hebbal",
    area: "Hebbal",
    phone: "08025024444",
    lat: 13.0358,
    lng: 77.597,
    total_beds: 220,
    available_beds: 58,
    icu_total: 40,
    icu_available: 11,
    facilities: ["ICU", "Trauma", "Cardiology", "Neurology", "Maternity", "Pediatrics"],
  },
  {
    name: "Aster CMI Hospital",
    area: "Sahakar Nagar",
    phone: "08046404640",
    lat: 13.0625,
    lng: 77.5878,
    total_beds: 250,
    available_beds: 36,
    icu_total: 48,
    icu_available: 8,
    facilities: ["ICU", "Trauma", "Cardiology", "Neurology", "Burns", "Pediatrics"],
  },
  {
    name: "St. John's Medical College Hospital",
    area: "Koramangala",
    phone: "08022065000",
    lat: 12.9308,
    lng: 77.622,
    total_beds: 520,
    available_beds: 84,
    icu_total: 60,
    icu_available: 12,
    facilities: ["ICU", "Trauma", "Cardiology", "Burns", "Maternity"],
  },
  {
    name: "Victoria Hospital",
    area: "KR Market",
    phone: "08026701150",
    lat: 12.961,
    lng: 77.573,
    total_beds: 900,
    available_beds: 160,
    icu_total: 80,
    icu_available: 20,
    facilities: ["ICU", "Trauma", "Cardiology", "Neurology", "Burns", "Maternity"],
  },
  {
    name: "Sparsh Hospital, Yeshwanthpur",
    area: "Yeshwanthpur",
    phone: "08067171000",
    lat: 13.0235,
    lng: 77.552,
    total_beds: 180,
    available_beds: 9,
    icu_total: 30,
    icu_available: 2,
    facilities: ["ICU", "Trauma", "Cardiology", "Burns", "Maternity"],
  },
  {
    name: "Narayana Institute of Cardiac Sciences",
    area: "Bommasandra",
    phone: "08071222222",
    lat: 12.801,
    lng: 77.699,
    total_beds: 200,
    available_beds: 28,
    icu_total: 60,
    icu_available: 5,
    facilities: ["ICU", "Cardiology"],
  },
  {
    name: "Rainbow Children's Hospital",
    area: "Marathahalli",
    phone: "08049166666",
    lat: 12.9528,
    lng: 77.6972,
    total_beds: 120,
    available_beds: 22,
    icu_total: 24,
    icu_available: 7,
    facilities: ["ICU", "Pediatrics", "Maternity"],
  },
  {
    name: "Jayadeva Institute of Cardiovascular Sciences",
    area: "Jayanagar",
    phone: "08026993333",
    lat: 12.918,
    lng: 77.594,
    total_beds: 400,
    available_beds: 52,
    icu_total: 100,
    icu_available: 16,
    facilities: ["ICU", "Cardiology"],
  },
];

/**
 * Historical (already finished) dispatches so that History & Analytics pages
 * have meaningful data from the first run. Times are relative to "now" at seed time.
 * ambulanceIndex / hospitalIndex point into SEED_AMBULANCES / SEED_HOSPITALS.
 */
const SEED_HISTORY = [
  { hoursAgo: 3, category: "Accident/Trauma", severity: "Serious", traffic: "Medium", patientName: "Ravi Shankar", patientPhone: "9880011001", area: "Hebbal", lat: 13.0358, lng: 77.597, facilities: ["Trauma"], amb: 0, hosp: 0, ambEta: 4.2, hospEta: 3.1, ambKm: 2.1, hospKm: 1.6, status: "Completed", engineMs: 1.8 },
  { hoursAgo: 9, category: "Heart Attack", severity: "Critical", traffic: "High", patientName: "Meena Kumari", patientPhone: "9880011002", area: "Indiranagar", lat: 12.9784, lng: 77.6408, facilities: ["Cardiology", "ICU"], amb: 2, hosp: 2, ambEta: 7.5, hospEta: 8.4, ambKm: 3.4, hospKm: 3.8, status: "Completed", engineMs: 2.4 },
  { hoursAgo: 20, category: "Maternity", severity: "Serious", traffic: "Medium", patientName: "Sowmya R", patientPhone: "9880011003", area: "Jayanagar", lat: 12.925, lng: 77.5938, facilities: ["Maternity"], amb: 6, hosp: 2, ambEta: 6.0, hospEta: 4.8, ambKm: 2.6, hospKm: 2.1, status: "Completed", engineMs: 1.5 },
  { hoursAgo: 27, category: "Stroke", severity: "Critical", traffic: "Low", patientName: "Ganesh Prasad", patientPhone: "9880011004", area: "Yelahanka", lat: 13.1007, lng: 77.5963, facilities: ["Neurology", "ICU"], amb: 0, hosp: 1, ambEta: 9.0, hospEta: 6.1, ambKm: 5.8, hospKm: 4.1, status: "Completed", engineMs: 2.0 },
  { hoursAgo: 34, category: "Burns", severity: "Serious", traffic: "Medium", patientName: "Fatima Begum", patientPhone: "9880011005", area: "Shivajinagar", lat: 12.982, lng: 77.605, facilities: ["Burns"], amb: 3, hosp: 1, ambEta: 4.9, hospEta: 4.2, ambKm: 2.4, hospKm: 2.0, status: "Completed", engineMs: 1.7 },
  { hoursAgo: 46, category: "Child Emergency", severity: "Serious", traffic: "High", patientName: "Aarav (child)", patientPhone: "9880011006", area: "Marathahalli", lat: 12.956, lng: 77.701, facilities: ["Pediatrics"], amb: 2, hosp: 6, ambEta: 11.2, hospEta: 3.6, ambKm: 5.1, hospKm: 1.2, status: "Completed", engineMs: 2.1 },
  { hoursAgo: 55, category: "Heart Attack", severity: "Critical", traffic: "Medium", patientName: "Nagaraj B", patientPhone: "9880011007", area: "Rajajinagar", lat: 12.9915, lng: 77.552, facilities: ["Cardiology", "ICU"], amb: 0, hosp: 4, ambEta: 8.6, hospEta: 5.2, ambKm: 4.7, hospKm: 2.7, status: "Completed", engineMs: 2.3 },
  { hoursAgo: 71, category: "Accident/Trauma", severity: "Moderate", traffic: "Low", patientName: "Kiran Kumar", patientPhone: "9880011008", area: "Peenya", lat: 13.028, lng: 77.519, facilities: ["Trauma"], amb: 5, hosp: 4, ambEta: 5.6, hospEta: 1.9, ambKm: 3.9, hospKm: 1.3, status: "Completed", engineMs: 1.6 },
  { hoursAgo: 88, category: "Other", severity: "Serious", traffic: "Medium", patientName: "Shalini M", patientPhone: "9880011009", area: "Koramangala", lat: 12.9352, lng: 77.6245, facilities: ["ICU"], amb: 2, hosp: 2, ambEta: 2.2, hospEta: 1.4, ambKm: 1.0, hospKm: 0.7, status: "Completed", engineMs: 1.4 },
  { hoursAgo: 102, category: "Child Emergency", severity: "Critical", traffic: "High", patientName: "Diya (child)", patientPhone: "9880011010", area: "Hebbal", lat: 13.0358, lng: 77.597, facilities: ["Pediatrics", "ICU"], amb: 0, hosp: 0, ambEta: 3.0, hospEta: 2.2, ambKm: 1.6, hospKm: 1.2, status: "Completed", engineMs: 1.9 },
  { hoursAgo: 119, category: "Burns", severity: "Moderate", traffic: "Low", patientName: "Suresh Gowda", patientPhone: "9880011011", area: "KR Market", lat: 12.961, lng: 77.573, facilities: ["Burns"], amb: 1, hosp: 3, ambEta: 3.8, hospEta: 1.4, ambKm: 2.3, hospKm: 0.9, status: "Completed", engineMs: 1.3 },
  { hoursAgo: 140, category: "Maternity", severity: "Serious", traffic: "Medium", patientName: "Pooja Hegde", patientPhone: "9880011012", area: "Banashankari", lat: 12.9255, lng: 77.5468, facilities: ["Maternity"], amb: 6, hosp: 7, ambEta: 8.1, hospEta: 4.5, ambKm: 4.2, hospKm: 2.4, status: "Completed", engineMs: 1.7 },
  { hoursAgo: 165, category: "Accident/Trauma", severity: "Critical", traffic: "High", patientName: "Mohammed Irfan", patientPhone: "9880011013", area: "Electronic City", lat: 12.8399, lng: 77.677, facilities: ["Trauma", "ICU"], amb: 2, hosp: 2, ambEta: 12.4, hospEta: 10.8, ambKm: 6.9, hospKm: 6.2, status: "Completed", engineMs: 2.6 },
  { hoursAgo: 190, category: "Other", severity: "Moderate", traffic: "Medium", patientName: "Lata Srinivas", patientPhone: "9880011014", area: "Malleshwaram", lat: 13.0035, lng: 77.564, facilities: [], amb: 1, hosp: 3, ambEta: 5.4, hospEta: 3.9, ambKm: 3.4, hospKm: 2.5, status: "Cancelled", engineMs: 1.2 },
];

/**
 * 10 simulated emergency scenarios for the Testing & Evaluation page.
 * Expected values were verified against the engine on the clean seed dataset.
 * `manualTimeSec` is the default manual-selection time (editable from the UI).
 */
const SCENARIOS = [
  {
    id: "S01",
    name: "Critical road accident — Mekhri Circle",
    description: "High-speed collision on the Ring Road. Needs trauma care and ICU; ALS ambulance required because the patient is Critical.",
    area: "Mekhri Circle",
    lat: 13.0102,
    lng: 77.585,
    category: "Accident/Trauma",
    severity: "Critical",
    facilities: ["Trauma", "ICU"],
    traffic: "Medium",
    manualTimeSec: 95,
    expectedAmbulance: "KA-01-AB-1234",
    expectedHospital: "Manipal Hospital, Hebbal",
    expectNoFullMatch: false,
    expectedMissing: [],
  },
  {
    id: "S02",
    name: "Heart attack in high traffic — Rajajinagar",
    description: "Critical cardiac emergency during rush hour. The ALS ambulance in Rajajinagar is Offline so it must be skipped; nearby Sparsh Hospital has only 9 free beds, so its +3 min low-bed penalty lets Victoria Hospital win on score.",
    area: "Rajajinagar",
    lat: 12.9915,
    lng: 77.552,
    category: "Heart Attack",
    severity: "Critical",
    facilities: ["Cardiology", "ICU"],
    traffic: "High",
    manualTimeSec: 110,
    expectedAmbulance: "KA-01-AB-1234",
    expectedHospital: "Victoria Hospital",
    expectNoFullMatch: false,
    expectedMissing: [],
  },
  {
    id: "S03",
    name: "Stroke (Serious) — Whitefield",
    description: "Stroke is a time-critical category: ALS is required even though severity is only Serious, so the closer BLS unit is penalised and an ALS ambulance is chosen.",
    area: "Whitefield",
    lat: 12.9698,
    lng: 77.75,
    category: "Stroke",
    severity: "Serious",
    facilities: ["Neurology", "ICU"],
    traffic: "Medium",
    manualTimeSec: 130,
    expectedAmbulance: "KA-03-MN-6789",
    expectedHospital: "Manipal Hospital, Hebbal",
    expectNoFullMatch: false,
    expectedMissing: [],
  },
  {
    id: "S04",
    name: "Burns (Serious) — Indiranagar",
    description: "Serious burns without ICU requirement. A nearby BLS ambulance is enough (no ALS penalty), hospital must offer Burns.",
    area: "Indiranagar",
    lat: 12.9784,
    lng: 77.6408,
    category: "Burns",
    severity: "Serious",
    facilities: ["Burns"],
    traffic: "Medium",
    manualTimeSec: 100,
    expectedAmbulance: "KA-05-GH-3456",
    expectedHospital: "St. John's Medical College Hospital",
    expectNoFullMatch: false,
    expectedMissing: [],
  },
  {
    id: "S05",
    name: "Maternity (Serious) — Jayanagar",
    description: "Expectant mother in labour during heavy traffic. Needs a hospital with Maternity facilities and at least one free bed.",
    area: "Jayanagar",
    lat: 12.925,
    lng: 77.5938,
    category: "Maternity",
    severity: "Serious",
    facilities: ["Maternity"],
    traffic: "High",
    manualTimeSec: 85,
    expectedAmbulance: "KA-03-EF-9012",
    expectedHospital: "St. John's Medical College Hospital",
    expectNoFullMatch: false,
    expectedMissing: [],
  },
  {
    id: "S06",
    name: "Child emergency (Serious) — Marathahalli",
    description: "Child with high fever and breathing difficulty. Needs Pediatrics; the specialised children's hospital is closest and has beds.",
    area: "Marathahalli",
    lat: 12.956,
    lng: 77.701,
    category: "Child Emergency",
    severity: "Serious",
    facilities: ["Pediatrics"],
    traffic: "Medium",
    manualTimeSec: 90,
    expectedAmbulance: "KA-05-GH-3456",
    expectedHospital: "Rainbow Children's Hospital",
    expectNoFullMatch: false,
    expectedMissing: [],
  },
  {
    id: "S07",
    name: "Critical child emergency — Sahakar Nagar",
    description: "Critical paediatric case: auto-selects Pediatrics + ICU and requires ALS. A BLS ambulance is nearby, but the ALS penalty must push it below a compliant ALS option.",
    area: "Sahakar Nagar",
    lat: 13.0587,
    lng: 77.5906,
    category: "Child Emergency",
    severity: "Critical",
    facilities: ["Pediatrics", "ICU"],
    traffic: "Medium",
    manualTimeSec: 120,
    expectedAmbulance: "KA-01-AB-1234",
    expectedHospital: "Aster CMI Hospital",
    expectNoFullMatch: false,
    expectedMissing: [],
  },
  {
    id: "S08",
    name: "Minor road accident (Moderate) — Yelahanka",
    description: "Moderate injury in low traffic. No ICU needed; the nearest available BLS ambulance and a trauma-capable hospital should win.",
    area: "Yelahanka",
    lat: 13.1007,
    lng: 77.5963,
    category: "Accident/Trauma",
    severity: "Moderate",
    facilities: ["Trauma"],
    traffic: "Low",
    manualTimeSec: 80,
    expectedAmbulance: "KA-01-QR-4321",
    expectedHospital: "Aster CMI Hospital",
    expectNoFullMatch: false,
    expectedMissing: [],
  },
  {
    id: "S09",
    name: "Heart attack in heavy traffic — Electronic City",
    description: "Critical cardiac case at the southern edge of the city. High traffic increases every ETA by 35%; the nearest suitable cardiac hospital must still win.",
    area: "Electronic City",
    lat: 12.8399,
    lng: 77.677,
    category: "Heart Attack",
    severity: "Critical",
    facilities: ["Cardiology", "ICU"],
    traffic: "High",
    manualTimeSec: 125,
    expectedAmbulance: "KA-03-MN-6789",
    expectedHospital: "Narayana Institute of Cardiac Sciences",
    expectNoFullMatch: false,
    expectedMissing: [],
  },
  {
    id: "S10",
    name: "No full match — rare facility combination",
    description: "Dispatcher additionally ticks Burns + Pediatrics + Maternity for a Critical patient. No seeded hospital offers all of them, so the engine must show a warning with the best partial match (fewest missing items, then lowest score) and list what is missing.",
    area: "Cunningham Road",
    lat: 12.99,
    lng: 77.595,
    category: "Other",
    severity: "Critical",
    facilities: ["ICU", "Burns", "Pediatrics", "Maternity"],
    traffic: "Medium",
    manualTimeSec: 140,
    expectedAmbulance: "KA-01-AB-1234",
    expectedHospital: "Victoria Hospital",
    expectNoFullMatch: true,
    expectedMissing: ["Pediatrics"],
  },
];

module.exports = {
  BENGALURU_CENTER,
  FACILITIES,
  CATEGORIES,
  SEVERITIES,
  TRAFFIC_LEVELS,
  ALS_REQUIRED_CATEGORIES,
  CATEGORY_FACILITIES,
  AREAS,
  SEED_USERS,
  SEED_AMBULANCES,
  SEED_HOSPITALS,
  SEED_HISTORY,
  SCENARIOS,
};
