/**
 * validate.js — server-side input validation for every write endpoint.
 * Every validator returns { valid, errors: {field: message}, value }.
 * Routes respond with 400 + { error, fields } when valid === false.
 */
const { FACILITIES, CATEGORIES, SEVERITIES, TRAFFIC_LEVELS, SCENARIOS } = require("../../seed/data");

/** Convert to a finite number, treating "", null and undefined as invalid (NOT as 0). */
function strictNumber(value) {
  if (value === null || value === undefined || value === "") return NaN;
  return Number(value);
}

function toInt(value) {
  const n = strictNumber(value);
  return Number.isInteger(n) ? n : NaN;
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isMobile(value) {
  return /^[6-9]\d{9}$/.test(value);
}

function firstError(errors) {
  const keys = Object.keys(errors);
  return keys.length ? errors[keys[0]] : "Invalid input.";
}

/** Validate the emergency form payload (used by /recommend and /dispatches). */
function validateEmergency(body = {}) {
  const errors = {};

  const patientName = String(body.patientName ?? "").trim();
  if (patientName.length < 2 || patientName.length > 80) {
    errors.patientName = "Patient name must be between 2 and 80 characters.";
  }

  const patientPhone = String(body.patientPhone ?? "").replace(/\s+/g, "");
  if (!isMobile(patientPhone)) {
    errors.patientPhone = "Enter a valid 10-digit Indian mobile number (starting 6–9).";
  }

  const category = String(body.category ?? "").trim();
  if (!CATEGORIES.includes(category)) {
    errors.category = "Please select a valid emergency category.";
  }

  const severity = String(body.severity ?? "").trim();
  if (!SEVERITIES.includes(severity)) {
    errors.severity = "Severity must be Critical, Serious or Moderate.";
  }

  const lat = strictNumber(body.lat);
  const lng = strictNumber(body.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    errors.lat = "Latitude must be a number between -90 and 90.";
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    errors.lng = "Longitude must be a number between -180 and 180.";
  }

  const area = body.area === null || body.area === undefined ? "" : String(body.area).trim().slice(0, 100);

  let facilities = [];
  if (body.facilities !== undefined) {
    if (!Array.isArray(body.facilities)) {
      errors.facilities = "Facilities must be provided as a list.";
    } else {
      const invalid = body.facilities.filter((f) => !FACILITIES.includes(f));
      if (invalid.length) {
        errors.facilities = `Unknown facility: ${invalid.join(", ")}.`;
      } else {
        facilities = [...new Set(body.facilities)];
      }
    }
  }

  const traffic = String(body.traffic ?? "").trim();
  if (!TRAFFIC_LEVELS.includes(traffic)) {
    errors.traffic = "Traffic level must be Low, Medium or High.";
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    value: { patientName, patientPhone, area, category, severity, lat, lng, facilities, traffic },
  };
}

/** Validate an ambulance create/update payload. */
function validateAmbulance(body = {}, existing = null) {
  const errors = {};

  const vehicle_number = String(body.vehicle_number ?? "").trim().toUpperCase().replace(/\s+/g, " ");
  const hasLetter = /[A-Z]/.test(vehicle_number);
  const hasDigit = /\d/.test(vehicle_number);
  if (vehicle_number.length < 6 || vehicle_number.length > 20 || !/^[A-Z0-9 -]+$/.test(vehicle_number) || !hasLetter || !hasDigit) {
    errors.vehicle_number = "Vehicle number must be 6–20 characters using letters, digits, spaces or hyphens (e.g. KA-01-AB-1234).";
  }

  const type = String(body.type ?? "").trim().toUpperCase();
  if (!["BLS", "ALS"].includes(type)) {
    errors.type = "Ambulance type must be BLS or ALS.";
  }

  const driver_name = String(body.driver_name ?? "").trim();
  if (driver_name.length < 2 || driver_name.length > 60) {
    errors.driver_name = "Driver name must be between 2 and 60 characters.";
  }

  const driver_phone = String(body.driver_phone ?? "").replace(/\s+/g, "");
  if (!isMobile(driver_phone)) {
    errors.driver_phone = "Driver phone must be a valid 10-digit Indian mobile number.";
  }

  const lat = strictNumber(body.lat);
  const lng = strictNumber(body.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) errors.lat = "Latitude must be between -90 and 90.";
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) errors.lng = "Longitude must be between -180 and 180.";

  // "On Duty" is controlled only by the dispatch lifecycle.
  let status = String(body.status ?? (existing ? existing.status : "Available")).trim();
  if (existing && existing.status === "On Duty") {
    status = "On Duty";
  } else if (status === "On Duty") {
    errors.status = "On Duty is set automatically when a dispatch is confirmed.";
  } else if (!["Available", "Offline"].includes(status)) {
    errors.status = "Status must be Available or Offline.";
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    value: { vehicle_number, type, driver_name, driver_phone, lat, lng, status },
  };
}

/** Validate a full hospital create/update payload (admin). */
function validateHospital(body = {}) {
  const errors = {};

  const name = String(body.name ?? "").trim();
  if (name.length < 2 || name.length > 120) errors.name = "Hospital name must be between 2 and 120 characters.";

  const area = String(body.area ?? "").trim();
  if (area.length < 2 || area.length > 60) errors.area = "Area must be between 2 and 60 characters.";

  const phone = String(body.phone ?? "").trim();
  if (!/^[0-9+\- ]{8,15}$/.test(phone) || phone.replace(/\D/g, "").length < 8) {
    errors.phone = "Enter a valid phone number (8–15 digits).";
  }

  const lat = strictNumber(body.lat);
  const lng = strictNumber(body.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) errors.lat = "Latitude must be between -90 and 90.";
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) errors.lng = "Longitude must be between -180 and 180.";

  const total_beds = toInt(body.total_beds);
  const available_beds = toInt(body.available_beds);
  const icu_total = toInt(body.icu_total);
  const icu_available = toInt(body.icu_available);

  if (!Number.isInteger(total_beds) || total_beds < 1 || total_beds > 100000) {
    errors.total_beds = "Total beds must be a whole number of at least 1.";
  }
  if (!Number.isInteger(available_beds) || available_beds < 0) {
    errors.available_beds = "Available beds must be a whole number (0 or more).";
  } else if (Number.isInteger(total_beds) && available_beds > total_beds) {
    errors.available_beds = "Available beds cannot be more than total beds.";
  }
  if (!Number.isInteger(icu_total) || icu_total < 0 || icu_total > 100000) {
    errors.icu_total = "Total ICU beds must be a whole number (0 or more).";
  }
  if (!Number.isInteger(icu_available) || icu_available < 0) {
    errors.icu_available = "Available ICU beds must be a whole number (0 or more).";
  } else if (Number.isInteger(icu_total) && icu_available > icu_total) {
    errors.icu_available = "Available ICU beds cannot be more than total ICU beds.";
  }

  let facilities = [];
  if (!Array.isArray(body.facilities)) {
    errors.facilities = "Facilities must be provided as a list.";
  } else {
    const invalid = body.facilities.filter((f) => !FACILITIES.includes(f));
    if (invalid.length) errors.facilities = `Unknown facility: ${invalid.join(", ")}.`;
    else facilities = [...new Set(body.facilities)];
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    value: { name, area, phone, lat, lng, total_beds, available_beds, icu_total, icu_available, facilities },
  };
}

/** Validate the limited fields a hospital staff member may update on their own hospital. */
function validateStaffHospitalUpdate(body = {}, existing) {
  const errors = {};

  const available_beds = toInt(body.available_beds);
  const icu_available = toInt(body.icu_available);

  if (!Number.isInteger(available_beds) || available_beds < 0 || available_beds > existing.total_beds) {
    errors.available_beds = `Available beds must be a whole number between 0 and ${existing.total_beds}.`;
  }
  if (!Number.isInteger(icu_available) || icu_available < 0 || icu_available > existing.icu_total) {
    errors.icu_available = `Available ICU beds must be a whole number between 0 and ${existing.icu_total}.`;
  }

  let facilities = existing.facilities;
  if (body.facilities !== undefined) {
    if (!Array.isArray(body.facilities)) {
      errors.facilities = "Facilities must be provided as a list.";
    } else {
      const invalid = body.facilities.filter((f) => !FACILITIES.includes(f));
      if (invalid.length) errors.facilities = `Unknown facility: ${invalid.join(", ")}.`;
      else facilities = [...new Set(body.facilities)];
    }
  }

  return { valid: Object.keys(errors).length === 0, errors, value: { available_beds, icu_available, facilities } };
}

/** Validate a user create/update payload. */
function validateUser(body = {}, { existing = null } = {}) {
  const errors = {};

  const name = String(body.name ?? "").trim();
  if (name.length < 2 || name.length > 80) errors.name = "Name must be between 2 and 80 characters.";

  const email = String(body.email ?? "").trim().toLowerCase();
  if (!isEmail(email) || email.length > 120) errors.email = "Enter a valid email address.";

  const role = String(body.role ?? "").trim();
  if (!["admin", "dispatcher", "hospital"].includes(role)) {
    errors.role = "Role must be admin, dispatcher or hospital.";
  }

  const password = body.password === undefined || body.password === null ? "" : String(body.password);
  if (!existing && password.length < 8) {
    errors.password = "Password must be at least 8 characters long.";
  } else if (existing && password !== "" && password.length < 8) {
    errors.password = "New password must be at least 8 characters long.";
  } else if (password.length > 100) {
    errors.password = "Password must be at most 100 characters long.";
  }

  let hospital_id = null;
  if (role === "hospital") {
    hospital_id = toInt(body.hospital_id);
    if (!Number.isInteger(hospital_id) || hospital_id < 1) {
      errors.hospital_id = "Hospital staff must be linked to a hospital.";
    }
  }

  return { valid: Object.keys(errors).length === 0, errors, value: { name, email, role, password, hospital_id } };
}

/** Validate a public self-registration request (only dispatcher / hospital staff). */
function validateRegistration(body = {}) {
  const errors = {};

  const name = String(body.name ?? "").trim();
  if (name.length < 2 || name.length > 80) errors.name = "Name must be between 2 and 80 characters.";

  const email = String(body.email ?? "").trim().toLowerCase();
  if (!isEmail(email) || email.length > 120) errors.email = "Enter a valid email address.";

  const password = body.password === undefined || body.password === null ? "" : String(body.password);
  if (password.length < 8) {
    errors.password = "Password must be at least 8 characters long.";
  } else if (password.length > 100) {
    errors.password = "Password must be at most 100 characters long.";
  }

  const role = String(body.role ?? "dispatcher").trim();
  if (!["dispatcher", "hospital"].includes(role)) {
    errors.role = "Self-registration is available for Dispatcher and Hospital Staff roles only.";
  }

  let hospital_id = null;
  if (role === "hospital") {
    hospital_id = toInt(body.hospital_id);
    if (!Number.isInteger(hospital_id) || hospital_id < 1) {
      errors.hospital_id = "Select the hospital you work at.";
    }
  }

  return { valid: Object.keys(errors).length === 0, errors, value: { name, email, password, role, hospital_id } };
}

/** Validate editable manual-selection times sent from the evaluation page. */
function validateManualTimes(input) {
  const errors = {};
  const value = {};
  const validIds = SCENARIOS.map((s) => s.id);

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { valid: false, errors: { manualTimes: "manualTimes must be an object like { S01: 95 }." }, value };
  }
  for (const [id, raw] of Object.entries(input)) {
    if (!validIds.includes(id)) {
      errors[id] = `Unknown scenario id: ${id}.`;
      continue;
    }
    const n = strictNumber(raw);
    if (!Number.isFinite(n) || n < 1 || n > 3600) {
      errors[id] = "Manual time must be a number between 1 and 3600 seconds.";
      continue;
    }
    value[id] = Math.round(n * 100) / 100;
  }
  return { valid: Object.keys(errors).length === 0, errors, value };
}

module.exports = {
  strictNumber,
  isEmail,
  isMobile,
  firstError,
  validateEmergency,
  validateAmbulance,
  validateHospital,
  validateStaffHospitalUpdate,
  validateUser,
  validateRegistration,
  validateManualTimes,
};
