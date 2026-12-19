/**
 * routes/emergencies.js — Recommendation, dispatch lifecycle, history & CSV export.
 * Mounted at /api (all endpoints require dispatcher or admin role).
 *
 *   POST /api/emergencies/recommend    run both engines, return top 3 + best combo
 *   POST /api/dispatches               confirm dispatch (transactional)
 *   GET  /api/dispatches               searchable / filterable history
 *   GET  /api/dispatches/export.csv    filtered history as CSV
 *   GET  /api/dispatches/:id           full dispatch incl. route geometry + live position
 *   POST /api/dispatches/:id/cancel    cancel an active dispatch and restore resources
 */
const express = require("express");
const { performance } = require("perf_hooks");
const { query, withTransaction, namedQuery } = require("../db/database");
const { authenticate, requireRole } = require("../middleware/auth");
const { validateEmergency, firstError } = require("../utils/validate");
const {
  nowIso,
  parseHospital,
  DISPATCH_SELECT,
  formatDispatch,
  buildCsv,
  ACTIVE_STATUSES,
  ALL_STATUSES,
  dispatchCode,
} = require("../utils/helpers");
const {
  recommendEmergency,
  requiresALS,
  ALS_MISMATCH_PENALTY_MIN,
  bedPenalty,
} = require("../services/engine");
const { defaultRouter, round } = require("../services/engine/geo");
const { SIM_SPEED_FACTOR } = require("../services/simulator");
const { CATEGORIES } = require("../../seed/data");

const router = express.Router();

// Only dispatcher and admin can use emergency / dispatch endpoints.
router.use(authenticate, requireRole("dispatcher", "admin"));

// Timezone used when comparing history date filters (YYYY-MM-DD) with stored UTC timestamps.
const APP_TIMEZONE = /^[A-Za-z0-9_+\-/]+$/.test(process.env.APP_TIMEZONE || "")
  ? process.env.APP_TIMEZONE
  : "Asia/Kolkata";

/** Convert `?` placeholders to PostgreSQL `$1, $2, ...` (in order of appearance). */
function toPositional(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

/* ====================================================================== */
/* 1. Recommendation                                                      */
/* ====================================================================== */

/** POST /api/emergencies/recommend */
router.post("/emergencies/recommend", async (req, res) => {
  const validation = validateEmergency(req.body || {});
  if (!validation.valid) {
    return res.status(400).json({ error: firstError(validation.errors), fields: validation.errors });
  }
  const e = validation.value;

  // Live fleet + hospitals from PostgreSQL (only Available ambulances pass the engine filter).
  const ambulances = (await query("SELECT * FROM ambulances ORDER BY id")).rows;
  const hospitals = (await query("SELECT * FROM hospitals ORDER BY id")).rows.map(parseHospital);

  const recommendation = await recommendEmergency(
    {
      lat: e.lat,
      lng: e.lng,
      category: e.category,
      severity: e.severity,
      facilities: e.facilities,
      traffic: e.traffic,
    },
    { ambulances, hospitals }
  );

  return res.json({ emergency: e, recommendation });
});

/* ====================================================================== */
/* 2. Confirm dispatch                                                    */
/* ====================================================================== */

/** POST /api/dispatches — saves the dispatch, marks ambulance On Duty, reserves a bed (+ ICU). */
router.post("/dispatches", async (req, res) => {
  const body = req.body || {};
  const validation = validateEmergency(body);
  if (!validation.valid) {
    return res.status(400).json({ error: firstError(validation.errors), fields: validation.errors });
  }
  const e = validation.value;
  const ambulanceId = Number(body.ambulanceId);
  const hospitalId = Number(body.hospitalId);
  if (!Number.isInteger(ambulanceId) || ambulanceId < 1) {
    return res.status(400).json({ error: "Please select an ambulance to dispatch." });
  }
  if (!Number.isInteger(hospitalId) || hospitalId < 1) {
    return res.status(400).json({ error: "Please select a hospital to dispatch to." });
  }

  const ambulance = (await query("SELECT * FROM ambulances WHERE id = $1", [ambulanceId])).rows[0];
  if (!ambulance) return res.status(404).json({ error: "Selected ambulance was not found." });
  if (ambulance.status !== "Available") {
    return res.status(409).json({
      error: `Selected ambulance (${ambulance.vehicle_number}) is not Available right now (status: ${ambulance.status}). Please run the recommendation again.`,
    });
  }

  const hospitalRow = (await query("SELECT * FROM hospitals WHERE id = $1", [hospitalId])).rows[0];
  if (!hospitalRow) return res.status(404).json({ error: "Selected hospital was not found." });
  const hospital = parseHospital(hospitalRow);

  // Server-side re-check of the hospital HARD FILTERS (never trust the client).
  // A dispatcher MAY override missing facilities for a partial match, but only by
  // explicitly sending overridePartial: true (the UI shows a warning + confirmation).
  // Bed availability (and ICU beds when ICU is needed) can never be overridden.
  const required = e.facilities;
  const missing = required.filter((f) => !hospital.facilities.includes(f));
  const overridePartial = body.overridePartial === true;
  if (missing.length > 0 && !overridePartial) {
    return res.status(409).json({
      error: `Selected hospital (${hospital.name}) is missing required facilities: ${missing.join(", ")}. Confirm the partial-match override to proceed anyway.`,
    });
  }
  if (hospital.available_beds <= 0) {
    return res.status(409).json({ error: `Selected hospital (${hospital.name}) has no free beds.` });
  }
  const icuNeeded = required.includes("ICU");
  if (icuNeeded && hospital.icu_available <= 0) {
    return res.status(409).json({ error: `Selected hospital (${hospital.name}) has no free ICU beds.` });
  }

  // Compute the two routes used by the dispatch + live tracking (OSRM or fallback).
  const patient = { lat: e.lat, lng: e.lng };
  const startedAt = performance.now();
  let routeToPatient;
  let routeToHospital;
  try {
    [routeToPatient, routeToHospital] = await Promise.all([
      defaultRouter({ lat: ambulance.lat, lng: ambulance.lng }, patient, e.traffic),
      defaultRouter(patient, { lat: hospital.lat, lng: hospital.lng }, e.traffic),
    ]);
  } catch {
    return res.status(502).json({ error: "Could not compute the route right now. Please try again." });
  }
  const routingMs = round(performance.now() - startedAt, 2);

  const needALS = requiresALS(e.category, e.severity);
  const ambulancePenalty = needALS && ambulance.type !== "ALS" ? ALS_MISMATCH_PENALTY_MIN : 0;
  const ambulanceScore = round(routeToPatient.durationMin + ambulancePenalty, 2);
  const hospitalScore = round(routeToHospital.durationMin + bedPenalty(hospital.available_beds), 2);
  const totalTimeMin = round(routeToPatient.durationMin + routeToHospital.durationMin, 2);
  const routingSource = routeToPatient.source === routeToHospital.source ? routeToPatient.source : "mixed";
  const now = nowIso();

  /**
   * One PostgreSQL transaction:
   *   - locks + re-verifies availability (prevents double-booking),
   *   - inserts the dispatch row,
   *   - marks the ambulance On Duty,
   *   - decrements general beds and (if needed) ICU beds.
   */
  let newId;
  try {
    newId = await withTransaction(async (client) => {
      const freshAmb = (await client.query("SELECT * FROM ambulances WHERE id = $1 FOR UPDATE", [ambulanceId])).rows[0];
      if (!freshAmb || freshAmb.status !== "Available") {
        throw Object.assign(new Error("This ambulance was just assigned to another dispatch. Please re-run the recommendation."), { status: 409 });
      }
      const freshHosp = (await client.query("SELECT * FROM hospitals WHERE id = $1 FOR UPDATE", [hospitalId])).rows[0];
      if (!freshHosp || freshHosp.available_beds <= 0) {
        throw Object.assign(new Error("This hospital has no free beds any more. Please re-run the recommendation."), { status: 409 });
      }
      if (icuNeeded && freshHosp.icu_available <= 0) {
        throw Object.assign(new Error("This hospital has no free ICU beds any more. Please re-run the recommendation."), { status: 409 });
      }

      const inserted = await namedQuery(
        client,
        `INSERT INTO dispatches (
           patient_name, patient_phone, patient_area, category, severity, facilities_required, use_icu,
           traffic_level, patient_lat, patient_lng, ambulance_id, hospital_id, status,
           ambulance_eta_min, hospital_eta_min, ambulance_distance_km, hospital_distance_km,
           total_time_min, ambulance_score, hospital_score, engine_time_ms, routing_source,
           ambulance_route, hospital_route, sim_speed_factor, sim_progress, current_lat, current_lng,
           created_by, created_at, dispatched_at, updated_at
         ) VALUES (
           @patient_name, @patient_phone, @patient_area, @category, @severity, @facilities_required, @use_icu,
           @traffic_level, @patient_lat, @patient_lng, @ambulance_id, @hospital_id, 'Dispatched',
           @ambulance_eta_min, @hospital_eta_min, @ambulance_distance_km, @hospital_distance_km,
           @total_time_min, @ambulance_score, @hospital_score, @engine_time_ms, @routing_source,
           @ambulance_route, @hospital_route, @sim_speed_factor, 0, @current_lat, @current_lng,
           @created_by, @created_at, @dispatched_at, @updated_at
         ) RETURNING id`,
        {
          patient_name: e.patientName,
          patient_phone: e.patientPhone,
          patient_area: e.area,
          category: e.category,
          severity: e.severity,
          facilities_required: JSON.stringify(e.facilities),
          use_icu: icuNeeded ? 1 : 0,
          traffic_level: e.traffic,
          patient_lat: e.lat,
          patient_lng: e.lng,
          ambulance_id: ambulanceId,
          hospital_id: hospitalId,
          ambulance_eta_min: routeToPatient.durationMin,
          hospital_eta_min: routeToHospital.durationMin,
          ambulance_distance_km: routeToPatient.distanceKm,
          hospital_distance_km: routeToHospital.distanceKm,
          total_time_min: totalTimeMin,
          ambulance_score: ambulanceScore,
          hospital_score: hospitalScore,
          engine_time_ms: routingMs,
          routing_source: routingSource,
          ambulance_route: JSON.stringify(routeToPatient.geometry),
          hospital_route: JSON.stringify(routeToHospital.geometry),
          sim_speed_factor: SIM_SPEED_FACTOR,
          current_lat: ambulance.lat,
          current_lng: ambulance.lng,
          created_by: req.user.id,
          created_at: now,
          dispatched_at: now,
          updated_at: now,
        }
      );

      const dispatchId = inserted.rows[0].id;
      await client.query("UPDATE ambulances SET status = 'On Duty', updated_at = $1 WHERE id = $2", [now, ambulanceId]);
      await client.query(
        "UPDATE hospitals SET available_beds = available_beds - 1, icu_available = icu_available - $1, updated_at = $2 WHERE id = $3",
        [icuNeeded ? 1 : 0, now, hospitalId]
      );

      return dispatchId;
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    throw error;
  }

  const row = (await query(`${DISPATCH_SELECT} WHERE d.id = $1`, [newId])).rows[0];
  return res.status(201).json({ dispatch: formatDispatch(row, { includeRoutes: true }) });
});

/* ====================================================================== */
/* 3. History search / filters                                            */
/* ====================================================================== */

/** Build parameterised WHERE clause for history list + CSV export. */
function buildDispatchFilters(q) {
  const where = [];
  const params = [];
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;

  const search = String(q.search || "").trim();
  if (search) {
    // Escape LIKE wildcards so the user's text is matched literally.
    const like = `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const clauses = [
      "d.patient_name ILIKE ? ESCAPE '\\'",
      "d.patient_phone ILIKE ? ESCAPE '\\'",
      "COALESCE(d.patient_area, '') ILIKE ? ESCAPE '\\'",
      "d.category ILIKE ? ESCAPE '\\'",
      "a.vehicle_number ILIKE ? ESCAPE '\\'",
      "h.name ILIKE ? ESCAPE '\\'",
    ];
    for (let i = 0; i < 6; i += 1) params.push(like);
    // Also allow searching by numeric id or dispatch code like DSP-0004 / 4.
    const idMatch = search.toUpperCase().match(/^(?:DSP-?)?(\d{1,9})$/);
    if (idMatch) {
      clauses.push("d.id = ?");
      params.push(Number(idMatch[1]));
    }
    where.push(`(${clauses.join(" OR ")})`);
  }

  const status = String(q.status || "").trim();
  if (status && ALL_STATUSES.includes(status)) {
    where.push("d.status = ?");
    params.push(status);
  }
  const category = String(q.category || "").trim();
  if (category && CATEGORIES.includes(category)) {
    where.push("d.category = ?");
    params.push(category);
  }
  const from = String(q.from || "").trim();
  if (datePattern.test(from)) {
    where.push(`(d.created_at::timestamptz AT TIME ZONE '${APP_TIMEZONE}')::date >= ?::date`);
    params.push(from);
  }
  const to = String(q.to || "").trim();
  if (datePattern.test(to)) {
    where.push(`(d.created_at::timestamptz AT TIME ZONE '${APP_TIMEZONE}')::date <= ?::date`);
    params.push(to);
  }

  return { whereSql: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
}

/** GET /api/dispatches?search=&status=&category=&from=&to= */
router.get("/dispatches", async (req, res) => {
  const { whereSql, params } = buildDispatchFilters(req.query);
  const sql = toPositional(`${DISPATCH_SELECT} ${whereSql} ORDER BY d.id DESC LIMIT 500`);
  const rows = (await query(sql, params)).rows;
  res.json({ dispatches: rows.map((row) => formatDispatch(row)), count: rows.length });
});

/** GET /api/dispatches/export.csv — same filters as the history table. */
router.get("/dispatches/export.csv", async (req, res) => {
  const { whereSql, params } = buildDispatchFilters(req.query);
  const sql = toPositional(`${DISPATCH_SELECT} ${whereSql} ORDER BY d.id DESC`);
  const rows = (await query(sql, params)).rows;

  const headers = [
    "Dispatch ID", "Code", "Created At", "Patient Name", "Phone", "Area", "Category", "Severity",
    "Facilities Required", "Traffic", "Ambulance", "Ambulance Type", "Hospital", "Hospital Area",
    "Status", "Ambulance ETA (min)", "Hospital ETA (min)", "Total Time (min)", "Ambulance Distance (km)",
    "Hospital Distance (km)", "Engine Time (ms)", "Routing Source", "Reached At", "Completed At", "Cancelled At",
  ];
  const csvRows = rows.map((d) => [
    d.id, dispatchCode(d.id), d.created_at, d.patient_name, d.patient_phone, d.patient_area || "",
    d.category, d.severity, JSON.parse(d.facilities_required || "[]").join("; "), d.traffic_level,
    d.vehicle_number, d.ambulance_type, d.hospital_name, d.hospital_area, d.status,
    d.ambulance_eta_min, d.hospital_eta_min, d.total_time_min, d.ambulance_distance_km,
    d.hospital_distance_km, d.engine_time_ms, d.routing_source,
    d.reached_at || "", d.completed_at || "", d.cancelled_at || "",
  ]);

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="dispatch-history.csv"');
  res.send(buildCsv(headers, csvRows));
});

/* ====================================================================== */
/* 4. Dispatch detail + cancel                                            */
/* ====================================================================== */

/** GET /api/dispatches/:id — includes routes + latest simulated position (polled for live tracking). */
router.get("/dispatches/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Invalid dispatch id." });
  const row = (await query(`${DISPATCH_SELECT} WHERE d.id = $1`, [id])).rows[0];
  if (!row) return res.status(404).json({ error: "Dispatch not found." });
  return res.json({ dispatch: formatDispatch(row, { includeRoutes: true }) });
});

/** POST /api/dispatches/:id/cancel — cancels an active dispatch and restores resources. */
router.post("/dispatches/:id/cancel", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(404).json({ error: "Dispatch not found." });
  const existing = (await query(`${DISPATCH_SELECT} WHERE d.id = $1`, [id])).rows[0];
  if (!existing) return res.status(404).json({ error: "Dispatch not found." });
  if (!ACTIVE_STATUSES.includes(existing.status)) {
    return res.status(409).json({
      error: `Only active dispatches can be cancelled (current status: ${existing.status}).`,
    });
  }

  const now = nowIso();
  try {
    await withTransaction(async (client) => {
      const fresh = (await client.query("SELECT * FROM dispatches WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (!fresh || !ACTIVE_STATUSES.includes(fresh.status)) {
        throw Object.assign(new Error("This dispatch is no longer active."), { status: 409 });
      }

      await client.query(
        "UPDATE dispatches SET status = 'Cancelled', cancelled_at = $1, updated_at = $2 WHERE id = $3",
        [now, now, id]
      );

      // Give the reserved bed(s) back (capped at total capacity).
      await client.query(
        `UPDATE hospitals
         SET available_beds = LEAST(total_beds, available_beds + 1),
             icu_available  = LEAST(icu_total, icu_available + $1),
             updated_at = $2
         WHERE id = $3`,
        [fresh.use_icu ? 1 : 0, now, fresh.hospital_id]
      );

      // Free the ambulance at its current simulated position.
      await client.query(
        "UPDATE ambulances SET status = 'Available', lat = COALESCE($1, lat), lng = COALESCE($2, lng), updated_at = $3 WHERE id = $4",
        [fresh.current_lat, fresh.current_lng, now, fresh.ambulance_id]
      );
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    throw error;
  }

  const row = (await query(`${DISPATCH_SELECT} WHERE d.id = $1`, [id])).rows[0];
  return res.json({ dispatch: formatDispatch(row, { includeRoutes: true }) });
});

module.exports = router;
