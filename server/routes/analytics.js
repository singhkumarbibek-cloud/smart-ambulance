/**
 * routes/analytics.js — Aggregated statistics for the Analytics page.
 * Access: admin + dispatcher.
 */
const express = require("express");
const { query } = require("../db/database");
const { authenticate, requireRole } = require("../middleware/auth");

const router = express.Router();
router.use(authenticate, requireRole("admin", "dispatcher"));

/** GET /api/analytics */
router.get("/", async (req, res) => {
  // 1. Overall counts
  const totals = (
    await query(
      `SELECT
         COUNT(*) AS total,
         COALESCE(SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END), 0) AS completed,
         COALESCE(SUM(CASE WHEN status IN ('Dispatched','Reached Patient','Going to Hospital') THEN 1 ELSE 0 END), 0) AS active,
         COALESCE(SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END), 0) AS cancelled
       FROM dispatches`
    )
  ).rows[0];

  // 2. Average response / ETA figures (completed dispatches only, so the numbers are meaningful)
  const averages = (
    await query(
      `SELECT
         ROUND(AVG(ambulance_eta_min)::numeric, 2) AS "avgAmbulanceEtaMin",
         ROUND(AVG(hospital_eta_min)::numeric, 2) AS "avgHospitalEtaMin",
         ROUND(AVG(total_time_min)::numeric, 2) AS "avgTotalTimeMin",
         ROUND(AVG(engine_time_ms)::numeric, 2) AS "avgEngineTimeMs",
         ROUND(AVG(EXTRACT(EPOCH FROM (completed_at::timestamptz - dispatched_at::timestamptz)) / 60.0)::numeric, 2) AS "avgResponseMin"
       FROM dispatches
       WHERE status = 'Completed'`
    )
  ).rows[0];

  // 3. Breakdowns
  const byCategory = (
    await query("SELECT category, COUNT(*) AS count FROM dispatches GROUP BY category ORDER BY count DESC, category")
  ).rows;
  const byStatus = (
    await query("SELECT status, COUNT(*) AS count FROM dispatches GROUP BY status ORDER BY count DESC")
  ).rows;
  const bySeverity = (
    await query("SELECT severity, COUNT(*) AS count FROM dispatches GROUP BY severity ORDER BY count DESC")
  ).rows;

  // 4. Hospital utilisation: live bed occupancy + dispatch workload
  const hospitals = (
    await query(
      `SELECT
         h.id, h.name, h.area, h.total_beds, h.available_beds, h.icu_total, h.icu_available,
         CASE WHEN h.total_beds > 0
              THEN ROUND((h.total_beds - h.available_beds) * 100.0 / h.total_beds, 1)
              ELSE 0 END AS "occupancyPct",
         CASE WHEN h.icu_total > 0
              THEN ROUND((h.icu_total - h.icu_available) * 100.0 / h.icu_total, 1)
              ELSE 0 END AS "icuOccupancyPct",
         COUNT(d.id) AS dispatches,
         COALESCE(SUM(CASE WHEN d.status = 'Completed' THEN 1 ELSE 0 END), 0) AS completed,
         COALESCE(SUM(CASE WHEN d.status IN ('Dispatched','Reached Patient','Going to Hospital') THEN 1 ELSE 0 END), 0) AS active
       FROM hospitals h
       LEFT JOIN dispatches d ON d.hospital_id = h.id
       GROUP BY h.id
       ORDER BY dispatches DESC, h.name ASC`
    )
  ).rows;

  // 5. Ambulance utilisation: workload per vehicle + current status
  const ambulances = (
    await query(
      `SELECT
         a.id, a.vehicle_number, a.type, a.status,
         COUNT(d.id) AS dispatches,
         COALESCE(SUM(CASE WHEN d.status = 'Completed' THEN 1 ELSE 0 END), 0) AS completed,
         COALESCE(SUM(CASE WHEN d.status IN ('Dispatched','Reached Patient','Going to Hospital') THEN 1 ELSE 0 END), 0) AS active,
         COALESCE(SUM(CASE WHEN d.status = 'Cancelled' THEN 1 ELSE 0 END), 0) AS cancelled
       FROM ambulances a
       LEFT JOIN dispatches d ON d.ambulance_id = a.id
       GROUP BY a.id
       ORDER BY dispatches DESC, a.vehicle_number ASC`
    )
  ).rows;

  res.json({
    totals,
    averages,
    byCategory,
    byStatus,
    bySeverity,
    hospitals,
    ambulances,
    generatedAt: new Date().toISOString(),
  });
});

module.exports = router;
