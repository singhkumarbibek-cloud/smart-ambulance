/**
 * server.js — application entry point.
 *   npm start   ->  loads .env, connects to PostgreSQL (Supabase), creates the
 *                   schema, auto-seeds an empty database, starts the live
 *                   tracking simulator and listens on PORT (default 3000).
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const { ensureSeeded } = require("../seed/seed");
const { startSimulator, stopSimulator, SIM_SPEED_FACTOR } = require("./services/simulator");
const { initDatabase, closePool, hasDatabaseConfig, DB_LABEL } = require("./db/database");
const app = require("./app");

const PORT = Number(process.env.PORT) || 3000;

const CONFIG_HELP = `
Database is not configured yet.

1. Create a free project at https://supabase.com (or use any PostgreSQL server).
2. In Supabase open: Project Settings -> Database -> Connection string -> URI.
   Use the "Session pooler" string (IPv4-friendly) and replace [YOUR-PASSWORD].
3. Add this line to smart-ambulance/.env (URL-encode special characters in the password):

   DATABASE_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require

4. Restart the server with: npm start
   The schema and demo data are created automatically on first start.
   See README.md -> "Cloud database (Supabase Postgres)" for the full guide.
`.trim();

let server = null;

async function main() {
  if (!hasDatabaseConfig()) {
    console.error(CONFIG_HELP);
    process.exit(1);
  }

  await initDatabase();

  // First run convenience: if the database has no users, seed the Bengaluru dataset.
  if (await ensureSeeded()) {
    console.log("[seed] Empty database detected — seeded demo Bengaluru data.");
  }

  // Background loop that moves ambulances along routes for active dispatches.
  startSimulator();

  server = app.listen(PORT, () => {
    console.log("");
    console.log("  Smart Ambulance Dispatch & Hospital Recommendation System");
    console.log("  ---------------------------------------------------------");
    console.log(`  URL       : http://localhost:${PORT}`);
    console.log(`  Database  : ${DB_LABEL}`);
    console.log(`  Simulation: ${SIM_SPEED_FACTOR}x speed-up (live tracking ticker running)`);
    console.log("");
    console.log("  Demo logins (also shown on the login page):");
    console.log("    Admin      admin@smartamb.org      / Admin@123");
    console.log("    Dispatcher dispatcher@smartamb.org / Dispatcher@123");
    console.log("    Hospital   hospital@smartamb.org   / Hospital@123");
    console.log("");
    console.log("  Academic decision-support prototype with simulated data — NOT a replacement for 108.");
    console.log("");
  });

  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(`Port ${PORT} is already in use. Stop the other process or run with PORT=3001 npm start.`);
    } else {
      console.error("Failed to start server:", error);
    }
    process.exit(1);
  });
}

// Graceful shutdown (Ctrl+C in the terminal / platform stop signal).
async function shutdown() {
  try {
    stopSimulator();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closePool();
  } catch {
    /* ignore shutdown errors */
  } finally {
    process.exit(0);
  }
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

main().catch(async (error) => {
  console.error("Failed to start server:", error.message);
  try {
    await closePool();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
