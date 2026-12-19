/**
 * routes/ambulances.js — Fleet CRUD + status toggle.
 *   GET    /api/ambulances            any signed-in user
 *   POST   /api/ambulances            admin
 *   PUT    /api/ambulances/:id        admin (full edit)
 *   PATCH  /api/ambulances/:id/status admin (Available <-> Offline toggle)
 *   DELETE /api/ambulances/:id        admin (blocked if On Duty / used in history)
 */
const express = require("express");
const { query } = require("../db/database");
const { authenticate, requireRole } = require("../middleware/auth");
const { validateAmbulance, firstError } = require("../utils/validate");
const { nowIso } = require("../utils/helpers");

const router = express.Router();

router.use(authenticate);

async function getAmbulance(id) {
  const result = await query("SELECT * FROM ambulances WHERE id = $1", [id]);
  return result.rows[0] || null;
}

/** GET /api/ambulances?status=&type= */
router.get("/", async (req, res) => {
  const where = [];
  const params = [];
  if (req.query.status) {
    params.push(String(req.query.status));
    where.push(`status = $${params.length}`);
  }
  if (req.query.type) {
    params.push(String(req.query.type));
    where.push(`type = $${params.length}`);
  }
  const sql = `SELECT * FROM ambulances ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id`;
  const result = await query(sql, params);
  res.json({ ambulances: result.rows });
});

/** POST /api/ambulances */
router.post("/", requireRole("admin"), async (req, res) => {
  const validation = validateAmbulance(req.body || {});
  if (!validation.valid) {
    return res.status(400).json({ error: firstError(validation.errors), fields: validation.errors });
  }
  const v = validation.value;

  const duplicate = await query("SELECT id FROM ambulances WHERE vehicle_number = $1", [v.vehicle_number]);
  if (duplicate.rows.length > 0) {
    return res.status(409).json({ error: `Vehicle ${v.vehicle_number} already exists.` });
  }

  const now = nowIso();
  let created;
  try {
    created = await query(
      `INSERT INTO ambulances (vehicle_number, type, driver_name, driver_phone, lat, lng, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [v.vehicle_number, v.type, v.driver_name, v.driver_phone, v.lat, v.lng, v.status, now, now]
    );
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: `Vehicle ${v.vehicle_number} already exists.` });
    }
    throw error;
  }

  return res.status(201).json({ ambulance: await getAmbulance(created.rows[0].id) });
});

/** PUT /api/ambulances/:id — full edit (admin). */
router.put("/:id", requireRole("admin"), async (req, res) => {
  const id = Number(req.params.id);
  const existing = await getAmbulance(id);
  if (!existing) return res.status(404).json({ error: "Ambulance not found." });

  const validation = validateAmbulance(req.body || {}, existing);
  if (!validation.valid) {
    return res.status(400).json({ error: firstError(validation.errors), fields: validation.errors });
  }
  const v = validation.value;

  const duplicate = await query(
    "SELECT id FROM ambulances WHERE vehicle_number = $1 AND id <> $2",
    [v.vehicle_number, id]
  );
  if (duplicate.rows.length > 0) {
    return res.status(409).json({ error: `Vehicle ${v.vehicle_number} already exists.` });
  }

  try {
    await query(
      `UPDATE ambulances
       SET vehicle_number = $1, type = $2, driver_name = $3, driver_phone = $4, lat = $5, lng = $6, status = $7, updated_at = $8
       WHERE id = $9`,
      [v.vehicle_number, v.type, v.driver_name, v.driver_phone, v.lat, v.lng, v.status, nowIso(), id]
    );
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: `Vehicle ${v.vehicle_number} already exists.` });
    }
    throw error;
  }

  return res.json({ ambulance: await getAmbulance(id) });
});

/** PATCH /api/ambulances/:id/status — quick Available <-> Offline toggle. */
router.patch("/:id/status", requireRole("admin"), async (req, res) => {
  const id = Number(req.params.id);
  const existing = await getAmbulance(id);
  if (!existing) return res.status(404).json({ error: "Ambulance not found." });

  const status = String((req.body && req.body.status) || "").trim();
  if (!["Available", "Offline"].includes(status)) {
    return res.status(400).json({ error: "Status must be Available or Offline." });
  }
  if (existing.status === "On Duty") {
    return res.status(409).json({
      error: "This ambulance is On Duty. Status returns to Available automatically when the dispatch completes.",
    });
  }

  await query("UPDATE ambulances SET status = $1, updated_at = $2 WHERE id = $3", [status, nowIso(), id]);
  return res.json({ ambulance: await getAmbulance(id) });
});

/** DELETE /api/ambulances/:id */
router.delete("/:id", requireRole("admin"), async (req, res) => {
  const id = Number(req.params.id);
  const existing = await getAmbulance(id);
  if (!existing) return res.status(404).json({ error: "Ambulance not found." });

  if (existing.status === "On Duty") {
    return res.status(409).json({ error: "Cannot delete an ambulance that is On Duty." });
  }
  const usedResult = await query("SELECT COUNT(*) AS count FROM dispatches WHERE ambulance_id = $1", [id]);
  const used = usedResult.rows[0].count;
  if (used > 0) {
    return res.status(409).json({
      error: `Cannot delete ${existing.vehicle_number}: it appears in ${used} dispatch record(s). Set it Offline instead to keep the history intact.`,
    });
  }

  await query("DELETE FROM ambulances WHERE id = $1", [id]);
  return res.json({ message: `Ambulance ${existing.vehicle_number} deleted.` });
});

module.exports = router;
