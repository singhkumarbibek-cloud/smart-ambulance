/**
 * simulator.js — Live tracking simulation (server-authoritative).
 *
 * After a dispatch is confirmed, an interval ticks every 500 ms and moves the
 * ambulance along its stored route geometry:
 *
 *   Phase 1  Dispatched          ambulance travels origin -> patient   (ambulance_eta_min)
 *   Phase 2  Reached Patient     ~3 s "boarding" pause at the patient
 *   Phase 3  Going to Hospital   patient -> hospital                  (hospital_eta_min)
 *   Phase 4  Completed           ambulance becomes Available again at the hospital
 *
 * Simulation speed-up: real elapsed time = simulated minutes * 60 / SIM_SPEED_FACTOR.
 * With SIM_SPEED_FACTOR = 20, a 10-minute trip takes 30 real seconds.
 * A minimum duration (MIN_PHASE_REAL_SEC) keeps very short trips visible in the demo.
 *
 * All progress is derived from the stored dispatched_at timestamp and persisted
 * in PostgreSQL, so tracking resumes automatically even after a server restart.
 */
const { withTransaction, namedQuery } = require("../db/database");
const { pointAlongRoute, round } = require("./engine/geo");

const SIM_SPEED_FACTOR = Number(process.env.SIM_SPEED_FACTOR) || 20;
const MIN_PHASE_REAL_SEC = 8;
const BOARDING_REAL_SEC = 3;
const ACTIVE_SQL = "('Dispatched', 'Reached Patient', 'Going to Hospital')";

/** Real seconds needed for each simulation phase. */
function phaseDurations(etaAmbMin, etaHospMin, speed = SIM_SPEED_FACTOR) {
  const factor = speed > 0 ? speed : 20;
  return {
    toPatientSec: Math.max((Number(etaAmbMin) * 60) / factor, MIN_PHASE_REAL_SEC),
    boardingSec: BOARDING_REAL_SEC,
    toHospitalSec: Math.max((Number(etaHospMin) * 60) / factor, MIN_PHASE_REAL_SEC),
  };
}

function parseRoute(text, fallbackPoint) {
  try {
    const route = JSON.parse(text || "[]");
    if (Array.isArray(route) && route.length > 0) return route;
  } catch {
    /* ignore malformed geometry and use fallback */
  }
  return [fallbackPoint, fallbackPoint];
}

/**
 * Advance every active dispatch to its correct state for `nowMs`.
 * Exported separately so it can be unit-tested without timers.
 * @returns {Promise<number>} number of active dispatches processed
 */
async function tickSimulations(nowMs = Date.now()) {
  return withTransaction(async (client) => {
    // Lock the active rows so two ticks / a cancel request cannot interleave.
    const activeResult = await client.query(
      `SELECT * FROM dispatches WHERE status IN ${ACTIVE_SQL} ORDER BY id FOR UPDATE`
    );
    const active = activeResult.rows;
    if (active.length === 0) return 0;

    const nowIso = new Date(nowMs).toISOString();

    for (const d of active) {
      const duration = phaseDurations(
        d.ambulance_eta_min,
        d.hospital_eta_min,
        d.sim_speed_factor || SIM_SPEED_FACTOR
      );
      const totalSec = duration.toPatientSec + duration.boardingSec + duration.toHospitalSec;
      const elapsedSec = Math.max(0, (nowMs - Date.parse(d.dispatched_at)) / 1000);

      const reachedPoint = { lat: d.patient_lat, lng: d.patient_lng };
      const ambRoute = parseRoute(d.ambulance_route, reachedPoint);
      const hospRoute = parseRoute(d.hospital_route, reachedPoint);
      const hospitalPoint = hospRoute[hospRoute.length - 1] || reachedPoint;

      let status;
      let progress;
      let position;
      let reachedAt = d.reached_at || null;
      let departAt = d.hospital_depart_at || null;
      let completedAt = d.completed_at || null;
      let ambulanceStatus = "On Duty";

      if (elapsedSec < duration.toPatientSec) {
        // Phase 1: ambulance heading to the patient.
        status = "Dispatched";
        const fraction = elapsedSec / duration.toPatientSec;
        position = pointAlongRoute(ambRoute, fraction) || reachedPoint;
        progress = (fraction * duration.toPatientSec) / totalSec;
      } else if (elapsedSec < duration.toPatientSec + duration.boardingSec) {
        // Phase 2: reached the patient, briefly stationary while boarding.
        status = "Reached Patient";
        if (!reachedAt) reachedAt = nowIso;
        position = reachedPoint;
        progress = duration.toPatientSec / totalSec;
      } else if (elapsedSec < totalSec) {
        // Phase 3: transporting the patient to the recommended hospital.
        status = "Going to Hospital";
        if (!reachedAt) reachedAt = nowIso;
        if (!departAt) departAt = nowIso;
        const fraction =
          (elapsedSec - duration.toPatientSec - duration.boardingSec) / duration.toHospitalSec;
        position = pointAlongRoute(hospRoute, fraction) || reachedPoint;
        progress = (duration.toPatientSec + duration.boardingSec + fraction * duration.toHospitalSec) / totalSec;
      } else {
        // Phase 4: completed — ambulance is free again at the hospital.
        status = "Completed";
        if (!reachedAt) reachedAt = nowIso;
        if (!departAt) departAt = nowIso;
        completedAt = nowIso;
        // Exact hospital coordinates (OSRM geometry ends at the nearest road point,
        // which can be a few metres away) so a completed ambulance becomes Available
        // precisely at the hospital location.
        const hospRow = (await client.query("SELECT lat, lng FROM hospitals WHERE id = $1", [d.hospital_id])).rows[0];
        position = hospRow ? { lat: hospRow.lat, lng: hospRow.lng } : hospitalPoint;
        progress = 1;
        ambulanceStatus = "Available";
      }

      await namedQuery(
        client,
        `UPDATE dispatches SET
           status = @status,
           sim_progress = @sim_progress,
           current_lat = @current_lat,
           current_lng = @current_lng,
           reached_at = @reached_at,
           hospital_depart_at = @hospital_depart_at,
           completed_at = @completed_at,
           updated_at = @updated_at
         WHERE id = @id AND status IN ${ACTIVE_SQL}`,
        {
          id: d.id,
          status,
          sim_progress: round(Math.min(1, Math.max(0, progress)), 4),
          current_lat: round(position.lat, 6),
          current_lng: round(position.lng, 6),
          reached_at: reachedAt,
          hospital_depart_at: departAt,
          completed_at: completedAt,
          updated_at: nowIso,
        }
      );

      // The ambulance marker on the fleet map moves with the simulated vehicle too.
      await client.query(
        "UPDATE ambulances SET lat = $1, lng = $2, status = $3, updated_at = $4 WHERE id = $5",
        [round(position.lat, 6), round(position.lng, 6), ambulanceStatus, nowIso, d.ambulance_id]
      );
    }

    return active.length;
  });
}

let ticker = null;
let ticking = false;

/** One guarded simulator tick (skips if the previous tick is still running). */
async function safeTick() {
  if (ticking) return;
  ticking = true;
  try {
    await tickSimulations();
  } catch (error) {
    console.error("[simulator] tick failed:", error.message);
  } finally {
    ticking = false;
  }
}

/** Start the background simulation loop (called once from server.js). */
function startSimulator(intervalMs = 500) {
  if (ticker) return ticker;
  safeTick();
  ticker = setInterval(safeTick, intervalMs);
  return ticker;
}

function stopSimulator() {
  if (ticker) {
    clearInterval(ticker);
    ticker = null;
  }
}

module.exports = {
  SIM_SPEED_FACTOR,
  MIN_PHASE_REAL_SEC,
  BOARDING_REAL_SEC,
  phaseDurations,
  tickSimulations,
  startSimulator,
  stopSimulator,
};
