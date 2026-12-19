/**
 * auth.js — JWT authentication + role-based authorisation middleware.
 *
 * The JWT only stores the user id. On every request we re-load the user from
 * PostgreSQL so role / hospital changes and deletions take effect immediately.
 */
const jwt = require("jsonwebtoken");
const { query } = require("../db/database");

const JWT_SECRET = process.env.JWT_SECRET || "smart-ambulance-academic-demo-secret-change-me";
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "8h";

/** Create a signed JWT for a user row. */
function signToken(user) {
  return jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

/** Load the user (without password hash) joined with hospital name. */
async function findUserById(id) {
  const result = await query(
    `SELECT u.id, u.name, u.email, u.role, u.hospital_id, u.is_approved, u.created_at, h.name AS hospital_name
     FROM users u
     LEFT JOIN hospitals h ON h.id = u.hospital_id
     WHERE u.id = $1`,
    [id]
  );
  return result.rows[0] || null;
}

/** Require a valid `Authorization: Bearer <token>` header. */
async function authenticate(req, res, next) {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) {
    return res.status(401).json({ error: "Authentication required. Please sign in." });
  }

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch {
    return res.status(401).json({ error: "Invalid or expired session. Please sign in again." });
  }

  try {
    const user = await findUserById(payload.id);
    if (!user) {
      return res.status(401).json({ error: "Session is no longer valid. Please sign in again." });
    }
    if (!user.is_approved) {
      return res.status(403).json({ error: "Your account is pending administrator approval.", code: "PENDING_APPROVAL" });
    }
    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

/** Allow only the listed roles. Use after authenticate(). */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: "Authentication required. Please sign in." });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: "You do not have permission to perform this action." });
    }
    return next();
  };
}

module.exports = { JWT_SECRET, JWT_EXPIRES_IN, signToken, findUserById, authenticate, requireRole };
