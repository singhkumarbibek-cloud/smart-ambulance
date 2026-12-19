/**
 * routes/auth.js — login (rate-limited), public registration (pending admin
 * approval) and current user.
 */
const express = require("express");
const bcrypt = require("bcryptjs");
const { rateLimit } = require("express-rate-limit");
const { query } = require("../db/database");
const { signToken, authenticate, findUserById } = require("../middleware/auth");
const { validateRegistration, firstError } = require("../utils/validate");
const { nowIso } = require("../utils/helpers");

const router = express.Router();
const BCRYPT_ROUNDS = 10;

/**
 * Brute-force protection: only FAILED login attempts are counted.
 * After 10 failures from the same IP within 15 minutes the endpoint returns 429.
 */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: "Too many failed login attempts. Please try again after 15 minutes." },
});

/** Rate-limit public account requests (all attempts counted). */
const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many account requests from this IP. Please try again later." },
});

/** GET /api/auth/hospitals — minimal public list used by the signup form. */
router.get("/hospitals", async (req, res) => {
  const result = await query("SELECT id, name, area FROM hospitals ORDER BY name");
  res.json({ hospitals: result.rows });
});

/** POST /api/auth/register — public account request (pending admin approval). */
router.post("/register", registerLimiter, async (req, res) => {
  const validation = validateRegistration(req.body || {});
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
      return res.status(400).json({
        error: "Selected hospital does not exist.",
        fields: { hospital_id: "Selected hospital does not exist." },
      });
    }
  }

  let created;
  try {
    created = await query(
      `INSERT INTO users (name, email, password_hash, role, hospital_id, is_approved, created_at)
       VALUES ($1, $2, $3, $4, $5, 0, $6)
       RETURNING id`,
      [v.name, v.email, bcrypt.hashSync(v.password, BCRYPT_ROUNDS), v.role, v.hospital_id, nowIso()]
    );
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: `An account with ${v.email} already exists.` });
    }
    throw error;
  }

  return res.status(201).json({
    message: "Account request submitted. An admin must approve it before you can sign in.",
    user: await findUserById(created.rows[0].id),
  });
});

/** POST /api/auth/login */
router.post("/login", loginLimiter, async (req, res) => {
  const email = String((req.body && req.body.email) || "").trim().toLowerCase();
  const password = String((req.body && req.body.password) || "");

  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required." });
  }

  const result = await query("SELECT * FROM users WHERE email = $1", [email]);
  const user = result.rows[0] || null;
  // bcrypt.compareSync compares the plain password with the stored hash.
  const passwordOk = user ? bcrypt.compareSync(password, user.password_hash) : false;

  if (!user || !passwordOk) {
    return res.status(401).json({ error: "Invalid email or password." });
  }

  // Self-registered accounts stay pending until an admin approves them.
  if (!user.is_approved) {
    return res.status(403).json({
      error: "Your account request is pending administrator approval. Please sign in after an admin approves it.",
      code: "PENDING_APPROVAL",
    });
  }

  const token = signToken(user);
  return res.json({ token, user: await findUserById(user.id) });
});

/** GET /api/auth/me — returns the signed-in user (used to restore a session). */
router.get("/me", authenticate, (req, res) => {
  res.json({ user: req.user });
});

module.exports = router;
module.exports.loginLimiter = loginLimiter;
