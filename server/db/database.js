/**
 * PostgreSQL connection pool (pg) — works with Supabase Postgres and any
 * standard PostgreSQL server (Railway, Render, Neon, local Postgres...).
 *
 * Configuration (read from smart-ambulance/.env or the process environment):
 *   DATABASE_URL  postgres connection string, e.g.
 *                 postgresql://postgres.xxxx:PASSWORD@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require
 *                 (PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE are also supported)
 *   PGSSL         "require" | "disable" (optional; remote hosts use SSL by default,
 *                 localhost / 127.0.0.1 stays unencrypted unless set)
 *
 * Every API route, the simulator and the seed script use the async helpers
 * below (`query`, `withTransaction`, `namedQuery`) instead of opening
 * connections directly.
 */
const path = require("path");
const fs = require("fs");
const { Pool, types } = require("pg");

// Load smart-ambulance/.env if present (no-op when the file does not exist).
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

// pg returns BIGINT (COUNT/SUM) and NUMERIC (ROUND/AVG) as strings by default.
// The API has always returned plain numbers, so parse them back to JS numbers.
types.setTypeParser(20, (value) => parseInt(value, 10));
types.setTypeParser(1700, (value) => parseFloat(value));

const DATABASE_URL = process.env.DATABASE_URL || "";

/**
 * pg v8.13+ treats sslmode=require in the URI as verify-full (rejects Supabase's
 * provider-managed certificate chain). We strip `sslmode` from the URI and decide
 * SSL explicitly via resolveSsl() below (encrypted, no CA pinning for remote hosts).
 */
function stripSslMode(urlString) {
  if (!urlString) return urlString;
  try {
    const url = new URL(urlString);
    url.searchParams.delete("sslmode");
    return url.toString();
  } catch {
    return urlString;
  }
}

const CONNECTION_STRING = stripSslMode(DATABASE_URL);

/** True when the user supplied DATABASE_URL or individual PG* variables. */
function hasDatabaseConfig() {
  return Boolean(
    DATABASE_URL ||
      process.env.PGHOST ||
      process.env.PGDATABASE ||
      process.env.PGUSER ||
      process.env.PGPASSWORD
  );
}

/** Decide whether to use SSL for the connection. */
function resolveSsl() {
  const flag = String(process.env.PGSSL || "").trim().toLowerCase();
  if (flag === "disable" || flag === "false" || flag === "off") return false;
  if (flag === "require" || flag === "true" || flag === "on") return { rejectUnauthorized: false };
  if (!DATABASE_URL) return false;
  if (/sslmode=disable/i.test(DATABASE_URL)) return false;
  try {
    const host = new URL(DATABASE_URL).hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") return false;
  } catch {
    /* malformed URL will be reported by pg when connecting */
  }
  // Supabase (and other hosted Postgres) require SSL; their certificates are
  // managed by the provider, so we encrypt without pinning the CA bundle.
  return { rejectUnauthorized: false };
}

const pool = new Pool({
  ...(CONNECTION_STRING ? { connectionString: CONNECTION_STRING } : {}),
  ssl: resolveSsl(),
  max: Number(process.env.PG_POOL_MAX) || 10,
  // Close idle connections quickly: hosted poolers (Supabase) drop idle sockets,
  // and TCP keepalive detects dead peers instead of failing a user request.
  idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS) || 10000,
  keepAlive: true,
  connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS) || 10000,
});

// Every pooled client gets an error listener so a dropped idle/checked-out socket
// (ECONNRESET, pooler timeout...) is logged and recycled instead of crashing Node.
pool.on("connect", (client) => {
  client.on("error", (error) => {
    console.error("[db] Client connection error (will be recycled):", error.message);
  });
});

pool.on("error", (error) => {
  console.error("[db] Unexpected idle client error:", error.message);
});

/** Human-readable database target (password masked) for startup logs. */
function dbLabel() {
  if (DATABASE_URL) {
    try {
      const url = new URL(DATABASE_URL);
      const auth = url.username ? `${url.username}:***@` : "";
      return `${url.protocol}//${auth}${url.host}${url.pathname}`;
    } catch {
      return "(DATABASE_URL set)";
    }
  }
  if (!hasDatabaseConfig()) return "(not configured)";
  const host = process.env.PGHOST || "localhost";
  const port = process.env.PGPORT || "5432";
  const database = process.env.PGDATABASE || "postgres";
  return `postgresql://${host}:${port}/${database}`;
}

const DB_LABEL = dbLabel();

/** Run a parameterised SQL query ($1, $2, ...) and return the pg result. */
function query(text, params = []) {
  return pool.query(text, params);
}

/**
 * Run `fn(client)` inside a BEGIN/COMMIT transaction on a dedicated client.
 * Any thrown error triggers a ROLLBACK and is re-thrown to the caller.
 */
/** Errors that mean the socket/connection is unusable and must not be pooled again. */
function isConnectionError(error) {
  const code = error && error.code;
  if (!code) return false;
  return (
    ["ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "57P01", "57P02", "57P03", "08P01"].includes(code) ||
    /connection terminated|connection closed/i.test(String(error.message || ""))
  );
}

async function withTransaction(fn) {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    broken = isConnectionError(error);
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore rollback failure — the original error is more useful */
      broken = true;
    }
    throw error;
  } finally {
    // Destroy broken connections so the pool opens a fresh one on the next request.
    client.release(broken);
  }
}

/**
 * Convert `@name` placeholders into positional `$1, $2, ...` placeholders.
 * Useful for long INSERT statements where named parameters keep the code
 * readable while pg still receives a plain text + values array.
 */
function namedSql(text, params = {}) {
  const values = [];
  const sql = text.replace(/@([a-zA-Z_][a-zA-Z0-9_]*)/g, (_match, name) => {
    values.push(params[name] === undefined ? null : params[name]);
    return `$${values.length}`;
  });
  return { sql, values };
}

/** Run an `@name`-placeholder query on a pool or a transaction client. */
function namedQuery(clientOrPool, text, params = {}) {
  const { sql, values } = namedSql(text, params);
  return clientOrPool.query(sql, values);
}

/** Load and execute schema.sql (idempotent), plus safe forward migrations. */
let initPromise = null;
function initDatabase() {
  if (!initPromise) {
    initPromise = (async () => {
      const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
      await pool.query(schema);
      // Forward-compatible migration for databases created before is_approved existed.
      await pool.query(
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_approved INTEGER NOT NULL DEFAULT 1"
      );
    })().catch((error) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

/** Close all pooled connections (used by the seed CLI and graceful shutdown). */
function closePool() {
  return pool.end();
}

module.exports = {
  pool,
  query,
  withTransaction,
  namedSql,
  namedQuery,
  initDatabase,
  closePool,
  hasDatabaseConfig,
  DB_LABEL,
};
