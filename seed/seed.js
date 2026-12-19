/**
 * seed/seed.js — fills the PostgreSQL database with realistic (simulated) Bengaluru data.
 *
 * Run manually with:   npm run seed
 * Also called automatically by server.js when the database is empty,
 * so `npm start` works on a fresh Supabase/PostgreSQL database without a separate seed step.
 */
const bcrypt = require("bcryptjs");
const { withTransaction, namedQuery, query, initDatabase, closePool } = require("../server/db/database");
const {
  SEED_USERS,
  SEED_AMBULANCES,
  SEED_HOSPITALS,
  SEED_HISTORY,
} = require("./data");

const BCRYPT_ROUNDS = 10;

/** ISO timestamp `minutes` after a base time. */
function plusMinutes(baseMs, minutes) {
  return new Date(baseMs + minutes * 60 * 1000).toISOString();
}

/**
 * Wipes all tables and inserts the seed dataset inside one transaction.
 * Uses TRUNCATE ... RESTART IDENTITY so the seeded ids stay 1..N and match
 * the historical dispatches / evaluation scenarios.
 * @param {{silent?: boolean}} [options]
 */
async function seedDatabase({ silent = false } = {}) {
  const now = Date.now();
  const createdIso = new Date(now).toISOString();

  const summary = await withTransaction(async (client) => {
    // 1. Wipe existing data and reset the SERIAL sequences to 1.
    await client.query(
      "TRUNCATE TABLE evaluation_manual_times, dispatches, users, ambulances, hospitals RESTART IDENTITY CASCADE"
    );

    // 2. Hospitals
    for (const h of SEED_HOSPITALS) {
      await namedQuery(
        client,
        `INSERT INTO hospitals
           (name, area, phone, lat, lng, total_beds, available_beds, icu_total, icu_available, facilities, created_at, updated_at)
         VALUES
           (@name, @area, @phone, @lat, @lng, @total_beds, @available_beds, @icu_total, @icu_available, @facilities, @created_at, @updated_at)`,
        {
          ...h,
          facilities: JSON.stringify(h.facilities),
          created_at: createdIso,
          updated_at: createdIso,
        }
      );
    }

    // 3. Ambulances
    for (const a of SEED_AMBULANCES) {
      await namedQuery(
        client,
        `INSERT INTO ambulances
           (vehicle_number, type, driver_name, driver_phone, lat, lng, status, created_at, updated_at)
         VALUES
           (@vehicle_number, @type, @driver_name, @driver_phone, @lat, @lng, @status, @created_at, @updated_at)`,
        { ...a, created_at: createdIso, updated_at: createdIso }
      );
    }

    // 4. Users (passwords hashed with bcrypt — plain passwords are never stored)
    const userIdByRole = {};
    for (const u of SEED_USERS) {
      const inserted = await namedQuery(
        client,
        `INSERT INTO users (name, email, password_hash, role, hospital_id, is_approved, created_at)
         VALUES (@name, @email, @password_hash, @role, @hospital_id, 1, @created_at)
         RETURNING id`,
        {
          name: u.name,
          email: u.email.toLowerCase(),
          password_hash: bcrypt.hashSync(u.password, BCRYPT_ROUNDS),
          role: u.role,
          hospital_id: u.hospitalIndex === null || u.hospitalIndex === undefined ? null : u.hospitalIndex + 1,
          created_at: createdIso,
        }
      );
      userIdByRole[u.role] = inserted.rows[0].id;
    }

    // 5. Historical dispatches (for History + Analytics pages on first run).
    for (const h of SEED_HISTORY) {
      const createdMs = now - h.hoursAgo * 60 * 60 * 1000;
      const createdAt = new Date(createdMs).toISOString();
      const amb = SEED_AMBULANCES[h.amb];
      const hosp = SEED_HOSPITALS[h.hosp];
      const completed = h.status === "Completed";

      const reachedAt = completed ? plusMinutes(createdMs, h.ambEta) : null;
      const departAt = completed ? plusMinutes(createdMs, h.ambEta + 3) : null;
      const completedAt = completed ? plusMinutes(createdMs, h.ambEta + 3 + h.hospEta) : null;
      const cancelledAt = h.status === "Cancelled" ? plusMinutes(createdMs, 5) : null;

      await namedQuery(
        client,
        `INSERT INTO dispatches (
           patient_name, patient_phone, patient_area, category, severity, facilities_required, use_icu,
           traffic_level, patient_lat, patient_lng, ambulance_id, hospital_id, status,
           ambulance_eta_min, hospital_eta_min, ambulance_distance_km, hospital_distance_km,
           total_time_min, ambulance_score, hospital_score, engine_time_ms, routing_source,
           ambulance_route, hospital_route, sim_speed_factor, sim_progress, current_lat, current_lng,
           created_by, created_at, dispatched_at, reached_at, hospital_depart_at, completed_at, cancelled_at, updated_at
         ) VALUES (
           @patient_name, @patient_phone, @patient_area, @category, @severity, @facilities_required, @use_icu,
           @traffic_level, @patient_lat, @patient_lng, @ambulance_id, @hospital_id, @status,
           @ambulance_eta_min, @hospital_eta_min, @ambulance_distance_km, @hospital_distance_km,
           @total_time_min, @ambulance_score, @hospital_score, @engine_time_ms, @routing_source,
           @ambulance_route, @hospital_route, @sim_speed_factor, @sim_progress, @current_lat, @current_lng,
           @created_by, @created_at, @dispatched_at, @reached_at, @hospital_depart_at, @completed_at, @cancelled_at, @updated_at
         )`,
        {
          patient_name: h.patientName,
          patient_phone: h.patientPhone,
          patient_area: h.area,
          category: h.category,
          severity: h.severity,
          facilities_required: JSON.stringify(h.facilities),
          use_icu: h.facilities.includes("ICU") ? 1 : 0,
          traffic_level: h.traffic,
          patient_lat: h.lat,
          patient_lng: h.lng,
          ambulance_id: h.amb + 1,
          hospital_id: h.hosp + 1,
          status: h.status,
          ambulance_eta_min: h.ambEta,
          hospital_eta_min: h.hospEta,
          ambulance_distance_km: h.ambKm,
          hospital_distance_km: h.hospKm,
          total_time_min: Math.round((h.ambEta + h.hospEta) * 100) / 100,
          ambulance_score: h.ambEta,
          hospital_score: h.hospEta,
          engine_time_ms: h.engineMs,
          routing_source: "fallback",
          ambulance_route: JSON.stringify([
            { lat: amb.lat, lng: amb.lng },
            { lat: h.lat, lng: h.lng },
          ]),
          hospital_route: JSON.stringify([
            { lat: h.lat, lng: h.lng },
            { lat: hosp.lat, lng: hosp.lng },
          ]),
          sim_speed_factor: 20,
          sim_progress: completed ? 1 : 0,
          current_lat: completed ? hosp.lat : amb.lat,
          current_lng: completed ? hosp.lng : amb.lng,
          created_by: userIdByRole.dispatcher,
          created_at: createdAt,
          dispatched_at: createdAt,
          reached_at: reachedAt,
          hospital_depart_at: departAt,
          completed_at: completedAt,
          cancelled_at: cancelledAt,
          updated_at: completedAt || cancelledAt || createdAt,
        }
      );
    }

    return {
      hospitals: SEED_HOSPITALS.length,
      ambulances: SEED_AMBULANCES.length,
      users: SEED_USERS.length,
      dispatches: SEED_HISTORY.length,
    };
  });

  if (!silent) {
    console.log("Seed complete:");
    console.table(summary);
    console.log("Demo logins:");
    for (const u of SEED_USERS) console.log(`  ${u.role.padEnd(10)} ${u.email} / ${u.password}`);
  }
  return summary;
}

/** Seed only when the users table is empty (called on server start). */
async function ensureSeeded() {
  const { count } = (await query("SELECT COUNT(*) AS count FROM users")).rows[0];
  if (count > 0) return false;
  await seedDatabase({ silent: true });
  return true;
}

if (require.main === module) {
  (async () => {
    await initDatabase();
    await seedDatabase();
    await closePool();
  })().catch(async (error) => {
    console.error("Seed failed:", error.message);
    try {
      await closePool();
    } catch {
      /* ignore */
    }
    process.exit(1);
  });
}

module.exports = { seedDatabase, ensureSeeded, BCRYPT_ROUNDS };
