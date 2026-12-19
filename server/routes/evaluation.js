/**
 * routes/evaluation.js — Testing & Evaluation page API.
 *   GET  /api/evaluation/scenarios     10 scenarios + saved manual times
 *   PUT  /api/evaluation/manual-times  save edited manual selection times
 *   POST /api/evaluation/run           run all scenarios on a clean seed copy
 */
const express = require("express");
const { query, withTransaction } = require("../db/database");
const { authenticate, requireRole } = require("../middleware/auth");
const { validateManualTimes, firstError } = require("../utils/validate");
const {
  getScenarios,
  runEvaluation,
  normalizeManualTimes,
  FORM_ENTRY_TIME_SEC,
} = require("../services/evaluation");

const router = express.Router();
// Testing & Evaluation is an admin-only academic verification tool (dispatchers
// do not use it operationally, so it is hidden from their navigation).
router.use(authenticate, requireRole("admin"));

/** Saved manual times as { S01: 95, ... }. */
async function getSavedManualTimes() {
  const result = await query("SELECT scenario_id, manual_time_sec FROM evaluation_manual_times");
  const map = {};
  for (const row of result.rows) map[row.scenario_id] = row.manual_time_sec;
  return map;
}

/** Upsert manual times inside a transaction. */
async function saveManualTimes(times) {
  await withTransaction(async (client) => {
    for (const [id, value] of Object.entries(times)) {
      await client.query(
        `INSERT INTO evaluation_manual_times (scenario_id, manual_time_sec)
         VALUES ($1, $2)
         ON CONFLICT (scenario_id) DO UPDATE SET manual_time_sec = EXCLUDED.manual_time_sec`,
        [id, value]
      );
    }
  });
}

/** GET /api/evaluation/scenarios */
router.get("/scenarios", async (req, res) => {
  const saved = await getSavedManualTimes();
  res.json({
    scenarios: getScenarios(saved),
    formEntryTimeSec: FORM_ENTRY_TIME_SEC,
  });
});

/** PUT /api/evaluation/manual-times  body: { manualTimes: { S01: 90, ... } } */
router.put("/manual-times", async (req, res) => {
  const validation = validateManualTimes((req.body && req.body.manualTimes) || {});
  if (!validation.valid) {
    return res.status(400).json({ error: firstError(validation.errors), fields: validation.errors });
  }
  await saveManualTimes(validation.value);
  const saved = await getSavedManualTimes();
  return res.json({ scenarios: getScenarios(saved), saved });
});

/** POST /api/evaluation/run  body (optional): { manualTimes: { S01: 90, ... } } */
router.post("/run", async (req, res) => {
  let provided = {};
  if (req.body && req.body.manualTimes !== undefined) {
    const validation = validateManualTimes(req.body.manualTimes);
    if (!validation.valid) {
      return res.status(400).json({ error: firstError(validation.errors), fields: validation.errors });
    }
    provided = validation.value;
    if (Object.keys(provided).length) await saveManualTimes(provided);
  }

  const merged = normalizeManualTimes({ ...(await getSavedManualTimes()), ...provided });
  const evaluation = await runEvaluation(merged);
  return res.json(evaluation);
});

module.exports = router;
