/**
 * routes/users.js — User management (admin only).
 * Passwords are always hashed with bcrypt before being stored and are never returned by the API.
 */
const express = require("express");
const bcrypt = require("bcryptjs");
const { query } = require("../db/database");
const { authenticate, requireRole, findUserById } = require("../middleware/auth");
const { validateUser, firstError } = require("../utils/validate");
const { nowIso } = require("../utils/helpers");

const router = express.Router();

router.use(authenticate, requireRole("admin"));

const BCRYPT_ROUNDS = 10;

async function listUsers() {
  const result = await query(
    `SELECT u.id, u.name, u.email, u.role, u.hospital_id, u.is_approved, u.created_at, h.name AS hospital_name
     FROM users u
     LEFT JOIN hospitals h ON h.id = u.hospital_id
     ORDER BY u.id`
  );
  return result.rows;
}

async function adminCount() {
  const result = await query("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'");
  return result.rows[0].count;
}

/** GET /api/users */
router.get("/", async (req, res) => {
  res.json({ users: await listUsers() });
});

/** POST /api/users */
router.post("/", async (req, res) => {
  const validation = validateUser(req.body || {});
  if (!validation.valid) {
    return res.status(400).json({ error: firstError(validation.errors), fields: validation.errors });
  }
  const v = validation.value;

  const duplicate = await query("SELECT id FROM users WHERE lower(email) = lower($1)", [v.email]);
  if (duplicate.rows.length > 0) {
    return res.status(409).json({ error: `An account with ${v.email} already exists.` });
  }

  if (v.role === "hospital") {
    const hospital = await query("SELECT id FROM hospitals WHERE id = $1", [v.hospital_id]);
    if (hospital.rows.length === 0) {
      return res.status(400).json({ error: "Selected hospital does not exist." });
    }
  }

  let created;
  try {
    created = await query(
      `INSERT INTO users (name, email, password_hash, role, hospital_id, is_approved, created_at)
       VALUES ($1, $2, $3, $4, $5, 1, $6)
       RETURNING id`,
      [v.name, v.email, bcrypt.hashSync(v.password, BCRYPT_ROUNDS), v.role, v.hospital_id, nowIso()]
    );
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: `An account with ${v.email} already exists.` });
    }
    throw error;
  }

  return res.status(201).json({ user: await findUserById(created.rows[0].id) });
});

/** PATCH /api/users/:id/approve — admin confirms a pending self-registered account. */
router.patch("/:id/approve", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(404).json({ error: "User not found." });
  const existingResult = await query("SELECT * FROM users WHERE id = $1", [id]);
  const existing = existingResult.rows[0];
  if (!existing) return res.status(404).json({ error: "User not found." });

  if (!existing.is_approved) {
    await query("UPDATE users SET is_approved = 1 WHERE id = $1", [id]);
  }
  return res.json({
    message: `${existing.email} is approved and can sign in now.`,
    user: await findUserById(id),
  });
});

/** PUT /api/users/:id */
router.put("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(404).json({ error: "User not found." });
  const existingResult = await query("SELECT * FROM users WHERE id = $1", [id]);
  const existing = existingResult.rows[0];
  if (!existing) return res.status(404).json({ error: "User not found." });

  const validation = validateUser(req.body || {}, { existing });
  if (!validation.valid) {
    return res.status(400).json({ error: firstError(validation.errors), fields: validation.errors });
  }
  const v = validation.value;

  const duplicate = await query(
    "SELECT id FROM users WHERE lower(email) = lower($1) AND id <> $2",
    [v.email, id]
  );
  if (duplicate.rows.length > 0) {
    return res.status(409).json({ error: `An account with ${v.email} already exists.` });
  }

  if (existing.role === "admin" && v.role !== "admin" && (await adminCount()) <= 1) {
    return res.status(400).json({ error: "At least one admin account is required." });
  }
  if (v.role === "hospital") {
    const hospital = await query("SELECT id FROM hospitals WHERE id = $1", [v.hospital_id]);
    if (hospital.rows.length === 0) {
      return res.status(400).json({ error: "Selected hospital does not exist." });
    }
  }

  try {
    if (v.password) {
      await query(
        "UPDATE users SET name = $1, email = $2, role = $3, hospital_id = $4, password_hash = $5 WHERE id = $6",
        [v.name, v.email, v.role, v.hospital_id, bcrypt.hashSync(v.password, BCRYPT_ROUNDS), id]
      );
    } else {
      await query(
        "UPDATE users SET name = $1, email = $2, role = $3, hospital_id = $4 WHERE id = $5",
        [v.name, v.email, v.role, v.hospital_id, id]
      );
    }
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: `An account with ${v.email} already exists.` });
    }
    throw error;
  }

  return res.json({ user: await findUserById(id) });
});

/** DELETE /api/users/:id */
router.delete("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(404).json({ error: "User not found." });
  if (id === req.user.id) {
    return res.status(400).json({ error: "You cannot delete your own account." });
  }
  const existingResult = await query("SELECT * FROM users WHERE id = $1", [id]);
  const existing = existingResult.rows[0];
  if (!existing) return res.status(404).json({ error: "User not found." });

  if (existing.role === "admin" && (await adminCount()) <= 1) {
    return res.status(400).json({ error: "At least one admin account is required." });
  }

  await query("DELETE FROM users WHERE id = $1", [id]);
  return res.json({ message: `User ${existing.email} deleted.` });
});

module.exports = router;
