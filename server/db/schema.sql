-- ============================================================
-- Smart Ambulance Dispatch & Hospital Recommendation System
-- PostgreSQL schema (executed automatically by server/db/database.js).
-- Works on Supabase Postgres and any standard PostgreSQL 13+ server.
-- All statements are idempotent (IF NOT EXISTS), so running this file
-- against an existing database is safe.
-- ============================================================

-- Hospitals: capacity, available beds, ICU beds and facility list (JSON array stored as TEXT).
CREATE TABLE IF NOT EXISTS hospitals (
  id              SERIAL PRIMARY KEY,
  name            TEXT    NOT NULL UNIQUE,
  area            TEXT    NOT NULL,
  phone           TEXT    NOT NULL,
  lat             DOUBLE PRECISION NOT NULL,
  lng             DOUBLE PRECISION NOT NULL,
  total_beds      INTEGER NOT NULL CHECK (total_beds >= 0),
  available_beds  INTEGER NOT NULL CHECK (available_beds >= 0 AND available_beds <= total_beds),
  icu_total       INTEGER NOT NULL CHECK (icu_total >= 0),
  icu_available   INTEGER NOT NULL CHECK (icu_available >= 0 AND icu_available <= icu_total),
  facilities      TEXT    NOT NULL DEFAULT '[]',
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL
);

-- Ambulances: BLS / ALS type, live location and status.
-- Status flow: Available <-> Offline (manual), Available -> On Duty -> Available (dispatch lifecycle).
CREATE TABLE IF NOT EXISTS ambulances (
  id             SERIAL PRIMARY KEY,
  vehicle_number TEXT    NOT NULL UNIQUE,
  type           TEXT    NOT NULL CHECK (type IN ('BLS', 'ALS')),
  driver_name    TEXT    NOT NULL,
  driver_phone   TEXT    NOT NULL,
  lat            DOUBLE PRECISION NOT NULL,
  lng            DOUBLE PRECISION NOT NULL,
  status         TEXT    NOT NULL DEFAULT 'Available' CHECK (status IN ('Available', 'On Duty', 'Offline')),
  created_at     TEXT    NOT NULL,
  updated_at     TEXT    NOT NULL
);

-- Users: admin, dispatcher, hospital staff (hospital staff are linked to one hospital).
-- is_approved = 0 marks a self-registered account waiting for Admin approval.
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT    NOT NULL,
  email         TEXT    NOT NULL UNIQUE,
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL CHECK (role IN ('admin', 'dispatcher', 'hospital')),
  hospital_id   INTEGER REFERENCES hospitals(id) ON DELETE SET NULL,
  is_approved   INTEGER NOT NULL DEFAULT 1 CHECK (is_approved IN (0, 1)),
  created_at    TEXT    NOT NULL
);

-- Emergency dispatches. Patient details + chosen ambulance/hospital + route geometry (JSON)
-- + simulation progress are all persisted so tracking survives a page refresh / server restart.
CREATE TABLE IF NOT EXISTS dispatches (
  id                    SERIAL PRIMARY KEY,
  patient_name          TEXT    NOT NULL,
  patient_phone         TEXT    NOT NULL,
  patient_area          TEXT,
  category              TEXT    NOT NULL,
  severity              TEXT    NOT NULL CHECK (severity IN ('Critical', 'Serious', 'Moderate')),
  facilities_required   TEXT    NOT NULL DEFAULT '[]',
  use_icu               INTEGER NOT NULL DEFAULT 0,
  traffic_level         TEXT    NOT NULL CHECK (traffic_level IN ('Low', 'Medium', 'High')),
  patient_lat           DOUBLE PRECISION NOT NULL,
  patient_lng           DOUBLE PRECISION NOT NULL,
  ambulance_id          INTEGER NOT NULL REFERENCES ambulances(id),
  hospital_id           INTEGER NOT NULL REFERENCES hospitals(id),
  status                TEXT    NOT NULL DEFAULT 'Dispatched'
                        CHECK (status IN ('Dispatched', 'Reached Patient', 'Going to Hospital', 'Completed', 'Cancelled')),
  ambulance_eta_min     DOUBLE PRECISION NOT NULL,
  hospital_eta_min      DOUBLE PRECISION NOT NULL,
  ambulance_distance_km DOUBLE PRECISION NOT NULL,
  hospital_distance_km  DOUBLE PRECISION NOT NULL,
  total_time_min        DOUBLE PRECISION NOT NULL,
  ambulance_score       DOUBLE PRECISION,
  hospital_score        DOUBLE PRECISION,
  engine_time_ms        DOUBLE PRECISION,
  routing_source        TEXT,
  ambulance_route       TEXT    NOT NULL DEFAULT '[]',
  hospital_route        TEXT    NOT NULL DEFAULT '[]',
  sim_speed_factor      DOUBLE PRECISION NOT NULL DEFAULT 20,
  sim_progress          DOUBLE PRECISION NOT NULL DEFAULT 0,
  current_lat           DOUBLE PRECISION,
  current_lng           DOUBLE PRECISION,
  created_by            INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at            TEXT    NOT NULL,
  dispatched_at         TEXT    NOT NULL,
  reached_at            TEXT,
  hospital_depart_at    TEXT,
  completed_at          TEXT,
  cancelled_at          TEXT,
  updated_at            TEXT    NOT NULL
);

-- Editable "manual selection time" for the 10 evaluation scenarios.
CREATE TABLE IF NOT EXISTS evaluation_manual_times (
  scenario_id     TEXT PRIMARY KEY,
  manual_time_sec DOUBLE PRECISION NOT NULL CHECK (manual_time_sec > 0)
);

CREATE INDEX IF NOT EXISTS idx_dispatches_status    ON dispatches(status);
CREATE INDEX IF NOT EXISTS idx_dispatches_created   ON dispatches(created_at);
CREATE INDEX IF NOT EXISTS idx_dispatches_category  ON dispatches(category);
CREATE INDEX IF NOT EXISTS idx_dispatches_hospital  ON dispatches(hospital_id);
CREATE INDEX IF NOT EXISTS idx_dispatches_ambulance ON dispatches(ambulance_id);
CREATE INDEX IF NOT EXISTS idx_users_hospital       ON users(hospital_id);
