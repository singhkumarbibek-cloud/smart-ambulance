/**
 * helpers.js — small shared utilities for rows, formatting and CSV export.
 */

/** Active (in-progress, simulated) dispatch statuses. */
const ACTIVE_STATUSES = ["Dispatched", "Reached Patient", "Going to Hospital"];

/** All valid dispatch statuses. */
const ALL_STATUSES = [...ACTIVE_STATUSES, "Completed", "Cancelled"];

function nowIso() {
  return new Date().toISOString();
}

/** Safely parse a JSON array stored in a TEXT column. */
function parseJsonArray(text) {
  try {
    const value = JSON.parse(text || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/** Convert a hospitals table row into an API/model object. */
function parseHospital(row) {
  if (!row) return null;
  return { ...row, facilities: parseJsonArray(row.facilities) };
}

/** Convert an ambulances table row into an API/model object. */
function parseAmbulance(row) {
  return row ? { ...row } : null;
}

/** Human-friendly dispatch code shown in tables & CSV, e.g. DSP-0007. */
function dispatchCode(id) {
  return `DSP-${String(id).padStart(4, "0")}`;
}

/** SELECT used whenever a dispatch is returned to the client (includes joined names). */
const DISPATCH_SELECT = `
  SELECT d.*,
         a.vehicle_number, a.type AS ambulance_type, a.driver_name, a.driver_phone,
         h.name AS hospital_name, h.area AS hospital_area
  FROM dispatches d
  JOIN ambulances a ON a.id = d.ambulance_id
  JOIN hospitals  h ON h.id = d.hospital_id
`;

/**
 * Shape a joined dispatches row for the REST API.
 * Routes (polyline geometry) are large, so they are only attached when includeRoutes=true.
 */
function formatDispatch(row, { includeRoutes = false } = {}) {
  if (!row) return null;
  return {
    id: row.id,
    code: dispatchCode(row.id),
    patient: { name: row.patient_name, phone: row.patient_phone, area: row.patient_area || "" },
    category: row.category,
    severity: row.severity,
    facilities: parseJsonArray(row.facilities_required),
    icuNeeded: Boolean(row.use_icu),
    traffic: row.traffic_level,
    location: { lat: row.patient_lat, lng: row.patient_lng },
    ambulance: {
      id: row.ambulance_id,
      vehicle_number: row.vehicle_number,
      type: row.ambulance_type,
      driver_name: row.driver_name,
      driver_phone: row.driver_phone,
    },
    hospital: { id: row.hospital_id, name: row.hospital_name, area: row.hospital_area },
    status: row.status,
    isActive: ACTIVE_STATUSES.includes(row.status),
    etas: {
      ambulanceMin: row.ambulance_eta_min,
      hospitalMin: row.hospital_eta_min,
      totalMin: row.total_time_min,
    },
    distances: { ambulanceKm: row.ambulance_distance_km, hospitalKm: row.hospital_distance_km },
    scores: { ambulance: row.ambulance_score, hospital: row.hospital_score },
    engineTimeMs: row.engine_time_ms,
    routingSource: row.routing_source,
    ...(includeRoutes
      ? {
          route: {
            ambulance: parseJsonArray(row.ambulance_route),
            hospital: parseJsonArray(row.hospital_route),
          },
        }
      : {}),
    sim: {
      speedFactor: row.sim_speed_factor,
      progress: row.sim_progress,
      current: {
        lat: row.current_lat ?? row.patient_lat,
        lng: row.current_lng ?? row.patient_lng,
      },
    },
    timestamps: {
      createdAt: row.created_at,
      dispatchedAt: row.dispatched_at,
      reachedAt: row.reached_at,
      hospitalDepartAt: row.hospital_depart_at,
      completedAt: row.completed_at,
      cancelledAt: row.cancelled_at,
    },
    createdBy: row.created_by || null,
  };
}

/* ----------------------------- CSV helpers ----------------------------- */

function csvEscape(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Build a CSV string (UTF-8 BOM included so Excel opens it with correct encoding). */
function buildCsv(headers, rows) {
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of rows) lines.push(row.map(csvEscape).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Trim + uppercase vehicle numbers so "ka-01-ab-1234" and "KA-01-AB-1234" are treated as the same. */
function normalizeVehicleNumber(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

module.exports = {
  ACTIVE_STATUSES,
  ALL_STATUSES,
  nowIso,
  parseJsonArray,
  parseHospital,
  parseAmbulance,
  dispatchCode,
  DISPATCH_SELECT,
  formatDispatch,
  csvEscape,
  buildCsv,
  normalizeVehicleNumber,
};
