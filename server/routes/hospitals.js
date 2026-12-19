/**
 * routes/hospitals.js — Hospital CRUD + bed / ICU / facility updates.
 *
 * Access rules:
 *   - Any signed-in user can READ hospitals.
 *   - Admin can add, fully edit and delete hospitals.
 *   - Hospital staff can edit ONLY their own hospital, and only its
 *     available beds, available ICU beds and facility list.
 *   - Dispatchers have read-only access.
 */
const express = require("express");
const { query } = require("../db/database");
const { authenticate, requireRole } = require("../middleware/auth");
const {
  validateHospital,
  validateStaffHospitalUpdate,
  firstError,
} = require("../utils/validate");
const { nowIso, parseHospital } = require("../utils/helpers");

const router = express.Router();

router.use(authenticate);

async function getHospitalRow(id) {
  const result = await query("SELECT * FROM hospitals WHERE id = $1", [id]);
  return result.rows[0] || null;
}

/** GET /api/hospitals */
router.get("/", async (req, res) => {
  const result = await query("SELECT * FROM hospitals ORDER BY id");
  res.json({ hospitals: result.rows.map(parseHospital) });
});

/** GET /api/hospitals/:id */
router.get("/:id", async (req, res) => {
  const row = await getHospitalRow(Number(req.params.id));
  if (!row) return res.status(404).json({ error: "Hospital not found." });
  return res.json({ hospital: parseHospital(row) });
});

/** POST /api/hospitals (admin) */
router.post("/", requireRole("admin"), async (req, res) => {
  const validation = validateHospital(req.body || {});
  if (!validation.valid) {
    return res.status(400).json({ error: firstError(validation.errors), fields: validation.errors });
  }
  const v = validation.value;

  const duplicate = await query("SELECT id FROM hospitals WHERE lower(name) = lower($1)", [v.name]);
  if (duplicate.rows.length > 0) {
    return res.status(409).json({ error: `A hospital named "${v.name}" already exists.` });
  }

  const now = nowIso();
  let created;
  try {
    created = await query(
      `INSERT INTO hospitals
         (name, area, phone, lat, lng, total_beds, available_beds, icu_total, icu_available, facilities, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING id`,
      [
        v.name, v.area, v.phone, v.lat, v.lng, v.total_beds, v.available_beds,
        v.icu_total, v.icu_available, JSON.stringify(v.facilities), now, now,
      ]
    );
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: `A hospital named "${v.name}" already exists.` });
    }
    throw error;
  }

  return res.status(201).json({ hospital: parseHospital(await getHospitalRow(created.rows[0].id)) });
});

/** PUT /api/hospitals/:id — admin full edit OR hospital staff limited edit of own hospital. */
router.put("/:id", requireRole("admin", "hospital"), async (req, res) => {
  const id = Number(req.params.id);
  const existingRow = await getHospitalRow(id);
  if (!existingRow) return res.status(404).json({ error: "Hospital not found." });
  const existing = parseHospital(existingRow);
  const body = req.body || {};

  /* ---------- Hospital staff: only own hospital, only beds / ICU / facilities ---------- */
  if (req.user.role === "hospital") {
    if (Number(req.user.hospital_id) !== id) {
      return res.status(403).json({ error: "Hospital staff can only update their own hospital." });
    }
    const validation = validateStaffHospitalUpdate(body, existing);
    if (!validation.valid) {
      return res.status(400).json({ error: firstError(validation.errors), fields: validation.errors });
    }
    const v = validation.value;
    await query(
      `UPDATE hospitals
       SET available_beds = $1, icu_available = $2, facilities = $3, updated_at = $4
       WHERE id = $5`,
      [v.available_beds, v.icu_available, JSON.stringify(v.facilities), nowIso(), id]
    );
    return res.json({ hospital: parseHospital(await getHospitalRow(id)) });
  }

  /* ---------- Admin: full update ---------- */
  const validation = validateHospital(body);
  if (!validation.valid) {
    return res.status(400).json({ error: firstError(validation.errors), fields: validation.errors });
  }
  const v = validation.value;

  const duplicate = await query(
    "SELECT id FROM hospitals WHERE lower(name) = lower($1) AND id <> $2",
    [v.name, id]
  );
  if (duplicate.rows.length > 0) {
    return res.status(409).json({ error: `A hospital named "${v.name}" already exists.` });
  }

  try {
    await query(
      `UPDATE hospitals
       SET name = $1, area = $2, phone = $3, lat = $4, lng = $5,
           total_beds = $6, available_beds = $7, icu_total = $8, icu_available = $9,
           facilities = $10, updated_at = $11
       WHERE id = $12`,
      [
        v.name, v.area, v.phone, v.lat, v.lng, v.total_beds, v.available_beds,
        v.icu_total, v.icu_available, JSON.stringify(v.facilities), nowIso(), id,
      ]
    );
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: `A hospital named "${v.name}" already exists.` });
    }
    throw error;
  }

  return res.json({ hospital: parseHospital(await getHospitalRow(id)) });
});

/** DELETE /api/hospitals/:id (admin) */
router.delete("/:id", requireRole("admin"), async (req, res) => {
  const id = Number(req.params.id);
  const existing = await getHospitalRow(id);
  if (!existing) return res.status(404).json({ error: "Hospital not found." });

  const usedResult = await query("SELECT COUNT(*) AS count FROM dispatches WHERE hospital_id = $1", [id]);
  const used = usedResult.rows[0].count;
  if (used > 0) {
    return res.status(409).json({
      error: `Cannot delete ${existing.name}: it appears in ${used} dispatch record(s), so the history would break. Edit it instead.`,
    });
  }
  const staffResult = await query("SELECT COUNT(*) AS count FROM users WHERE hospital_id = $1", [id]);
  const staff = staffResult.rows[0].count;
  if (staff > 0) {
    return res.status(409).json({
      error: `Cannot delete ${existing.name}: ${staff} user account(s) are linked to it. Reassign those users first.`,
    });
  }

  await query("DELETE FROM hospitals WHERE id = $1", [id]);
  return res.json({ message: `Hospital ${existing.name} deleted.` });
});

module.exports = router;
