/**
 * pages/dashboard.js — Dispatch Console (dispatcher / admin).
 *
 *  1. Emergency form: patient details, category, severity, location (area search,
 *     map click or browser geolocation), required facilities (auto-selected from
 *     category + severity, editable) and traffic level.
 *  2. "Get Recommendations" calls POST /api/emergencies/recommend. The top-3
 *     ambulances and top-3 hospitals are shown as selectable cards with the
 *     "why recommended" reason. When no hospital is a full match, a warning and
 *     the best partial matches (with missing items) are displayed.
 *  3. "Confirm Dispatch" opens a confirmation modal and calls POST /api/dispatches;
 *     the app then switches to the Live Tracking page (#/track/:id).
 */
import { api } from "../api.js";
import { esc, icon, toast, openModal, fmtNum, facilityTag, typeBadge } from "../ui.js";
import { MapView, MAP_COLORS } from "../maps.js";

const SAMPLE_ROTATION = [
  { patientName: "Nagaraj B", patientPhone: "9845123456", areaName: "Cunningham Road", category: "Heart Attack", severity: "Critical", traffic: "High" },
  { patientName: "Asha Devi", patientPhone: "9886432100", areaName: "Koramangala", category: "Stroke", severity: "Serious", traffic: "Medium" },
  { patientName: "Imran Ali", patientPhone: "9900112233", areaName: "Whitefield", category: "Accident/Trauma", severity: "Critical", traffic: "High" },
];

function round6(n) {
  return Math.round(Number(n) * 1e6) / 1e6;
}

export async function renderDashboard(container, ctx) {
  const { meta } = ctx;

  /* ------------------------------ Page state ----------------------------- */
  const form = {
    patientName: "",
    patientPhone: "",
    area: "",
    lat: null,
    lng: null,
    category: meta.categories[0],
    severity: "Serious",
    traffic: "Medium",
    facilities: [...(meta.categoryFacilities[meta.categories[0]]?.Serious || [])],
  };
  let recommendation = null;   // response.recommendation from the server
  let resultEmergency = null;  // response.emergency (validated values echoed by server)
  let selectedAmbulanceId = null;
  let selectedHospitalId = null;
  let submitting = false;
  let sampleIndex = 0;
  let pickMap = null;
  let recMap = null;
  let destroyed = false;

  /* ------------------------------ Markup --------------------------------- */
  container.innerHTML = `
    <div class="dash-grid">
      <!-- ============================ LEFT: FORM ============================ -->
      <div>
        <div class="card">
          <div class="card-head">
            <h2><span class="ico">🚨</span> New Emergency</h2>
            <button type="button" class="btn btn-soft btn-sm" id="sample-btn" title="Fill an example emergency for a quick demo">Try sample</button>
          </div>
          <div class="card-body">
            <div class="banner danger inline-alert" id="form-alert"><span class="b-ico">⚠</span><span id="form-alert-text"></span></div>

            <form id="emergency-form" novalidate autocomplete="off">
              <div class="form-section-title">Patient details</div>
              <div class="form-grid">
                <div class="field">
                  <label for="f-name">Patient name</label>
                  <input type="text" id="f-name" maxlength="80" placeholder="e.g. Ravi Shankar" />
                  <span class="err" id="err-patientName"></span>
                </div>
                <div class="field">
                  <label for="f-phone">Phone number</label>
                  <input type="tel" id="f-phone" maxlength="14" inputmode="numeric" placeholder="10-digit mobile" />
                  <span class="err" id="err-patientPhone"></span>
                </div>
              </div>

              <div class="form-section-title">Emergency type</div>
              <div class="form-grid">
                <div class="field">
                  <label for="f-category">Category</label>
                  <select id="f-category">
                    ${meta.categories.map((c) => `<option value="${esc(c)}" ${c === form.category ? "selected" : ""}>${esc(c)}</option>`).join("")}
                  </select>
                  <span class="err" id="err-category"></span>
                </div>
                <div class="field">
                  <label for="f-traffic">Traffic level</label>
                  <select id="f-traffic">
                    ${meta.trafficLevels.map((t) => `<option value="${esc(t)}" ${t === form.traffic ? "selected" : ""}>${esc(t)}</option>`).join("")}
                  </select>
                  <span class="err" id="err-traffic"></span>
                </div>
              </div>
              <div class="field mt-2">
                <span class="field-label">Severity</span>
                <div class="seg sev" id="severity-seg" role="radiogroup" aria-label="Severity">
                  ${meta.severities.map((s) => `
                    <label>
                      <input type="radio" name="severity" value="${esc(s)}" ${s === form.severity ? "checked" : ""} />
                      <span class="seg-btn">${esc(s)}</span>
                    </label>`).join("")}
                </div>
                <span class="err" id="err-severity"></span>
              </div>
              <div class="banner info mt-2" id="als-note"><span class="b-ico">🩺</span><span id="als-note-text"></span></div>

              <div class="form-section-title">Location</div>
              <div class="field">
                <label for="f-area">Search area (Bengaluru)</label>
                <div class="loc-row">
                  <select id="f-area">
                    <option value="">Select an area…</option>
                    ${meta.areas.map((a) => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join("")}
                  </select>
                  <button type="button" class="btn btn-ghost" id="geo-btn" title="Use my current location">${icon("locate", 15)} Use my location</button>
                </div>
                <span class="hint">Or click directly on the map below to drop the patient pin.</span>
                <span class="err" id="err-location"></span>
              </div>
              <div class="pick-map-wrap">
                <div class="map-box" id="pick-map"></div>
                <div class="pick-hint">Click on the map to set the patient location</div>
              </div>
              <div class="coords-line" id="coords-line">No location selected yet.</div>

              <div class="form-section-title">Required facilities</div>
              <div class="field">
                <div class="flex-between">
                  <span class="field-label">Select the facilities the patient needs</span>
                  <button type="button" class="btn btn-soft btn-sm" id="reset-fac-btn" title="Reset to the auto-selected facilities">Reset to auto</button>
                </div>
                <div class="fac-grid" id="fac-grid">
                  ${meta.facilities.map((f) => `
                    <label class="fac-pill">
                      <input type="checkbox" name="facility" value="${esc(f)}" ${form.facilities.includes(f) ? "checked" : ""} />
                      <span>${esc(f)}</span>
                    </label>`).join("")}
                </div>
                <span class="hint" id="auto-fac-note"></span>
                <span class="err" id="err-facilities"></span>
              </div>

              <div class="form-section-title">Traffic conditions</div>
              <div class="seg traffic" id="traffic-seg" role="radiogroup" aria-label="Traffic level">
                ${meta.trafficLevels.map((t) => `
                  <label>
                    <input type="radio" name="traffic" value="${esc(t)}" ${t === form.traffic ? "checked" : ""} />
                    <span class="seg-btn">${esc(t)}</span>
                  </label>`).join("")}
              </div>

              <button type="submit" class="btn btn-primary btn-lg btn-block mt-3" id="recommend-btn">
                ${icon("search", 18)} Get Recommendations
              </button>
              <p class="notice-strip">Decision-support only: the dispatcher reviews and confirms every dispatch. Traffic model: ${esc(meta.trafficLevels.join(" / "))} speeds on the fallback router.</p>
            </form>
          </div>
        </div>
      </div>

      <!-- ============================ RIGHT: MAP + RESULTS ============================ -->
      <div class="stack">
        <div class="card map-card">
          <div class="track-livebar">
            <strong style="font-size:0.9rem">🗺️ Route Preview</strong>
            <span class="grow"></span>
            <span class="small muted" id="map-note">Choose a location to see the patient pin</span>
          </div>
          <div class="map-box" id="rec-map" style="height:330px;min-height:330px"></div>
        </div>
        <div id="rec-results"></div>
      </div>
    </div>`;

  const $ = (sel) => container.querySelector(sel);
  const formEl = $("#emergency-form");
  const resultsEl = $("#rec-results");
  const alertEl = $("#form-alert");
  const alertTextEl = $("#form-alert-text");

  /* ------------------------------ Maps ----------------------------------- */
  pickMap = new MapView($("#pick-map"), {
    center: meta.bengaluruCenter,
    zoom: 11,
    onClick: ({ lat, lng }) => setLocation(lat, lng, null, { fromMap: true }),
  });
  recMap = new MapView($("#rec-map"), { center: meta.bengaluruCenter, zoom: 11 });

  /* --------------------------- Form helpers ------------------------------ */
  function showAlert(message) {
    alertTextEl.textContent = message;
    alertEl.classList.add("show");
  }
  function hideAlert() {
    alertEl.classList.remove("show");
  }
  function setFieldError(field, message = "") {
    const el = container.querySelector(`#err-${field}`);
    if (el) el.textContent = message;
  }
  function clearErrors() {
    ["patientName", "patientPhone", "category", "traffic", "severity", "location", "facilities"].forEach((f) => setFieldError(f));
  }

  function autoFacilitiesFor(category, severity) {
    return [...(meta.categoryFacilities[category]?.[severity] || [])];
  }

  function updateAutoNote() {
    const auto = autoFacilitiesFor(form.category, form.severity);
    const needALS = form.severity === "Critical" || categoryNeedsALS(form.category);
    $("#auto-fac-note").textContent = auto.length
      ? `Auto-selected for ${form.category} · ${form.severity}: ${auto.join(", ")} — you can add or remove any facility.`
      : `No facility is auto-selected for ${form.category} · ${form.severity} — tick any that the patient needs.`;
    $("#als-note-text").innerHTML = needALS
      ? `<b>ALS ambulance required</b> — an Advanced Life Support unit is preferred; using a BLS unit adds a +${esc(meta.thresholds.alsMismatchPenaltyMin)} min penalty to its score.`
      : `BLS or ALS ambulance can be used — the nearest Available unit with the lowest score is preferred.`;
  }
  function categoryNeedsALS(category) {
    return meta.alsRequiredCategories.includes(category);
  }

  function syncFacilityUI() {
    container.querySelectorAll('#fac-grid input[name="facility"]').forEach((cb) => {
      cb.checked = form.facilities.includes(cb.value);
    });
  }

  function applyAutoFacilities() {
    form.facilities = autoFacilitiesFor(form.category, form.severity);
    syncFacilityUI();
    updateAutoNote();
  }

  function nearestAreaName(lat, lng) {
    let best = null;
    let bestDist = Infinity;
    for (const a of meta.areas) {
      const d = (a.lat - lat) ** 2 + (a.lng - lng) ** 2;
      if (d < bestDist) { bestDist = d; best = a; }
    }
    return best ? best.name : "";
  }

  function updateCoordsLine() {
    const el = $("#coords-line");
    if (form.lat === null || form.lng === null) {
      el.textContent = "No location selected yet.";
      return;
    }
    el.innerHTML = `${icon("pin", 13)} Lat <span class="mono">${form.lat.toFixed(5)}</span> Lng <span class="mono">${form.lng.toFixed(5)}</span> · Area: <b>${esc(form.area || "—")}</b>`;
  }

  /**
   * Sets the patient location from an area, a map click or geolocation.
   */
  function setLocation(lat, lng, areaName, { fromMap = false, fromArea = false } = {}) {
    form.lat = round6(lat);
    form.lng = round6(lng);
    form.area = areaName || nearestAreaName(form.lat, form.lng);
    const areaSelect = $("#f-area");
    areaSelect.value = meta.areas.some((a) => a.name === form.area) ? form.area : "";
    pickMap.setMarker("patient", form.lat, form.lng, {
      iconOptions: { kind: "patient", label: "P", selected: true, title: `Patient location${form.area ? ` — ${form.area}` : ""}` },
      zIndexOffset: 500,
    });
    if (fromMap) pickMap.map.setView([form.lat, form.lng], Math.max(pickMap.map.getZoom(), 13));
    if (fromArea) pickMap.map.setView([form.lat, form.lng], 13);
    setFieldError("location");
    updateCoordsLine();
    invalidateResult();
  }

  function invalidateResult() {
    if (recommendation) toast("Form changed — run the recommendation again.", "info", 2200);
    recommendation = null;
    resultEmergency = null;
    selectedAmbulanceId = null;
    selectedHospitalId = null;
    recMap.clear();
    if (form.lat !== null) {
      recMap.setMarker("patient", form.lat, form.lng, {
        iconOptions: { kind: "patient", label: "P", selected: true, title: "Patient location" },
        zIndexOffset: 500,
      });
      recMap.map.setView([form.lat, form.lng], 12);
      $("#map-note").textContent = "Patient location set — run the recommendation";
    } else {
      $("#map-note").textContent = "Choose a location to see the patient pin";
    }
    renderResults();
  }

  function renderResultsPlaceholder() {
    resultsEl.innerHTML = `
      <div class="card">
        <div class="empty">
          <div class="e-ico">🧭</div>
          <strong>No recommendation yet</strong>
          <span>Fill the emergency form on the left (or click <b>Try sample</b>) and press <b>Get Recommendations</b>.<br/>
          The best ambulance, the best hospital, the total time to treatment and the engine time will appear here.</span>
        </div>
      </div>`;
  }

  /* ------------------------- Map: recommendation -------------------------- */
  function updateRecMap() {
    if (!recommendation) return;
    const rec = recommendation;
    recMap.clear();
    const patient = resultEmergency ? { lat: resultEmergency.lat, lng: resultEmergency.lng } : { lat: form.lat, lng: form.lng };
    const points = [patient];

    recMap.setMarker("patient", patient.lat, patient.lng, {
      iconOptions: { kind: "patient", label: "P", selected: true, title: `Patient${resultEmergency?.area ? ` — ${resultEmergency.area}` : ""}` },
      zIndexOffset: 800,
    });

    // Ambulances (top 3)
    rec.ambulances.recommendations.forEach((r, i) => {
      const selected = r.ambulance.id === selectedAmbulanceId;
      recMap.setMarker(`amb-${r.ambulance.id}`, r.ambulance.lat, r.ambulance.lng, {
        iconOptions: { kind: "ambulance", label: `A${i + 1}`, selected, alt: !selected, title: `${r.ambulance.vehicle_number} (${r.ambulance.type}) — ETA ${r.etaMin} min` },
        zIndexOffset: selected ? 700 : 100,
      });
      points.push({ lat: r.ambulance.lat, lng: r.ambulance.lng });
    });

    // Hospitals (full matches, or partial matches when no full match exists)
    const hospList = rec.hospitals.noFullMatch ? rec.hospitals.partialMatches : rec.hospitals.fullMatches;
    const hospPrefix = rec.hospitals.noFullMatch ? "Hp" : "H";
    hospList.forEach((r, i) => {
      const selected = r.hospital.id === selectedHospitalId;
      recMap.setMarker(`hosp-${r.hospital.id}`, r.hospital.lat, r.hospital.lng, {
        iconOptions: { kind: "hospital", label: `${hospPrefix}${i + 1}`, selected, alt: !selected, title: `${r.hospital.name} — ETA ${r.etaMin} min` },
        zIndexOffset: selected ? 700 : 100,
      });
      points.push({ lat: r.hospital.lat, lng: r.hospital.lng });
    });

    // Routes for the selected ambulance + selected hospital
    const selAmb = rec.ambulances.recommendations.find((r) => r.ambulance.id === selectedAmbulanceId);
    const selHosp = hospList.find((r) => r.hospital.id === selectedHospitalId);
    if (selAmb && selAmb.geometry) {
      recMap.setLine("line-amb", selAmb.geometry, { color: MAP_COLORS.toPatient, weight: 5, opacity: 0.9 });
    }
    if (selHosp && selHosp.geometry) {
      recMap.setLine("line-hosp", selHosp.geometry, { color: MAP_COLORS.toHospital, weight: 5, opacity: 0.9, dashArray: "9 7" });
      points.push(...selHosp.geometry);
    }
    if (selAmb && selAmb.geometry) points.push(...selAmb.geometry);
    recMap.fitPoints(points, { padding: [40, 40], maxZoom: 14 });

    const sourceLabel = rec.routingSource === "osrm" ? "OSRM road routing" : rec.routingSource === "fallback" ? "Haversine × 1.3 fallback" : "Mixed routing";
    $("#map-note").innerHTML = `${selAmb ? `<b>${esc(selAmb.ambulance.vehicle_number)}</b> → patient` : "Select an ambulance"} · ${selHosp ? `<b>${esc(selHosp.hospital.name)}</b>` : "select a hospital"} · <span class="badge outline">${esc(sourceLabel)}</span>`;
  }

  /* --------------------------- Render results ----------------------------- */
  function ambulanceCard(r, index) {
    const a = r.ambulance;
    const selected = a.id === selectedAmbulanceId;
    const penalty = r.penaltyMin > 0
      ? `<span class="badge amber">BLS mismatch: +${esc(r.penaltyMin)} min penalty</span>`
      : "";
    return `
      <label class="rec-card ${selected ? "selected" : ""}" data-amb-card="${a.id}">
        <input type="radio" name="amb-pick" value="${a.id}" ${selected ? "checked" : ""} />
        <span class="rec-rank">${index + 1}</span>
        <span class="rec-main">
          <span class="rec-title">${esc(a.vehicle_number)} ${typeBadge(a.type)} ${index === 0 ? '<span class="badge red">Best match</span>' : ""} ${penalty}</span>
          <span class="rec-sub">Driver: ${esc(a.driver_name)} · ${esc(a.driver_phone)} · Status: ${esc(a.status)}</span>
          <span class="rec-metrics">
            <span class="rec-metric">Ambulance ETA<b>${fmtNum(r.etaMin)} min</b></span>
            <span class="rec-metric">Distance<b>${fmtNum(r.distanceKm)} km</b></span>
            <span class="rec-metric">Score (ETA + penalty)<b>${fmtNum(r.score)}</b></span>
          </span>
          <span class="rec-reason"><b>Why recommended:</b> ${esc(r.reason)}</span>
        </span>
        <span class="rec-side"><span class="rec-score">${fmtNum(r.score)}<small>score</small></span></span>
      </label>`;
  }

  function hospitalCard(r, index, { partial = false, required = [] } = {}) {
    const h = r.hospital;
    const selected = h.id === selectedHospitalId;
    const missing = partial ? r.missing || [] : [];
    const tags = required.map((f) => {
      const ok = h.facilities.includes(f);
      return `<span class="tag ${ok ? "" : "missing"}" title="${ok ? "Facility available" : "Facility not available"}">${ok ? "✓" : "✕"} ${esc(f)}</span>`;
    }).join("");
    const extraMissing = missing.filter((m) => !required.includes(m) && m !== "ICU bed" && m !== "No beds available");
    extraMissing.forEach((m) => { tags += `<span class="tag missing">✕ ${esc(m)}</span>`; });
    const penalty = r.penaltyMin > 0 ? `<span class="badge amber">Low beds: +${esc(r.penaltyMin)} min penalty</span>` : "";
    return `
      <label class="rec-card hosp ${selected ? "selected" : ""} ${partial ? "partial" : ""}" data-hosp-card="${h.id}">
        <input type="radio" name="hosp-pick" value="${h.id}" ${selected ? "checked" : ""} />
        <span class="rec-rank">${index + 1}</span>
        <span class="rec-main">
          <span class="rec-title">${esc(h.name)} ${index === 0 ? `<span class="badge ${partial ? "amber" : "blue"}">${partial ? "Best partial match" : "Best match"}</span>` : ""} ${penalty}</span>
          <span class="rec-sub">${esc(h.area)} · ${esc(h.phone || "")}</span>
          <span class="rec-metrics">
            <span class="rec-metric">Hospital ETA<b>${fmtNum(r.etaMin)} min</b></span>
            <span class="rec-metric">Distance<b>${fmtNum(r.distanceKm)} km</b></span>
            <span class="rec-metric">Free beds<b>${esc(h.available_beds)} / ${esc(h.total_beds)}</b></span>
            <span class="rec-metric">ICU free<b>${esc(h.icu_available)} / ${esc(h.icu_total)}</b></span>
            <span class="rec-metric">Score<b>${fmtNum(r.score)}</b></span>
          </span>
          <span class="rec-tags">${tags}${missing.includes("ICU bed") ? '<span class="tag missing">✕ ICU bed</span>' : ""}${missing.includes("No beds available") ? '<span class="tag missing">✕ No beds available</span>' : ""}</span>
          <span class="rec-reason"><b>${partial ? "Why this partial match:" : "Why recommended:"}</b> ${esc(r.reason)}</span>
        </span>
        <span class="rec-side"><span class="rec-score">${fmtNum(r.score)}<small>score</small></span></span>
      </label>`;
  }

  function renderResults() {
    if (!recommendation) {
      renderResultsPlaceholder();
      return;
    }
    const rec = recommendation;
    const amb = rec.ambulances;
    const hosp = rec.hospitals;
    const required = rec.facilitiesRequired || [];
    const bestAmb = rec.bestAmbulance;
    const bestHosp = rec.bestHospital;
    const bestPartial = rec.bestPartialHospital;
    const noFullMatch = hosp.noFullMatch;

    const selAmb = amb.recommendations.find((r) => r.ambulance.id === selectedAmbulanceId) || null;
    const selHosp = (noFullMatch ? hosp.partialMatches : hosp.fullMatches).find((r) => r.hospital.id === selectedHospitalId) || null;
    const totalTime = rec.totalTimeMin;
    const sourceLabel = rec.routingSource === "osrm" ? "OSRM (live road routing)" : rec.routingSource === "fallback" ? "Haversine × 1.3 fallback (offline)" : rec.routingSource === "mixed" ? "Mixed (OSRM + fallback)" : "—";

    const warningsHtml = (rec.warnings || []).map((w) => `
      <div class="banner ${/^No hospital meets/i.test(w) ? "danger" : "warning"}">
        <span class="b-ico">⚠</span><span><strong>Warning:</strong> ${esc(w)}</span>
      </div>`).join("");

    const summaryHtml = `
      <div class="rec-summary">
        <div class="rs-item">
          <div class="rs-label">Total time to treatment</div>
          <div class="rs-value">${totalTime !== null ? `${fmtNum(totalTime)} <small>min</small>` : "—"}</div>
          <div class="tiny muted">${totalTime !== null ? "ambulance ETA + hospital ETA" : "needs a full hospital match"}</div>
        </div>
        <div class="rs-item">
          <div class="rs-label">Best ambulance ETA</div>
          <div class="rs-value">${bestAmb ? `${fmtNum(bestAmb.etaMin)} <small>min</small>` : "—"}</div>
          <div class="tiny muted">${bestAmb ? `${esc(bestAmb.ambulance.vehicle_number)} · ${esc(bestAmb.ambulance.type)}` : "no Available ambulance"}</div>
        </div>
        <div class="rs-item">
          <div class="rs-label">Best hospital ETA</div>
          <div class="rs-value">${bestHosp ? `${fmtNum(bestHosp.etaMin)} <small>min</small>` : bestPartial ? `${fmtNum(bestPartial.etaMin)} <small>min*</small>` : "—"}</div>
          <div class="tiny muted">${bestHosp ? esc(bestHosp.hospital.name) : bestPartial ? `partial: ${esc(bestPartial.hospital.name)}` : "no hospital available"}</div>
        </div>
        <div class="rs-item">
          <div class="rs-label">Engine time</div>
          <div class="rs-value">${fmtNum(rec.engineTimeMs, 0)} <small>ms</small></div>
          <div class="tiny muted">${esc(sourceLabel)}</div>
        </div>
      </div>`;

    const ambHtml = amb.recommendations.length
      ? amb.recommendations.map((r, i) => ambulanceCard(r, i)).join("")
      : `<div class="empty"><div class="e-ico">🚑</div><strong>No Available ambulance right now</strong><span>All ambulances are On Duty or Offline. Free a unit (or complete/cancel an active dispatch) and try again.</span></div>`;

    const hospListHtml = noFullMatch
      ? (hosp.partialMatches.length
          ? hosp.partialMatches.map((r, i) => hospitalCard(r, i, { partial: true, required })).join("")
          : `<div class="empty"><div class="e-ico">🏥</div><strong>No hospitals registered</strong><span>Ask the admin to add hospitals before dispatching.</span></div>`)
      : hosp.fullMatches.map((r, i) => hospitalCard(r, i, { required })).join("");

    const confirmDisabled = !selAmb || !selHosp;
    const confirmText = selAmb && selHosp
      ? `<b>${esc(selAmb.ambulance.vehicle_number)}</b> (ETA ${fmtNum(selAmb.etaMin)} min) → <b>${esc(selHosp.hospital.name)}</b> (ETA ${fmtNum(selHosp.etaMin)} min)${totalTime !== null ? ` · Total <b>${fmtNum(totalTime)} min</b>` : ""}`
      : "Select one ambulance and one hospital from the cards above to continue.";

    resultsEl.innerHTML = `
      <div class="stack">
        ${warningsHtml}

        <div class="card">
          <div class="card-head">
            <h2><span class="ico navy">🏆</span> Recommendation Summary</h2>
            <span class="badge outline">Engine: ${fmtNum(rec.engineTimeMs, 0)} ms</span>
          </div>
          <div class="card-body">
            ${summaryHtml}
            <div class="small muted">
              Need: ${required.length ? required.map((f) => `<b>${esc(f)}</b>`).join(", ") : "no specific facility (bed required)"}
              · ICU needed: <b>${rec.icuNeeded ? "Yes" : "No"}</b>
              · ALS required: <b>${rec.requiresALS ? "Yes" : "No"}</b>
              · Available ambulances considered: <b>${esc(amb.eligibleCount)}</b> of ${esc(amb.totalFleet)}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2><span class="ico">🚑</span> Recommended Ambulances <span class="badge outline">Top ${amb.recommendations.length}</span></h2>
            <span class="small muted">Only Available units · click a card to select</span>
          </div>
          <div class="card-body"><div class="rec-list" id="amb-list">${ambHtml}</div></div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2><span class="ico navy">🏥</span> ${noFullMatch ? "Best Partial Hospital Matches" : "Recommended Hospitals"} <span class="badge outline">Top ${noFullMatch ? hosp.partialMatches.length : hosp.fullMatches.length}</span></h2>
            <span class="small muted">${noFullMatch ? "No hospital meets every requirement" : "All required facilities + free beds"}</span>
          </div>
          <div class="card-body">
            ${noFullMatch ? `<div class="banner danger mb-2"><span class="b-ico">⚠</span><span><strong>No full match:</strong> no hospital offers every required facility with a free bed${rec.icuNeeded ? " and ICU bed" : ""}. The best partial matches are listed with what they are missing — confirm the override in the next step if you still want to dispatch there (bed and ICU availability are still enforced).</span></div>` : ""}
            <div class="rec-list" id="hosp-list">${hospListHtml}</div>
          </div>
        </div>

        <div class="confirm-bar">
          <div class="cb-text">${confirmText}</div>
          <button type="button" class="btn btn-primary btn-lg" id="confirm-dispatch-btn" ${confirmDisabled ? "disabled" : ""}>
            ${icon("navigation", 17)} Confirm Dispatch
          </button>
        </div>
      </div>`;

    updateRecMap();
  }

  /* --------------------------- Confirm dispatch --------------------------- */
  function openConfirmModal() {
    if (!recommendation || !resultEmergency) return;
    const rec = recommendation;
    const amb = rec.ambulances.recommendations.find((r) => r.ambulance.id === selectedAmbulanceId);
    const isPartial = rec.hospitals.noFullMatch;
    const hospList = isPartial ? rec.hospitals.partialMatches : rec.hospitals.fullMatches;
    const hosp = hospList.find((r) => r.hospital.id === selectedHospitalId);
    if (!amb || !hosp) {
      toast("Please select an ambulance and a hospital first.", "warning");
      return;
    }
    const missing = isPartial ? (hosp.missing || []) : [];
    const emergency = resultEmergency;
    const totalTime = rec.totalTimeMin;

    const modal = openModal({
      title: isPartial ? "Confirm dispatch (partial match)" : "Confirm dispatch",
      sub: "This will mark the ambulance On Duty and reserve one bed" + (rec.icuNeeded ? " + one ICU bed" : "") + " at the hospital.",
      body: `
        <div class="stack">
          ${isPartial ? `<div class="banner warning"><span class="b-ico">⚠</span><span><strong>Partial match:</strong> ${esc(hosp.hospital.name)} is missing <b>${esc(missing.join(", "))}</b>. Dispatch there only if this is clinically acceptable.</span></div>` : `<div class="banner success"><span class="b-ico">✓</span><span><strong>Full match:</strong> ${esc(hosp.hospital.name)} offers all required facilities and has free beds.</span></div>`}
          <dl class="kv">
            <dt>Patient</dt><dd>${esc(emergency.patientName)} · ${esc(emergency.patientPhone)}</dd>
            <dt>Emergency</dt><dd>${esc(emergency.category)} · ${esc(emergency.severity)}</dd>
            <dt>Location</dt><dd>${esc(emergency.area || "Custom pin")} (${Number(emergency.lat).toFixed(4)}, ${Number(emergency.lng).toFixed(4)})</dd>
            <dt>Facilities needed</dt><dd>${emergency.facilities.length ? esc(emergency.facilities.join(", ")) : "None specified"}</dd>
            <dt>Traffic</dt><dd>${esc(emergency.traffic)}</dd>
            <dt>Ambulance</dt><dd>${esc(amb.ambulance.vehicle_number)} · ${esc(amb.ambulance.type)} · ETA ${fmtNum(amb.etaMin)} min</dd>
            <dt>Hospital</dt><dd>${esc(hosp.hospital.name)}, ${esc(hosp.hospital.area)} · ETA ${fmtNum(hosp.etaMin)} min</dd>
            <dt>Total time</dt><dd>${totalTime !== null ? `${fmtNum(totalTime)} min` : "— (no full match)"}</dd>
          </dl>
          ${isPartial ? `<label class="check"><input type="checkbox" id="override-partial" /> <span>I understand that <b>${esc(missing.join(", "))}</b> ${missing.length === 1 ? "is" : "are"} not available at this hospital and still want to dispatch there.</span></label>` : ""}
          <div class="banner danger inline-alert" id="confirm-alert"><span class="b-ico">⚠</span><span id="confirm-alert-text"></span></div>
          <p class="small muted">Live tracking simulation starts immediately at ≈${esc(meta.simSpeedFactor)}× speed. You can cancel an active dispatch from the tracking page.</p>
        </div>`,
      footer: `
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="button" class="btn btn-primary" id="modal-confirm-btn">${icon("check", 16)} ${isPartial ? "Dispatch anyway" : "Confirm Dispatch"}</button>`,
    });

    const confirmBtn = modal.el.querySelector("#modal-confirm-btn");
    const overrideBox = modal.el.querySelector("#override-partial");
    const modalAlert = modal.el.querySelector("#confirm-alert");
    const modalAlertText = modal.el.querySelector("#confirm-alert-text");

    if (isPartial && overrideBox) {
      confirmBtn.disabled = true;
      overrideBox.addEventListener("change", () => { confirmBtn.disabled = !overrideBox.checked; });
    }

    confirmBtn.addEventListener("click", async () => {
      if (isPartial && overrideBox && !overrideBox.checked) return;
      confirmBtn.disabled = true;
      const original = confirmBtn.innerHTML;
      confirmBtn.innerHTML = '<span class="spinner" style="border-top-color:#fff"></span> Confirming…';
      modalAlert.classList.remove("show");
      try {
        const payload = {
          patientName: emergency.patientName,
          patientPhone: emergency.patientPhone,
          area: emergency.area || "",
          category: emergency.category,
          severity: emergency.severity,
          lat: emergency.lat,
          lng: emergency.lng,
          facilities: emergency.facilities,
          traffic: emergency.traffic,
          ambulanceId: amb.ambulance.id,
          hospitalId: hosp.hospital.id,
          overridePartial: isPartial,
        };
        const data = await api.post("/api/dispatches", payload);
        modal.close();
        toast(`Dispatch ${data.dispatch.code} confirmed — tracking started.`, "success");
        ctx.navigate(`#/track/${data.dispatch.id}`);
      } catch (error) {
        modalAlertText.textContent = error.message || "Could not confirm the dispatch.";
        modalAlert.classList.add("show");
        confirmBtn.disabled = isPartial && overrideBox ? !overrideBox.checked : false;
        confirmBtn.innerHTML = original;
      }
    });
  }

  /* ---------------------------- Form events ------------------------------- */
  function readForm() {
    form.patientName = $("#f-name").value.trim();
    form.patientPhone = $("#f-phone").value.replace(/\s+/g, "");
    form.category = $("#f-category").value;
    form.traffic = $("#f-traffic").value;
    const sev = container.querySelector('input[name="severity"]:checked');
    form.severity = sev ? sev.value : form.severity;
    form.facilities = [...container.querySelectorAll('#fac-grid input[name="facility"]:checked')].map((cb) => cb.value);
  }

  function validate() {
    clearErrors();
    hideAlert();
    const errors = [];
    if (form.patientName.length < 2 || form.patientName.length > 80) {
      setFieldError("patientName", "Enter the patient's name (2–80 characters).");
      errors.push("patient name");
    }
    if (!/^[6-9]\d{9}$/.test(form.patientPhone)) {
      setFieldError("patientPhone", "Enter a valid 10-digit Indian mobile number (starting 6–9).");
      errors.push("phone number");
    }
    if (form.lat === null || form.lng === null) {
      setFieldError("location", "Select an area, click on the map or use your current location.");
      errors.push("location");
    }
    if (!meta.categories.includes(form.category)) { setFieldError("category", "Select a category."); errors.push("category"); }
    if (!meta.severities.includes(form.severity)) { setFieldError("severity", "Select a severity."); errors.push("severity"); }
    if (!meta.trafficLevels.includes(form.traffic)) { setFieldError("traffic", "Select a traffic level."); errors.push("traffic"); }
    if (errors.length) {
      showAlert(`Please fix the following: ${errors.join(", ")}.`);
      return false;
    }
    return true;
  }

  $("#f-name").addEventListener("input", () => { setFieldError("patientName"); invalidateResult(); });
  $("#f-phone").addEventListener("input", () => { setFieldError("patientPhone"); invalidateResult(); });
  $("#f-category").addEventListener("change", () => {
    readForm();
    applyAutoFacilities();
    invalidateResult();
  });
  $("#f-traffic").addEventListener("change", () => { readForm(); invalidateResult(); });
  $("#severity-seg").addEventListener("change", () => {
    readForm();
    applyAutoFacilities();
    invalidateResult();
  });
  $("#traffic-seg").addEventListener("change", () => {
    const checked = container.querySelector('input[name="traffic"]:checked');
    if (checked) { $("#f-traffic").value = checked.value; form.traffic = checked.value; }
    invalidateResult();
  });
  $("#f-area").addEventListener("change", (e) => {
    const area = meta.areas.find((a) => a.name === e.target.value);
    if (!area) return;
    setLocation(area.lat, area.lng, area.name, { fromArea: true });
  });
  $("#fac-grid").addEventListener("change", () => { readForm(); invalidateResult(); });
  $("#reset-fac-btn").addEventListener("click", () => {
    readForm();
    applyAutoFacilities();
    invalidateResult();
  });
  $("#geo-btn").addEventListener("click", () => {
    if (!navigator.geolocation) {
      toast("Geolocation is not supported by this browser. Click on the map instead.", "warning");
      return;
    }
    const btn = $("#geo-btn");
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Locating…';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        btn.disabled = false;
        btn.innerHTML = original;
        setLocation(pos.coords.latitude, pos.coords.longitude, null, { fromMap: true, fromArea: true });
        toast(`Location detected — nearest area: ${form.area}.`, "success");
      },
      (err) => {
        btn.disabled = false;
        btn.innerHTML = original;
        const reason = err && err.code === 1 ? "permission was denied" : "location is unavailable";
        toast(`Could not get your location (${reason}). Pick an area or click on the map instead.`, "warning", 5200);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  });

  // Sample emergency quick-fill (cycles through 3 examples)
  $("#sample-btn").addEventListener("click", () => {
    const sample = SAMPLE_ROTATION[sampleIndex % SAMPLE_ROTATION.length];
    sampleIndex += 1;
    const area = meta.areas.find((a) => a.name === sample.areaName) || {
      name: sample.areaName, lat: meta.bengaluruCenter.lat, lng: meta.bengaluruCenter.lng,
    };
    $("#f-name").value = sample.patientName;
    $("#f-phone").value = sample.patientPhone;
    $("#f-category").value = sample.category;
    $("#f-traffic").value = sample.traffic;
    form.severity = sample.severity;
    container.querySelectorAll('input[name="severity"]').forEach((r) => { r.checked = r.value === sample.severity; });
    container.querySelectorAll('input[name="traffic"]').forEach((r) => { r.checked = r.value === sample.traffic; });
    clearErrors();
    hideAlert();
    applyAutoFacilities();
    setLocation(area.lat, area.lng, area.name, { fromArea: true });
    toast(`Sample filled: ${sample.category} (${sample.severity}) at ${sample.areaName}. Press "Get Recommendations".`, "info", 3200);
  });

  formEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    readForm();
    if (!validate()) {
      showAlert(alertTextEl.textContent);
      return;
    }
    submitting = true;
    const btn = $("#recommend-btn");
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner" style="border-top-color:#fff"></span> Running both engines…';
    hideAlert();
    try {
      const payload = {
        patientName: form.patientName,
        patientPhone: form.patientPhone,
        area: form.area,
        category: form.category,
        severity: form.severity,
        lat: form.lat,
        lng: form.lng,
        facilities: form.facilities,
        traffic: form.traffic,
      };
      const data = await api.post("/api/emergencies/recommend", payload);
      if (destroyed) return;
      recommendation = data.recommendation;
      resultEmergency = data.emergency;
      const rec = recommendation;
      selectedAmbulanceId = rec.bestAmbulance ? rec.bestAmbulance.ambulance.id : (rec.ambulances.recommendations[0]?.ambulance.id ?? null);
      selectedHospitalId = rec.bestHospital
        ? rec.bestHospital.hospital.id
        : (rec.bestPartialHospital ? rec.bestPartialHospital.hospital.id : null);
      renderResults();

      if (rec.warnings && rec.warnings.length) toast(rec.warnings[0], "warning", 6000);
      else toast(`Recommendation ready in ${fmtNum(rec.engineTimeMs, 0)} ms.`, "success", 2600);

      if (window.innerWidth < 1080) resultsEl.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      if (destroyed) return;
      if (error.fields) {
        Object.entries(error.fields).forEach(([field, message]) => {
          if (field === "lat" || field === "lng") setFieldError("location", message);
          else setFieldError(field, message);
        });
      }
      showAlert(error.message || "Recommendation failed. Please try again.");
    } finally {
      submitting = false;
      if (!destroyed) {
        btn.disabled = false;
        btn.innerHTML = original;
      }
    }
  });

  // Delegated events for recommendation cards & confirm button
  resultsEl.addEventListener("change", (event) => {
    const target = event.target;
    if (target.name === "amb-pick") {
      selectedAmbulanceId = Number(target.value);
      renderResults();
    } else if (target.name === "hosp-pick") {
      selectedHospitalId = Number(target.value);
      renderResults();
    }
  });
  resultsEl.addEventListener("click", (event) => {
    if (event.target.closest("#confirm-dispatch-btn")) openConfirmModal();
  });

  /* ------------------------------ Initial -------------------------------- */
  updateAutoNote();
  updateCoordsLine();
  renderResultsPlaceholder();

  return () => {
    destroyed = true;
    if (pickMap) pickMap.destroy();
    if (recMap) recMap.destroy();
  };
}
