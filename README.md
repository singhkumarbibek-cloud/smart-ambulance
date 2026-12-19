# Smart Ambulance Dispatch & Hospital Recommendation System

An academic **decision-support prototype** that helps a 108-style emergency dispatcher answer two questions in seconds:

1. **Which available ambulance should be sent?** (nearest suitable unit, BLS vs ALS)
2. **Which hospital should the patient be taken to?** (right facilities, free beds, free ICU bed)

The app combines a rule-based recommendation engine (ambulance ETA + hospital ETA), an interactive Leaflet map, live ambulance tracking (simulated at ≈20× speed), role-based dashboards, dispatch history, analytics with Chart.js, and a built-in **Testing & Evaluation** page that runs 10 pre-loaded scenarios and compares prototype decision time with manual selection time.

**Live demo:** https://smart-ambulance-dispatch-86eq.onrender.com  
*(Deployed on Render's free tier — the first request after inactivity may take ~50 seconds while the instance wakes up.)*

> **SDG 3 — Good Health and Well-being.** Faster, facility-aware dispatch decisions can reduce time-to-treatment in emergencies. This project is a **college societal-project prototype using simulated data**. It is **decision-support only** and is **not a replacement for India's emergency number 108** or for clinical judgement.

### Academic details

| | |
|---|---|
| Institution | BMS Institute of Technology & Management (BMSIT&M) |
| Programme | III Semester — Societal Project |
| Team | **Bibek Kumar Singh** (1BY25CS072) · **Alok Kumar Yadav** (1BY25CS036) · **Ronak M** (1TD25CS246) |
| Guide | **Dr. Y S Kalai Vanigir** |
| Theme | SDG 3 — Good Health and Well-being |

All names, phone numbers, vehicle numbers, hospitals, coordinates, users and dispatches in the database are **simulated for academic demonstration**.

---

## Table of contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Cloud database (Supabase Postgres)](#cloud-database-supabase-postgres)
- [Deploy (Render / Railway)](#deploy-render--railway)
- [Demo accounts](#demo-accounts)
- [Environment variables](#environment-variables)
- [Project structure](#project-structure)
- [How it works](#how-it-works)
- [API reference](#api-reference)
- [Database schema](#database-schema)
- [Testing](#testing)
- [Screenshots (how to capture them for the report)](#screenshots-how-to-capture-them-for-the-report)
- [Viva questions & answers](#viva-questions--answers)
- [Limitations & future scope](#limitations--future-scope)
- [Disclaimer](#disclaimer)

---

## Features

### Roles (JWT authentication, bcrypt-hashed passwords)

| Role | What they can do |
|---|---|
| **Dispatcher** | Create emergencies, get recommendations, confirm dispatch, watch live tracking, cancel an active dispatch, view history / export CSV, read fleet & hospitals and view analytics. (Testing & Evaluation is **admin-only**.) |
| **Hospital staff** | Edit **only their own hospital's** available beds, ICU beds and facilities. Can view the fleet, the hospital network and their own hospital dashboard. |
| **Admin** | Everything a dispatcher can do, **plus** full CRUD for ambulances, hospitals and users, **approving pending account requests**, and the **admin-only Testing & Evaluation page**. |

### Self-registration with Admin approval

- The login page has two tabs: **Sign in** and **Create account**.
- A visitor can request a **Dispatcher** or **Hospital Staff** account (hospital staff must pick their hospital). Admin accounts cannot be self-requested — only an existing admin can create admins from **User Management**.
- `POST /api/auth/register` creates the user with `is_approved = 0` and a bcrypt-hashed password. Until an admin approves it, `POST /api/auth/login` returns `403` with `code: "PENDING_APPROVAL"` and no JWT is issued.
- **Admin** signs in → **Users** → sees a pending-request banner and **Pending approval** badge → clicks **Approve** → confirms the dialog. The account becomes active immediately and the user can sign in. Admin can also **Reject & delete** a pending request.
- Accounts created directly by an Admin in **User Management** are active immediately (`is_approved = 1`).

### Dispatch Console (dispatcher & admin)

- **Emergency form**: patient name, 10-digit mobile number, category (Accident/Trauma, Heart Attack, Stroke, Burns, Maternity, Child Emergency, Other), severity (Critical / Serious / Moderate), traffic level (Low / Medium / High).
- **Location**: pick a Bengaluru area from the dropdown, **click on the map**, or use **"Use my location"** (browser geolocation). Coordinates are echoed and the nearest area is detected.
- **Required facilities** (ICU, Trauma, Cardiology, Neurology, Burns, Maternity, Pediatrics): auto-selected from category + severity (Critical adds ICU), fully editable. A **"Try sample"** button fills a demo emergency.
- **Recommendation engine**:
  - Ambulances: only `Available` units; `score = ETA + mismatch penalty`; **top 3** cards with distance, ETA, type and a "why recommended" sentence.
  - Hospitals: hard filters (ALL required facilities, `available_beds > 0`, ICU bed if ICU is required); `score = patient→hospital ETA + low-bed penalty`; **top 3** full matches with facility tags, beds, ICU and reasons.
  - **No full match?** A clear warning is shown and the **best partial matches** are listed with exactly what is missing (`Pediatrics`, `ICU bed`, `No beds available`, …). A dispatcher can still dispatch to a partial match only after explicitly ticking an acknowledgement checkbox in the confirmation modal (bed and ICU availability can never be overridden).
  - Map shows patient, top-3 ambulances, top-3 hospitals and the two routes for the current selection.
  - Shows **Total time to treatment = ambulance ETA + hospital ETA** and **engine time in ms**, plus routing source (OSRM or fallback).
- **Confirm Dispatch**: confirmation modal → persists the dispatch, sets the ambulance `On Duty`, reserves one general bed (+ one ICU bed if needed) → opens live tracking.

### Live Tracking

- Map with routes (ambulance → patient → hospital) and a moving ambulance marker, updated by polling every ~700 ms.
- Status flow: `Dispatched → Reached Patient → Going to Hospital → Completed` (server-authoritative simulation at ≈20× real-time speed; progress survives page refresh / server restart because it is derived from the stored dispatch timestamp).
- On completion the ambulance becomes **Available at the hospital's exact coordinates**. Active dispatches can be **cancelled**, which restores the reserved bed(s) and makes the ambulance Available again.

### Dispatch History

- Search (patient, phone, area, category, vehicle, hospital, dispatch code), filter by status, category and date range, with live result count.
- Row click opens tracking / detail. **CSV export** respects the active filters.

### Ambulance Fleet

- Stats strip (total / available / on duty / offline), table with vehicle, type, driver, base area, coordinates and status.
- Admin: add, edit, delete (blocked when the vehicle has dispatch history) and toggle `Available ↔ Offline`. `On Duty` is managed only by the dispatch lifecycle.

### Hospitals

- Hospital cards with occupancy meters for general and ICU beds, facility tags and stats strip.
- Admin: add / edit / delete (delete blocked when used in history or linked to staff).
- Hospital staff: inline dashboard and modal to update **only their own hospital's** available beds, ICU beds and facilities (bounded by totals).
- Everyone can browse the network read-only.

### Users (admin only)

- Lists all users with role, linked hospital, status (**Active** / **Pending approval**) and created date; pending accounts are listed first with a highlighted approval banner.
- **Approve** pending self-registered accounts (with confirmation), search by name/email/role/status, add, edit (optional password reset) and delete/reject. Password hashes are never returned by the API. Admins cannot delete their own account.

### Analytics

- KPI cards (dispatches, completed, active, cancelled; average ambulance / hospital / total time; average engine time).
- Chart.js charts: dispatches by category, status doughnut, severity, hospital workload; tables for hospital utilisation/occupancy and ambulance workload.
- Charts re-render automatically when dark mode is toggled.

### Testing & Evaluation (admin only)

- Available **only to Admin** — it is not shown in the Dispatcher sidebar, and the dispatcher role gets `403` from the evaluation API. Dispatchers do not use this page operationally; it is kept for academic verification/viva.
- **10 pre-loaded emergency scenarios** (S01–S10) with expected best ambulance + expected best hospital.
- Editable **manual selection time** (seconds) per scenario, persisted in PostgreSQL.
- **Run all tests** executes the engine on a **clean copy of the seed dataset** with the offline fallback router (deterministic), performs **9 rule checks per scenario**, and shows Expected vs Actual, Pass/Fail, engine time (ms), prototype time (s) and time saved (%).
- Summary: passed/10, accuracy %, average manual time, average prototype time, time saved %, average engine time; chart comparing manual vs prototype time; **CSV export**.

### UI / UX

- Red & navy emergency theme, light + **dark mode** (persisted in `localStorage`), responsive layout, loading/empty/error states, toast notifications, inline validation, confirmation dialogs, Leaflet maps with custom pins (OpenStreetMap tiles), local vendor copies of Leaflet and Chart.js (no build step, no CDN needed at runtime).
- Footer / sidebar disclaimer on every page.

---

## Tech stack

| Layer | Technology |
|---|---|
| Backend | Node.js (≥ 20), Express 5, `pg` (node-postgres), jsonwebtoken, bcryptjs, express-rate-limit, dotenv |
| Frontend | Vanilla HTML + CSS + ES modules (hash SPA), Leaflet 1.9.4 (OpenStreetMap tiles), Chart.js 4.4.7 (vendored locally) |
| Routing | OSRM public demo server (`router.project-osrm.org`) with timeout + in-memory cache; automatic fallback to offline `Haversine × 1.3` with traffic speeds (Low 45 / Medium 32 / High 20 km/h) |
| Database | **PostgreSQL** (Supabase-compatible; also works with Railway/Render/Neon/local Postgres) — schema + indexes in `server/db/schema.sql` |
| Tests | Jest (`tests/engine.test.js`) |

---

## Quick start

**Prerequisites:** Node.js **20 or newer** (tested on Node 22), npm, and a PostgreSQL database (free **Supabase** project recommended — see the next section).

```bash
cd smart-ambulance
npm install
# create .env (copy .env.example) and paste your PostgreSQL DATABASE_URL
npm start        # creates the schema + auto-seeds an empty database, then http://localhost:3000
```

Open **http://localhost:3000** in Chrome / Edge / Firefox and sign in with one of the demo accounts shown on the login page — or use the **Create account** tab to submit a new Dispatcher / Hospital Staff request (an Admin must approve it in **Users** before first sign in).

Other commands:

```bash
npm test         # 20 Jest unit tests for the engine
npm run seed     # reset the PostgreSQL database to the clean seed dataset (wipes existing data)
```

> **No schema step needed:** on every start the server runs `server/db/schema.sql` (`CREATE TABLE IF NOT EXISTS`) against `DATABASE_URL`. If the `users` table is empty, the demo Bengaluru dataset is inserted automatically. `npm run seed` is only needed to reset data (or to seed explicitly).

> **Windows PowerShell note:** if `npm` is blocked by the execution policy (`npm.ps1 cannot be loaded`), run `npm.cmd install`, `npm.cmd run seed`, `npm.cmd start`, `npm.cmd test`.

> **First run / offline:** OSRM needs internet access. Without internet the server automatically falls back to the offline Haversine router, so all features keep working (the UI and dispatch records show which router was used).

---

## Cloud database (Supabase Postgres)

All data — users (including pending signup requests), ambulances, hospitals, dispatches, live-tracking progress and evaluation manual times — is stored in **PostgreSQL**. Using Supabase means any device, anywhere, sees the same data, and data survives server restarts/redeploys.

### 1. Create the Supabase project (once)

1. Sign in at **https://supabase.com** → **New project** → choose a name, database password and region (e.g. Mumbai / Singapore).
2. Wait until the project is ready.
3. Open **Project Settings → Database → Connection string → URI**.
4. Choose the **Session pooler** connection string (IPv4-friendly, recommended for Render/Railway/local PCs):
   ```
   postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require
   ```
   Replace `<password>` with your database password. If the password contains special characters, URL-encode them (e.g. `@` → `%40`, `#` → `%23`).
   > The direct connection (`db.<project-ref>.supabase.co:5432`) also works on networks with IPv6. Avoid the transaction pooler (port `6543`) for the app's long-lived pooled connections.

### 2. Configure the backend

Create `smart-ambulance/.env` (already git-ignored):

```env
DATABASE_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require
JWT_SECRET=some-long-random-string
PGSSL=require
APP_TIMEZONE=Asia/Kolkata
PORT=3000
```

The app loads `.env` automatically with `dotenv`. SSL is enabled automatically for remote hosts (no `PGSSL` needed, but harmless).

### 3. Start

```bash
npm start
```

On first start the server runs `server/db/schema.sql` against Supabase (creates `hospitals`, `ambulances`, `users`, `dispatches`, `evaluation_manual_times` + indexes) and seeds the demo data because the users table is empty. You can also run the SQL in `server/db/schema.sql` manually in the Supabase **SQL Editor** if you prefer.

- **Reset demo data:** `npm run seed` (TRUNCATE + reinsert, resets ids to 1). Do **not** run it on data you want to keep.
- **Tables:** `hospitals`, `ambulances`, `users`, `dispatches`, `evaluation_manual_times` (see [Database schema](#database-schema)).
- **Security:** the browser never talks to Supabase directly and no Supabase anon/service API key is used. Only the Node backend connects using the Postgres connection string in `.env`; keep `.env` out of Git (it is ignored). All SQL uses parameter binding.
- **Free-tier note:** Supabase free projects pause after about a week of inactivity — open the Supabase dashboard and click **Restore** if that happens.

---

## Deploy (Render / Railway)

The app is a standard long-running Node server (the live-tracking simulator ticker runs inside it), so host it on a Node web service — **not** Vercel/Netlify serverless or GitHub Pages. The database stays on Supabase, so no persistent disk is needed.

### Render (blueprint included)

1. Push the repo to GitHub (`.env` and `node_modules/` are ignored).
2. Render dashboard → **New → Blueprint** → select the repo — `render.yaml` creates the web service (`npm install`, `npm start`, health check `/api/health`, Node 22, free plan).
3. When prompted, set **`DATABASE_URL`** to your Supabase connection string. `JWT_SECRET` is generated automatically.
4. Deploy and open the `https://<service>.onrender.com` URL. First boot creates the schema and seeds the demo data in Supabase.

### Railway (`railway.json` included)

1. Railway → **New Project → Deploy from GitHub repo** → select this repo (Nixpacks builds automatically, start command `npm start`).
2. Add variables: `DATABASE_URL` (Supabase URI), `JWT_SECRET`, `PGSSL=require`, `APP_TIMEZONE=Asia/Kolkata` (others optional — see [Environment variables](#environment-variables)).
3. Deploy, then open **Settings → Networking → Generate Domain**.

### Notes for any host

- **Start command:** `npm start` · **Health check:** `GET /api/health` · **Node:** ≥ 20.
- Set `DATABASE_URL` (and a strong `JWT_SECRET`) in the host's environment variables — never commit `.env`.
- Because data lives in Supabase, redeploys/restarts keep all accounts, dispatches and edits. The simulator resumes active dispatches from their stored `dispatched_at` timestamps after a restart.
- Free web-service instances may sleep after inactivity; the first request then takes a few seconds to wake the server.

---

## Demo accounts

| Role | Email | Password |
|---|---|---|
| Admin | `admin@smartamb.org` | `Admin@123` |
| Dispatcher | `dispatcher@smartamb.org` | `Dispatcher@123` |
| Hospital staff (Manipal Hospital, Hebbal) | `hospital@smartamb.org` | `Hospital@123` |

Seed dataset (simulated, Bengaluru): **8 hospitals**, **8 ambulances** (4 ALS, 4 BLS; 1 Offline), **3 users**, **14 historical dispatches** (13 Completed + 1 Cancelled), and 10 evaluation scenarios. `npm run seed` wipes and reloads everything (including pending signup requests).

New users can also self-register from the login page → **Create account**; these accounts stay **pending** until an Admin approves them from **Users**.

---

## Environment variables

`DATABASE_URL` is **required**; everything else is optional and has working defaults. The server loads `smart-ambulance/.env` automatically (via `dotenv`), or read variables from the host dashboard / shell.

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | — (**required**) | PostgreSQL connection string, e.g. Supabase Session pooler URI with `?sslmode=require` (individual `PGHOST`/`PGPORT`/`PGUSER`/`PGPASSWORD`/`PGDATABASE` also work) |
| `PGSSL` | auto | `require` or `disable` for the Postgres connection. Remote hosts (Supabase/Railway/Render/Neon) use SSL automatically; `localhost`/`127.0.0.1` stays unencrypted unless set |
| `APP_TIMEZONE` | `Asia/Kolkata` | IANA timezone used when filtering dispatch history by date (`YYYY-MM-DD`) |
| `PORT` | `3000` | HTTP port (hosts like Render/Railway set this automatically) |
| `JWT_SECRET` | demo secret | Signing key for login tokens — **set a strong random value in any deployment** |
| `JWT_EXPIRES_IN` | `8h` | Token lifetime |
| `SIM_SPEED_FACTOR` | `20` | Simulation speed-up for live tracking (20× real time) |
| `OSRM_BASE_URL` | `https://router.project-osrm.org` | OSRM routing endpoint |
| `OSRM_TIMEOUT_MS` | `2000` | OSRM timeout before falling back to offline routing |
| `FORM_ENTRY_TIME_SEC` | `20` | Constant form-entry time (seconds) added to engine time on the Evaluation page |
| `PG_POOL_MAX` | `10` | Maximum Postgres connections in the pool |
| `PG_CONNECT_TIMEOUT_MS` | `10000` | Connection timeout for Postgres |

A template is provided in `.env.example` — copy it to `.env` and fill in `DATABASE_URL`.

---

## Project structure

```
smart-ambulance/
├── package.json
├── README.md
├── .env.example
├── .gitignore
├── render.yaml                   # Render blueprint (Node web service)
├── railway.json                  # Railway deploy config
├── server/
│   ├── server.js                 # entry point: connects DB, seeds if empty, starts HTTP server + simulator
│   ├── app.js                    # Express app: security headers, static files, routes, 404s
│   ├── db/
│   │   ├── schema.sql            # PostgreSQL tables + indexes (idempotent)
│   │   └── database.js           # pg Pool, query / transaction helpers, schema init, .env loading
│   ├── middleware/
│   │   └── auth.js               # JWT sign/verify, authenticate + requireRole guards
│   ├── routes/
│   │   ├── auth.js               # login (rate-limited), register (pending), public hospital list, /me
│   │   ├── meta.js               # dropdown options, areas, thresholds, config for UI
│   │   ├── ambulances.js         # fleet CRUD + status toggle
│   │   ├── hospitals.js          # hospital CRUD + staff self-update
│   │   ├── users.js              # admin-only user CRUD + approve pending signups
│   │   ├── emergencies.js        # recommend, dispatch, history, CSV, detail, cancel
│   │   ├── analytics.js          # aggregated statistics
│   │   └── evaluation.js         # scenarios, manual times, run (admin only)
│   ├── services/
│   │   ├── engine/
│   │   │   ├── geo.js            # Haversine, fallback router, OSRM router + cache
│   │   │   ├── ambulanceEngine.js# Available filter, ALS rule + mismatch penalty, top-3
│   │   │   ├── hospitalEngine.js # hard filters, low-bed penalty, partial matches
│   │   │   └── index.js          # orchestrator: runs both engines, total time, engine ms
│   │   ├── simulator.js          # server-side live tracking simulation (PostgreSQL-backed)
│   │   └── evaluation.js         # 10-scenario evaluation on a clean seed copy
│   └── utils/
│       ├── helpers.js            # formatting, dispatch DTO, CSV helpers
│       └── validate.js           # request validation (returns 400 + field errors)
├── seed/
│   ├── data.js                   # Bengaluru areas, hospitals, ambulances, users, history, scenarios
│   └── seed.js                   # TRUNCATE + reloads PostgreSQL with the seed dataset
├── tests/
│   └── engine.test.js            # 20 Jest tests (geo, ambulance engine, hospital engine, orchestrator)
├── public/
│   ├── index.html                # single-page app shell (loads Leaflet, Chart.js, app.js)
│   ├── css/styles.css            # red & navy theme, dark mode, responsive layout
│   ├── vendor/                   # leaflet.js, leaflet.css, chart.umd.js, images (local copies)
│   └── js/
│       ├── api.js                # fetch wrapper, JWT handling, token storage, downloads
│       ├── ui.js                 # icons, toasts, modals, badges, theme, formatters
│       ├── maps.js               # Leaflet MapView wrapper + custom pin icons
│       ├── app.js                # hash router + sidebar/topbar shell + role guards
│       └── pages/
│           ├── login.js          # Sign in / Create account tabs + demo accounts
│           ├── dashboard.js      # dispatch console (form, map picker, recommendations, confirm)
│           ├── tracking.js       # live tracking, stepper, cancel
│           ├── history.js        # search/filter history + CSV export
│           ├── ambulances.js     # fleet page + admin CRUD
│           ├── hospitals.js      # hospital cards, admin CRUD, staff dashboard/editor
│           ├── users.js          # user management + pending approvals (admin)
│           ├── analytics.js      # KPI cards + Chart.js charts + tables
│           └── evaluation.js     # 10 scenarios, manual times, run, summary, CSV (admin only)
└── .env                          # local secrets (DATABASE_URL, JWT_SECRET) — git-ignored, not in repo
```

---

## How it works

### 1. Dispatch lifecycle

```
Emergency form → POST /api/emergencies/recommend   (no state change)
               → dispatcher reviews top-3 ambulances + top-3 hospitals
               → POST /api/dispatches              (transaction: insert dispatch, ambulance On Duty, decrement beds / ICU)
               → #/track/:id                       (simulator progresses the dispatch)
               → Completed: ambulance Available at hospital coordinates
                 (or Cancelled: bed(s) restored and ambulance Available at its previous position)
```

Every dispatch stores its ambulance + hospital ETAs, distances, scores, engine time, routing source and both route geometries (JSON), so tracking, history and analytics work from one record.

### 2. Scoring logic in 6 lines

1. **Ambulance eligibility:** only ambulances with `status = 'Available'` are considered.
2. **Ambulance score:** `ETA(ambulance → patient) + 20 min` if a BLS unit is scored for an ALS-required case (severity `Critical`, or category `Heart Attack` / `Stroke`); otherwise just the ETA — lower is better, **top 3** shown.
3. **Hospital hard filters:** a hospital is a *full match* only if it offers **all** required facilities, has `available_beds > 0`, and has `icu_available > 0` when ICU is required.
4. **Hospital score:** `ETA(patient → hospital) + low-bed penalty` (`+6 min` when ≤ 5 free beds, `+3 min` when ≤ 10 free beds, else `0`) — lower is better, **top 3** shown.
5. **Total time to treatment:** `best ambulance ETA + best hospital ETA` (minutes).
6. **No full match:** if no hospital passes step 3, the engine returns a warning plus the **best partial matches**, ranked by fewest missing items then score, listing each missing facility / `ICU bed` / `No beds available`.

### 3. Routing & ETA

- **Primary:** OSRM route API → real road distance, duration and geometry. Traffic levels scale the free-flow OSRM duration (`Low × 0.85`, `Medium × 1.0`, `High × 1.35`). Responses are cached in memory for 5 minutes and the request times out after 2 s.
- **Fallback (automatic):** `road distance = Haversine distance × 1.3`; `ETA = distance / speed × 60` with speeds `Low 45 km/h`, `Medium 32 km/h`, `High 20 km/h`. A straight two-point line is used as geometry.
- Each route result carries `source: "osrm" | "fallback"`; the UI shows if the recommendation used OSRM, fallback or a mix.

### 4. Live tracking simulation

- The simulator ticks every 500 ms on the server and derives each dispatch's state from its `dispatched_at` timestamp:
  - Phase 1 `Dispatched`: ambulance → patient, real duration `max(ambulanceETA × 60 / 20, 8 s)`
  - Phase 2 `Reached Patient`: 3 s boarding pause
  - Phase 3 `Going to Hospital`: patient → hospital, real duration `max(hospitalETA × 60 / 20, 8 s)`
  - Phase 4 `Completed`: progress `1`, ambulance `Available` at the hospital's exact coordinates.
- Because progress is time-based and stored in PostgreSQL, refreshing the page, restarting the server, or switching to another device resumes tracking correctly.

### 5. Testing & Evaluation methodology

- The 10 scenarios are defined in `seed/data.js` (`SCENARIOS`) with expected ambulance/hospital answers (S10 expects **no full match** with `Pediatrics` missing).
- Each scenario runs on a **fresh deep copy of the seed ambulances + hospitals** using the deterministic offline fallback router, so live database changes never affect the results.
- **9 rule checks per scenario:** only Available ambulances · ALS requirement met · top ambulance is the lowest score · all required facilities present · beds > 0 · ICU > 0 when needed · top hospital lowest score (or best partial match) · expected vs actual ambulance + hospital · top-3 limit respected. A scenario passes when all 9 checks pass.
- **Decision-time comparison**
  - `prototype time (s) = form entry time (20 s) + engine time (ms) ÷ 1000`
  - `time saved (%) = (manual time − prototype time) ÷ manual time × 100`
- With default manual times: **10/10 pass, accuracy 100 %, avg manual ≈ 107.5–108 s vs prototype ≈ 20 s, ≈ 81 % time saved**, avg engine time < 1 ms with the fallback router.

---

## API reference

All endpoints are under `/api`. Authenticated requests send `Authorization: Bearer <token>`. Errors are JSON `{ "error": "..." }`; validation errors return `400` with a `fields` object. Role guards return `403`; missing/expired tokens return `401`.

| Method | Endpoint | Access | Description |
|---|---|---|---|
| GET | `/api/health` | public | Service health check |
| GET | `/api/meta` | public | Categories, severities, traffic levels, facilities, areas with coordinates, category→facility auto-selection map, ALS-required categories, thresholds, simulation config |
| GET | `/api/auth/hospitals` | public | Minimal hospital list `{ id, name, area }` used by the Create account form |
| POST | `/api/auth/register` | public (rate-limited, 10 per 15 min per IP) | Body `{ name, email, password, role: "dispatcher" \| "hospital", hospital_id? }` → creates a **pending** account (`is_approved = 0`, password bcrypt-hashed) for Admin approval; `409` if email exists, `400` for validation |
| POST | `/api/auth/login` | public (rate-limited) | Body `{ email, password }` → `{ token, user }`. Only failed attempts count toward the limit (10 per 15 min per IP → `429`). Pending (unapproved) accounts get `403` with `code: "PENDING_APPROVAL"` and no token |
| GET | `/api/auth/me` | any signed-in | Current user profile (includes `is_approved`) |
| GET | `/api/ambulances` | any signed-in | List fleet. Query: `status` (optional) |
| POST | `/api/ambulances` | admin | Create ambulance (vehicle number normalised to uppercase) |
| PUT | `/api/ambulances/:id` | admin | Update ambulance |
| PATCH | `/api/ambulances/:id/status` | admin | Toggle `Available ↔ Offline` (manual `On Duty` rejected with 400) |
| DELETE | `/api/ambulances/:id` | admin | Delete (409 if used in dispatches) |
| GET | `/api/hospitals` | any signed-in | List hospitals |
| GET | `/api/hospitals/:id` | any signed-in | One hospital |
| POST | `/api/hospitals` | admin | Create hospital |
| PUT | `/api/hospitals/:id` | admin; hospital staff (own hospital: `available_beds`, `icu_available`, `facilities` only) | Update hospital; staff editing another hospital → 403 |
| DELETE | `/api/hospitals/:id` | admin | Delete (409 if used in dispatches or linked to staff) |
| GET | `/api/users` | admin | List users with `is_approved` (never includes `password_hash`) |
| POST | `/api/users` | admin | Create an active user (`is_approved = 1`) |
| PATCH | `/api/users/:id/approve` | admin | Approve a pending self-registered account (`is_approved = 1`); returns the updated user |
| PUT | `/api/users/:id` | admin | Update user; empty password keeps existing password |
| DELETE | `/api/users/:id` | admin | Delete / reject user (cannot delete self → 400) |
| POST | `/api/emergencies/recommend` | dispatcher, admin | Body: `patientName, patientPhone, area?, category, severity, lat, lng, facilities[], traffic` → `{ emergency, recommendation }` with ranked ambulances/hospitals, warnings, total time and engine time |
| POST | `/api/dispatches` | dispatcher, admin | Confirm dispatch with the emergency fields + `ambulanceId, hospitalId`, optional `overridePartial: true`. Returns `201`; `409` for busy ambulance, missing beds, or missing facilities without override |
| GET | `/api/dispatches` | any signed-in | History list. Query: `search, status, category, from, to` (dates `YYYY-MM-DD`), newest first, max 500 |
| GET | `/api/dispatches/export.csv` | any signed-in | CSV export of the filtered history (same query params) |
| GET | `/api/dispatches/:id` | any signed-in | Dispatch detail including routes and current simulated position |
| POST | `/api/dispatches/:id/cancel` | dispatcher, admin | Cancel an active dispatch; restores beds and frees ambulance (409 if already completed/cancelled) |
| GET | `/api/analytics` | dispatcher, admin | Totals, averages, byCategory, byStatus, bySeverity, per-hospital and per-ambulance workload |
| GET | `/api/evaluation/scenarios` | admin | 10 scenarios with saved manual times and `formEntryTimeSec` (dispatcher gets 403) |
| PUT | `/api/evaluation/manual-times` | admin | Body `{ manualTimes: { S01: 95, ... } }` (1–3600 s each) |
| POST | `/api/evaluation/run` | admin | Optional body `{ manualTimes }`; runs all scenarios on a clean seed copy and returns detailed results + summary |

Unknown `/api/*` paths return a JSON `404`.

---

## Database schema

Defined in `server/db/schema.sql` (PostgreSQL) and created automatically on first run. Foreign keys and CHECK constraints are enforced by PostgreSQL, and all queries use parameter binding (`$1, $2, ...`). Tables live in the `public` schema of your Supabase database.

### `hospitals`
| Column | Type | Notes |
|---|---|---|
| `id` | SERIAL PK | auto-increment (`1, 2, 3, ...`) |
| `name` | TEXT UNIQUE | |
| `area`, `phone` | TEXT | |
| `lat`, `lng` | DOUBLE PRECISION | WGS-84 |
| `total_beds`, `available_beds` | INTEGER | `0 ≤ available ≤ total` (CHECK) |
| `icu_total`, `icu_available` | INTEGER | `0 ≤ icu_available ≤ icu_total` (CHECK) |
| `facilities` | TEXT (JSON array) | e.g. `["ICU","Trauma","Cardiology"]` |
| `created_at`, `updated_at` | TEXT (ISO) | |

### `ambulances`
| Column | Type | Notes |
|---|---|---|
| `id` | SERIAL PK | |
| `vehicle_number` | TEXT UNIQUE | normalised uppercase |
| `type` | TEXT | `BLS` or `ALS` (CHECK) |
| `driver_name`, `driver_phone` | TEXT | |
| `lat`, `lng` | DOUBLE PRECISION | current/base location |
| `status` | TEXT | `Available`, `On Duty`, `Offline` (CHECK) |
| `created_at`, `updated_at` | TEXT | |

### `users`
| Column | Type | Notes |
|---|---|---|
| `id` | SERIAL PK | |
| `name` | TEXT | |
| `email` | TEXT UNIQUE | lowercase |
| `password_hash` | TEXT | bcrypt hash (10 rounds), never returned by the API |
| `role` | TEXT | `admin`, `dispatcher`, `hospital` (CHECK) |
| `hospital_id` | INTEGER FK → `hospitals(id)` ON DELETE SET NULL | required for hospital staff |
| `is_approved` | INTEGER (0/1, DEFAULT 1) | `1` = can sign in; `0` = self-registered request awaiting Admin approval |
| `created_at` | TEXT | |

### `dispatches`
| Column | Type | Notes |
|---|---|---|
| `id` | SERIAL PK | |
| `patient_name`, `patient_phone`, `patient_area` | TEXT | |
| `category` | TEXT | |
| `severity` | TEXT | `Critical`, `Serious`, `Moderate` (CHECK) |
| `facilities_required` | TEXT (JSON array) | |
| `use_icu` | INTEGER (0/1) | 1 when `ICU` is required |
| `traffic_level` | TEXT | `Low`, `Medium`, `High` (CHECK) |
| `patient_lat`, `patient_lng` | DOUBLE PRECISION | |
| `ambulance_id` | INTEGER FK → `ambulances(id)` | |
| `hospital_id` | INTEGER FK → `hospitals(id)` | |
| `status` | TEXT | `Dispatched`, `Reached Patient`, `Going to Hospital`, `Completed`, `Cancelled` (CHECK) |
| `ambulance_eta_min`, `hospital_eta_min`, `total_time_min` | DOUBLE PRECISION | |
| `ambulance_distance_km`, `hospital_distance_km` | DOUBLE PRECISION | |
| `ambulance_score`, `hospital_score` | DOUBLE PRECISION | |
| `engine_time_ms` | DOUBLE PRECISION | |
| `routing_source` | TEXT | `osrm`, `fallback` or `mixed` |
| `ambulance_route`, `hospital_route` | TEXT (JSON geometry) | array of `{lat,lng}` |
| `sim_speed_factor`, `sim_progress` | DOUBLE PRECISION | 20 and 0..1 |
| `current_lat`, `current_lng` | DOUBLE PRECISION | latest simulated position |
| `created_by` | INTEGER FK → `users(id)` ON DELETE SET NULL | |
| `created_at`, `dispatched_at`, `reached_at`, `hospital_depart_at`, `completed_at`, `cancelled_at`, `updated_at` | TEXT (ISO) | lifecycle timestamps |

Indexes: `dispatches(status)`, `dispatches(created_at)`, `dispatches(category)`, `dispatches(hospital_id)`, `dispatches(ambulance_id)`, `users(hospital_id)`.

### `evaluation_manual_times`
| Column | Type | Notes |
|---|---|---|
| `scenario_id` | TEXT PK | `S01` … `S10` |
| `manual_time_sec` | DOUBLE PRECISION | CHECK > 0 |

---

## Testing

### Jest unit tests (20 tests)

```bash
npm test
```

`tests/engine.test.js` covers:

- **Geo** — Haversine distance sanity, fallback route distance (`×1.3`) and traffic speeds (Low / Medium / High), traffic multipliers, monotonic ETAs across traffic levels, `pointAlongRoute`.
- **Ambulance engine** — only Available units considered, ALS required for Critical / Heart Attack / Stroke, BLS mismatch penalty, ALS beating a closer BLS unit for an ALS case, top-3 limit and ordering, reasons present, distance/ETA fields.
- **Hospital engine** — hard filters (facilities, beds > 0, ICU > 0 when needed), low-bed penalties (≤ 5 → +6, ≤ 10 → +3), top-3 limit, no-full-match warning + partial matches with missing items, best partial selection.
- **Orchestrator** — total time = ambulance ETA + hospital ETA, engine time measured, auto facilities (Critical adds ICU), no available ambulance warning, warnings array.

### Evaluation page (10 scenarios)

Open **Testing & Evaluation** after logging in as **Admin** → **Run all tests**. Expected: 10/10 Pass, accuracy 100 %, ~81 % time saved. Edit any manual time cell and run again to see the summary update; **Save manual times** persists them in PostgreSQL; **Export results CSV** downloads the full table with check details. (Dispatcher accounts do not see this page; the API returns 403.)

### API smoke check (optional)

With the server running, any HTTP client can verify the main flows: login for all three roles, role guards (`403`), validation (`400`), recommend → dispatch (`201`, bed/ICU decrement, ambulance `On Duty`, double-booking `409`), tracking to `Completed`, cancel (`409` on re-cancel, bed restore), partial-match `409` → override `201`, history filters + CSV, CRUD + delete guards (`409`), analytics, evaluation 10/10, JSON `404`, and the frontend at `/`.

---

## Screenshots (how to capture them for the report)

Run the app, then use **Win + Shift + S** (Windows Snipping Tool) or the browser's screenshot tool. Suggested set — save as `docs/screenshots/01-login.png` … `10-evaluation.png` for the report:

| # | File name | Page & steps |
|---|---|---|
| 1 | `01-login.png` | Login page with the three demo-account cards, **Create account** tab and disclaimer. |
| 2 | `02-dashboard-empty.png` | Sign in as **Dispatcher** → Dispatch Console with the emergency form and map. Click **Try sample** for filled values. |
| 3 | `03-recommendations.png` | After **Get Recommendations** on the sample (Heart Attack · Critical · Cunningham Road): scroll to the Recommendation Summary + top-3 ambulances and top-3 hospitals with reasons, and the route preview map. |
| 4 | `04-confirm-modal.png` | Click **Confirm Dispatch**: confirmation modal showing patient, ambulance, hospital, total time and bed/ICU reservation. |
| 5 | `05-live-tracking.png` | After confirming: tracking page with routes, moving marker, status stepper and progress bar. Take one mid-route and one **Completed** (`06-tracking-completed.png`) showing the success banner. |
| 6 | `06-tracking-completed.png` | Completed state: green banner, 100 %, ambulance Available. |
| 7 | `07-partial-match.png` | Category **Other**, facilities ICU + Burns + Pediatrics + Maternity → recommendation shows the red "No full match" warning, partial hospital cards with ✕ missing facility tag, and the override confirmation modal with the acknowledgement checkbox (e.g. Victoria Hospital missing Pediatrics). |
| 8 | `08-history.png` | **Dispatch History** with a status/category filter applied and the Export CSV button visible. |
| 9 | `09-fleet-hospitals.png` | **Ambulance Fleet** stats + table (as Admin, showing Add/Edit/Toggle buttons). Add `10-hospitals.png` for the hospital cards with occupancy meters. |
| 10 | `10-evaluation.png` | **Testing & Evaluation** after **Run all tests**: summary cards (10/10, 100 %, avg manual vs prototype, % saved), chart, and table with Expected/Actual and Pass pills. |
| 11 | `11-analytics.png` | **Analytics**: KPI cards and Chart.js charts. |
| 12 | `12-dark-mode.png` | Toggle the moon/sun icon in the top bar on any page and capture the dark theme. |
| 13 | `13-hospital-staff.png` | Sign in as **Hospital Staff**: Hospital Dashboard showing only Manipal Hospital's beds/ICU/facilities editor. |
| 14 | `14-users-admin.png` | Sign in as **Admin** → **Users** table with roles, **Pending approval** banner/Approve button and Add User modal. |
| 15 | `15-create-account.png` | Login page → **Create account** tab filled with name, email, role/hospital, password; after submit the "Request sent — wait for Admin approval" state. |

Tips: use a ~1366×768 or 1440×900 window for readable screenshots, wait for the map tiles and charts to finish loading, and dismiss toasts before capturing (toasts auto-hide after a few seconds).

---

## Viva questions & answers

**1. What problem does this project solve and how does it relate to SDG 3?**
It reduces the time and guesswork in emergency dispatch: instead of calling multiple hospitals to check facilities and beds, the dispatcher enters the emergency once and immediately sees the best available ambulance and the most suitable hospital with free beds. Faster, appropriate hospital selection improves time-to-treatment, supporting SDG 3 (Good Health and Well-being). It is a decision-support prototype with simulated data, not a replacement for 108.

**2. How does the ambulance recommendation engine work?**
It considers only ambulances with status `Available`. For each, it computes the ETA from the ambulance to the patient using OSRM (or the offline Haversine × 1.3 fallback with traffic-dependent speeds). If the case requires ALS (Critical severity, or Heart Attack / Stroke category) and the unit is BLS, a +20 minute mismatch penalty is added. Score = ETA + penalty; the three lowest scores are returned with distance, ETA, type and a generated reason sentence.

**3. How does the hospital recommendation engine work?**
It first applies hard filters: the hospital must offer every required facility, have `available_beds > 0`, and have `icu_available > 0` if ICU is required. Each full match is scored by patient→hospital ETA plus a low-bed penalty (+6 min for ≤ 5 free beds, +3 min for ≤ 10, else 0). The three lowest scores are shown. If no hospital passes all filters, the engine returns `noFullMatch: true`, a warning, and the best partial matches listing exactly what is missing.

**4. Why do you need a fallback router, and what is the formula?**
The OSRM public demo server requires internet and may be slow or rate-limited. If it fails or exceeds the 2-second timeout, the server falls back to straight-line Haversine distance × 1.3 (to approximate road distance) with average speeds by traffic level: Low 45 km/h, Medium 32 km/h, High 20 km/h. ETA = distance ÷ speed × 60. This keeps the app working offline and gives deterministic results for the evaluation page and Jest tests.

**5. What is the difference between BLS and ALS, and why the 20-minute penalty?**
BLS (Basic Life Support) provides basic first aid and transport; ALS (Advanced Life Support) has paramedics and equipment such as defibrillators, ventilators and advanced drugs needed for critical cases, heart attacks and strokes. A 20-minute equivalent penalty strongly prefers an ALS unit for ALS-required cases, while still allowing a BLS unit only if it is dramatically closer (or the only option).

**6. How is authentication and role-based access implemented?**
Passwords are hashed with bcrypt (10 rounds) and never stored or returned in plain text. On login the server signs a JWT containing the user id and role, valid for 8 hours. The frontend stores it and sends it as a Bearer token; the server's `authenticate` middleware verifies it and `requireRole(...)` guards each route (e.g. only admin can create users/ambulances/hospitals and use Testing & Evaluation, hospital staff can update only their own hospital's beds/ICU/facilities, dispatchers/admins can recommend and dispatch). Public self-registration creates accounts with `is_approved = 0`; login is refused until an admin approves the account in User Management. Failed logins are rate-limited (10 per 15 minutes per IP) to slow brute-force attacks.

**7. What happens when a dispatch is confirmed, and how is data consistency maintained?**
`POST /api/dispatches` re-validates everything on the server, recalculates the routes and ETAs, and inside a single PostgreSQL transaction (`BEGIN … COMMIT` with `SELECT … FOR UPDATE` row locks): inserts the dispatch, sets the ambulance to `On Duty`, and decrements the hospital's `available_beds` (and `icu_available` if ICU is required). Database CHECK constraints and conditional updates prevent beds going negative or double-booking. If the same ambulance is already busy, it returns 409. Cancelling restores the beds and frees the ambulance; completing keeps the bed consumed and moves the ambulance to the hospital coordinates as `Available`.

**8. How does live tracking work without real GPS?**
It is a server-side simulation. When a dispatch is confirmed, the engine stores both route geometries and ETAs. A background ticker every 500 ms computes elapsed real time since `dispatched_at`: the ambulance moves along the route fractionally (at 20× speed so a 10-minute trip takes ~30 seconds, with a minimum 8 seconds per phase and a 3-second boarding pause), and the status changes `Dispatched → Reached Patient → Going to Hospital → Completed`. The tracking page polls the dispatch every ~700 ms and moves the Leaflet marker. Because progress is time-derived from the stored timestamp, refreshing the page or restarting the server does not lose progress.

**9. How do you evaluate that the system is accurate and faster than manual dispatch?**
The admin-only Testing & Evaluation page runs 10 predefined scenarios on a clean copy of the seed data with the offline deterministic router. For each scenario it performs 9 rule checks and compares the actual ambulance + hospital with the expected answers (scenario S10 expects no full match). Accuracy = passed ÷ 10 × 100 %. Decision time is compared as: prototype time = 20 s form entry + measured engine time in seconds; time saved = (manual time − prototype time) ÷ manual time × 100 %. Results: 10/10 passed (100 %), average manual time ≈ 108 s vs prototype ≈ 20 s, ≈ 81 % time saved, engine time under a millisecond with the fallback router.

**10. What are the limitations and how would you take this to real deployment?**
It uses simulated data and a simulated ambulance; there is no real GPS, no integration with 108/EMRI or hospital management systems, and ETAs from the public OSRM demo don't model live traffic or road closures. The database is already cloud PostgreSQL (Supabase), so data is shared across devices and survives redeploys; the Node server must stay a long-running process because the live-tracking simulator ticks in the background. In future: real GPS tracking via WebSockets, live traffic APIs, hospital API integration for real-time bed updates, PostGIS spatial indexes, offline/PWA support, multilingual voice input for callers, and validation with real emergency responders under data-privacy and medical-device regulations.

---

## Limitations & future scope

**Limitations (current prototype)**

- **Simulated data only** — hospitals, ambulances, users, coordinates, history and the live-tracking movement are fabricated for demonstration. Manual selection times (default ≈ 80–140 s) are illustrative estimates, not measured field studies.
- **No real integrations** — not connected to 108/EMRI, hospital information systems, GPS devices, or ambulance AVL; live tracking is a speed-up simulation, not real telemetry.
- **Routing** — OSRM's public demo server uses free-flow road times adjusted by a simple traffic multiplier; it has no live congestion, signals, one-way restrictions updates or road closures. The fallback is an approximation (Haversine × 1.3).
- **Single-city seed areas** — the area dropdown has 28 Bengaluru localities (map click / geolocation still work anywhere for the formulas).
- **Clinical logic is rule-based** — categories, facility requirements and ALS rules are simplified decision rules for academic study; they are not medical advice/clinical triage.
- **Hosting requirements** — the background simulator and WebSocket-free polling need an always-on Node process, so serverless platforms (Vercel/Netlify) are not suitable; free tiers on Render/Railway may sleep when idle, and Supabase free projects pause after ~7 days of inactivity. The app has no offline mode for the database (OSRM routing does have an offline fallback).
- **Security scope** — demo JWT secret default, token in `localStorage`, no password reset / email verification / MFA / audit logging; must be hardened before real use.

**Future scope**

- Real GPS / AVL streaming (WebSockets or MQTT) and live ETA recalculation during transit; traffic-aware routing API.
- Hospital information system / bed-management API integration for real-time bed and ICU availability; ambulance dispatch centre (108) integration.
- Native mobile apps for ambulance crews and hospital staff with push notifications.
- PostGIS spatial indexes + read replicas/caching if the deployment grows to many cities and concurrent dispatch centres; containerised (Docker) deployment with automated backups and monitoring.
- Smarter prioritisation: pre-emption, multi-patient mass-casualty triage, diversion when hospitals are overloaded, historical travel-time learning.
- Accessibility & localisation: Kannada/Hindi interface, voice input for callers, offline PWA mode.
- Field validation with real dispatchers and hospitals; institutional review, privacy (DPDP Act) and medical-device compliance.

---

## Disclaimer

This is an **academic societal-project prototype** (BMSIT&M, III Semester, SDG 3). All names, phone numbers, vehicles, hospitals, users, locations and dispatches are **simulated**. Recommendations are **decision-support only**, are generated by simplified rule-based logic, and must **not** be used for real medical emergencies. In an emergency in India, call **108** (or your local emergency service) immediately. The authors and institution accept no liability for use outside academic demonstration.
