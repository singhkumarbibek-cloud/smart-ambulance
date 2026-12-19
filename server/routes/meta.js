/**
 * routes/meta.js — public configuration for the frontend (no secrets).
 * Keeps business constants (auto facilities, penalties, traffic speeds) in ONE place
 * so the UI always matches what the engine actually does.
 */
const express = require("express");
const data = require("../../seed/data");
const { autoFacilities, ALS_MISMATCH_PENALTY_MIN } = require("../services/engine");
const { LOW_BED_THRESHOLDS } = require("../services/engine/hospitalEngine");
const { ROAD_FACTOR, TRAFFIC_SPEED_KMH, TRAFFIC_MULTIPLIER } = require("../services/engine/geo");
const { SIM_SPEED_FACTOR, MIN_PHASE_REAL_SEC, BOARDING_REAL_SEC } = require("../services/simulator");
const { FORM_ENTRY_TIME_SEC } = require("../services/evaluation");

const router = express.Router();

router.get("/meta", (req, res) => {
  // Pre-compute auto-selected facilities for every category x severity pair.
  const categoryFacilities = {};
  for (const category of data.CATEGORIES) {
    categoryFacilities[category] = {};
    for (const severity of data.SEVERITIES) {
      categoryFacilities[category][severity] = autoFacilities(category, severity);
    }
  }

  res.json({
    categories: data.CATEGORIES,
    severities: data.SEVERITIES,
    trafficLevels: data.TRAFFIC_LEVELS,
    facilities: data.FACILITIES,
    areas: data.AREAS,
    bengaluruCenter: data.BENGALURU_CENTER,
    alsRequiredCategories: data.ALS_REQUIRED_CATEGORIES,
    categoryFacilities,
    thresholds: {
      alsMismatchPenaltyMin: ALS_MISMATCH_PENALTY_MIN,
      lowBedThresholds: LOW_BED_THRESHOLDS,
      fallbackRoadFactor: ROAD_FACTOR,
      trafficSpeedKmh: TRAFFIC_SPEED_KMH,
      trafficMultiplier: TRAFFIC_MULTIPLIER,
    },
    simSpeedFactor: SIM_SPEED_FACTOR,
    minPhaseRealSec: MIN_PHASE_REAL_SEC,
    boardingRealSec: BOARDING_REAL_SEC,
    formEntryTimeSec: FORM_ENTRY_TIME_SEC,
    statusFlow: ["Dispatched", "Reached Patient", "Going to Hospital", "Completed"],
  });
});

module.exports = router;
