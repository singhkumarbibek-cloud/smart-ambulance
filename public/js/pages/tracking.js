/**
 * pages/tracking.js — Live Tracking page (#/track/:id).
 *
 * Polls GET /api/dispatches/:id every ~700 ms. The backend simulator moves the
 * ambulance along its stored route at ≈20× speed and updates the status:
 *   Dispatched -> Reached Patient -> Going to Hospital -> Completed
 * When the dispatch completes, the ambulance becomes Available at the hospital.
 */
import { api } from "../api.js";
import {
  esc, icon, toast, openModal, confirmDialog, statusBadge, typeBadge,
  fmtNum, fmtDateTime, fmtTime, fmtSeconds, loadingBox, errorBox,
} from "../ui.js";
import { MapView, MAP_COLORS } from "../maps.js";

const STEPS = [
  { key: "Dispatched", label: "Dispatched", hint: "Ambulance is on the way to the patient", ts: "dispatchedAt" },
  { key: "Reached Patient", label: "Reached Patient", hint: "Ambulance has reached the patient", ts: "reachedAt" },
  { key: "Going to Hospital", label: "Going to Hospital", hint: "Transporting the patient to the hospital", ts: "hospitalDepartAt" },
  { key: "Completed", label: "Completed", hint: "Patient handed over — ambulance is Available again", ts: "completedAt" },
];

export async function renderTracking(container, ctx) {
  const id = Number(ctx.params[0]);
  let dispatch = null;
  let map = null;
  let timer = null;
  let destroyed = false;
  let liveMoving = null;
  let lastStatus = null;
  let pollErrors = 0;

  loadingBox(container, "Loading dispatch…");

  try {
    const data = await api.get(`/api/dispatches/${id}`);
    dispatch = data.dispatch;
  } catch (error) {
    if (destroyed) return undefined;
    errorBox(container, error.message || "Dispatch not found.", () => ctx.navigate(`#/track/${id}`));
    container.insertAdjacentHTML("beforeend", `<div class="center mt-2"><a class="btn btn-ghost" href="#/dashboard">${icon("arrowLeft", 15)} Back to Dispatch Console</a></div>`);
    return undefined;
  }
  if (destroyed) return undefined;

  /* ------------------------------- Markup -------------------------------- */
  container.innerHTML = `
    <div class="flex-between mb-3 flex-wrap">
      <div class="row">
        <a class="btn btn-ghost btn-sm" href="#/dashboard">${icon("arrowLeft", 15)} Dispatch Console</a>
        <h2 class="mono" style="font-size:1.1rem">${esc(dispatch.code)}</h2>
        <span id="head-status"></span>
      </div>
      <span class="small muted">Created ${esc(fmtDateTime(dispatch.timestamps.createdAt))}</span>
    </div>

    <div class="track-grid">
      <div class="stack">
        <div class="card track-map-card">
          <div class="track-livebar">
            <span class="pulse" id="pulse"></span>
            <strong id="live-label" style="font-size:0.9rem">Live simulation</strong>
            <span class="badge outline" id="sim-badge">≈${esc(dispatch.sim.speedFactor)}× speed</span>
            <span class="grow"></span>
            <span class="small muted" id="progress-label">0%</span>
          </div>
          <div class="map-box" id="track-map"></div>
          <div style="padding:12px 16px;border-top:1px solid var(--border)">
            <div class="progress"><i id="track-progress" style="width:0%"></i></div>
            <div class="flex-between mt-1">
              <span class="tiny muted">Ambulance → Patient → Hospital (simulated time)</span>
              <span class="tiny muted mono" id="eta-left"></span>
            </div>
          </div>
        </div>
        <div id="banner-slot"></div>
      </div>

      <div class="stack">
        <div class="card">
          <div class="card-head">
            <h2><span class="ico">🛰️</span> Dispatch Status</h2>
            <span id="status-badge"></span>
          </div>
          <div class="card-body"><div class="stepper" id="stepper"></div></div>
          <div class="card-foot row" id="track-actions"></div>
        </div>
        <div class="card">
          <div class="card-head"><h3><span class="ico navy">📋</span> Dispatch Details</h3></div>
          <div class="card-body"><dl class="kv" id="detail-kv"></dl></div>
        </div>
      </div>
    </div>`;

  const $ = (sel) => container.querySelector(sel);

  /* -------------------------------- Map ---------------------------------- */
  const patient = dispatch.location;
  const routeAmb = dispatch.route?.ambulance || [];
  const routeHosp = dispatch.route?.hospital || [];
  map = new MapView($("#track-map"), { center: patient, zoom: 12 });
  map.fitPoints([...routeAmb, ...routeHosp, patient], { padding: [44, 44], maxZoom: 14 });

  map.setMarker("patient", patient.lat, patient.lng, {
    iconOptions: { kind: "patient", label: "P", selected: true, title: `Patient — ${dispatch.patient.name}` },
    zIndexOffset: 600,
  });
  map.setMarker("hospital", dispatch.route?.hospital?.length ? routeHosp[routeHosp.length - 1].lat : patient.lat, dispatch.route?.hospital?.length ? routeHosp[routeHosp.length - 1].lng : patient.lng, {
    iconOptions: { kind: "hospital", label: "H", selected: true, title: dispatch.hospital.name },
    zIndexOffset: 550,
  });
  map.setLine("to-patient", routeAmb, { color: MAP_COLORS.toPatient, weight: 5, opacity: 0.85 });
  map.setLine("to-hospital", routeHosp, { color: MAP_COLORS.toHospital, weight: 5, opacity: 0.85, dashArray: "9 7" });

  // Legend overlay
  const legend = document.createElement("div");
  legend.className = "map-legend";
  legend.innerHTML = `
    <span><i style="background:${MAP_COLORS.patient}"></i>Patient</span>
    <span><i style="background:${MAP_COLORS.ambulance}"></i>Ambulance (live)</span>
    <span><i style="background:${MAP_COLORS.hospital}"></i>Hospital</span>
    <span><i style="background:${MAP_COLORS.toPatient}"></i>To patient</span>
    <span><i style="background:${MAP_COLORS.toHospital}"></i>To hospital</span>`;
  $("#track-map").appendChild(legend);

  /* ---------------------------- Update helpers --------------------------- */
  function estimateRemainingSec(d) {
    if (!d.isActive) return 0;
    const f = d.sim.speedFactor || 20;
    const minPhase = ctx.meta?.minPhaseRealSec ?? 8;
    const boarding = ctx.meta?.boardingRealSec ?? 3;
    const toPatient = Math.max((d.etas.ambulanceMin * 60) / f, minPhase);
    const toHospital = Math.max((d.etas.hospitalMin * 60) / f, minPhase);
    const total = toPatient + boarding + toHospital;
    const elapsed = (Date.now() - Date.parse(d.timestamps.dispatchedAt)) / 1000;
    return Math.max(0, total - elapsed);
  }

  function stepperHtml(d) {
    if (d.status === "Cancelled") {
      return `
        <div class="step cancelled">
          <div class="s-dot">✕</div>
          <div><div class="s-title">Dispatch Cancelled</div><div class="s-time">${esc(fmtDateTime(d.timestamps.cancelledAt))}</div></div>
        </div>`;
    }
    const currentIndex = STEPS.findIndex((s) => s.key === d.status);
    return STEPS.map((step, i) => {
      let cls = "pending";
      if (currentIndex >= 0) {
        if (i < currentIndex || d.status === "Completed") cls = "done";
        else if (i === currentIndex) cls = "current";
      }
      const ts = d.timestamps[step.ts];
      const iconChar = cls === "done" ? "✓" : i + 1;
      let timeText;
      if (cls === "done" || (step.key === "Completed" && d.status === "Completed")) timeText = fmtDateTime(ts || d.timestamps.completedAt);
      else if (cls === "current") {
        if (step.key === "Dispatched") timeText = `Started ${fmtTime(d.timestamps.dispatchedAt)} — heading to the patient`;
        else if (step.key === "Reached Patient") timeText = `Reached at ${fmtTime(d.timestamps.reachedAt || new Date().toISOString())} — boarding the patient`;
        else timeText = `Left the patient at ${fmtTime(d.timestamps.hospitalDepartAt || new Date().toISOString())} — en route to ${d.hospital.name}`;
      } else timeText = step.hint;
      return `
        <div class="step ${cls}">
          <div class="s-dot">${iconChar}</div>
          <div>
            <div class="s-title">${esc(step.label)}</div>
            <div class="s-time">${esc(timeText)}</div>
          </div>
        </div>`;
    }).join("");
  }

  function detailsHtml(d) {
    const facilities = d.facilities.length
      ? d.facilities.map((f) => `<span class="tag">${esc(f)}</span>`).join(" ")
      : '<span class="muted">None specified</span>';
    const source = d.routingSource === "osrm" ? "OSRM road routing" : d.routingSource === "fallback" ? "Haversine × 1.3 fallback" : d.routingSource;
    return `
      <dt>Patient</dt><dd>${esc(d.patient.name)}<br/><span class="muted" style="font-weight:500">${esc(d.patient.phone)}</span></dd>
      <dt>Location</dt><dd>${esc(d.patient.area || "Custom pin")}<br/><span class="mono muted">${Number(d.location.lat).toFixed(4)}, ${Number(d.location.lng).toFixed(4)}</span></dd>
      <dt>Emergency</dt><dd>${esc(d.category)} · ${esc(d.severity)}</dd>
      <dt>Facilities</dt><dd>${facilities}</dd>
      <dt>Traffic</dt><dd>${esc(d.traffic)}</dd>
      <dt>Ambulance</dt><dd>${esc(d.ambulance.vehicle_number)} ${typeBadge(d.ambulance.type)}<br/><span class="muted" style="font-weight:500">${esc(d.ambulance.driver_name)} · ${esc(d.ambulance.driver_phone)}</span></dd>
      <dt>Hospital</dt><dd>${esc(d.hospital.name)}<br/><span class="muted" style="font-weight:500">${esc(d.hospital.area)}</span></dd>
      <dt>Ambulance ETA</dt><dd>${fmtNum(d.etas.ambulanceMin)} min · ${fmtNum(d.distances.ambulanceKm)} km</dd>
      <dt>Hospital ETA</dt><dd>${fmtNum(d.etas.hospitalMin)} min · ${fmtNum(d.distances.hospitalKm)} km</dd>
      <dt>Total time</dt><dd>${fmtNum(d.etas.totalMin)} min</dd>
      <dt>Engine time</dt><dd>${fmtNum(d.engineTimeMs, 0)} ms · ${esc(source)}</dd>
      <dt>Live position</dt><dd class="mono">${Number(d.sim.current.lat).toFixed(4)}, ${Number(d.sim.current.lng).toFixed(4)}</dd>`;
  }

  function actionsHtml(d) {
    if (d.isActive) {
      return `<button type="button" class="btn btn-danger" id="cancel-btn">${icon("xCircle", 16)} Cancel Dispatch</button>
              <a class="btn btn-ghost" href="#/history">${icon("history", 15)} View History</a>
              <span class="small muted" style="flex:1;min-width:120px">Bed${d.icuNeeded ? " + ICU bed" : ""} reserved at ${esc(d.hospital.name)}.</span>`;
    }
    return `<a class="btn btn-primary" href="#/dashboard">${icon("plus", 16)} New Emergency</a>
            <a class="btn btn-ghost" href="#/history">${icon("history", 15)} View History</a>`;
  }

  function bannerHtml(d) {
    if (d.status === "Completed") {
      return `<div class="banner success"><span class="b-ico">✓</span><span><strong>Dispatch completed.</strong> Patient ${esc(d.patient.name)} was transported to ${esc(d.hospital.name)}. Ambulance <b>${esc(d.ambulance.vehicle_number)}</b> is now <b>Available</b> at the hospital and can be dispatched again.</span></div>`;
    }
    if (d.status === "Cancelled") {
      return `<div class="banner warning"><span class="b-ico">⚠</span><span><strong>Dispatch cancelled.</strong> The reserved bed${d.icuNeeded ? " and ICU bed were" : " was"} released and <b>${esc(d.ambulance.vehicle_number)}</b> is Available again.</span></div>`;
    }
    return `<div class="banner info"><span class="b-ico">ℹ</span><span><strong>Live simulation:</strong> the marker moves along the route at ≈${esc(d.sim.speedFactor)}× real-time speed. In a real deployment this page would show GPS positions from the ambulance.</span></div>`;
  }

  function applyDispatch(d) {
    dispatch = d;
    const active = d.isActive;
    const statusChanged = lastStatus !== d.status;
    lastStatus = d.status;

    // Header & status badges
    $("#head-status").innerHTML = statusBadge(d.status);
    $("#status-badge").innerHTML = statusBadge(d.status);
    $("#stepper").innerHTML = stepperHtml(d);
    $("#detail-kv").innerHTML = detailsHtml(d);
    $("#banner-slot").innerHTML = bannerHtml(d);

    // Live bar + progress
    const pulse = $("#pulse");
    const label = $("#live-label");
    const progress = $("#track-progress");
    const pct = Math.round((d.sim.progress || 0) * 100);
    $("#progress-label").textContent = `${pct}%`;
    progress.style.width = `${pct}%`;
    const barWrap = progress.parentElement;
    barWrap.classList.toggle("green", d.status === "Completed");

    if (d.status === "Completed") {
      pulse.classList.add("off");
      label.textContent = "Simulation complete";
      $("#sim-badge").textContent = "Completed";
      $("#eta-left").textContent = `Finished ${fmtTime(d.timestamps.completedAt)}`;
    } else if (d.status === "Cancelled") {
      pulse.classList.add("off");
      label.textContent = "Dispatch cancelled";
      $("#sim-badge").textContent = "Cancelled";
      barWrap.classList.add("green");
      $("#eta-left").textContent = `Cancelled ${fmtTime(d.timestamps.cancelledAt)}`;
    } else {
      pulse.classList.remove("off");
      label.textContent = "Live simulation";
      $("#sim-badge").textContent = `≈${d.sim.speedFactor}× speed`;
      $("#eta-left").textContent = `≈ ${fmtSeconds(estimateRemainingSec(d))} left (simulated)`;
    }

    // Actions only need a refresh when the active/inactive state changes.
    const actionsEl = $("#track-actions");
    if (actionsEl.dataset.active !== String(active) || statusChanged) {
      actionsEl.dataset.active = String(active);
      actionsEl.innerHTML = actionsHtml(d);
      const cancelBtn = actionsEl.querySelector("#cancel-btn");
      if (cancelBtn) cancelBtn.addEventListener("click", onCancel);
    }

    // Moving marker
    const cur = d.sim.current;
    const moving = active;
    if (liveMoving !== moving) {
      liveMoving = moving;
      map.setMarker("live", cur.lat, cur.lng, {
        iconOptions: { kind: "ambulance", label: "A", selected: active, moving: active, title: `${d.ambulance.vehicle_number} (live position)` },
        zIndexOffset: 900,
      });
    } else {
      map.setMarker("live", cur.lat, cur.lng);
    }
  }

  async function onCancel() {
    const ok = await confirmDialog({
      title: "Cancel this dispatch?",
      message: `This stops the simulation for <b>${esc(dispatch.code)}</b>. The reserved bed${dispatch.icuNeeded ? " and ICU bed" : ""} at <b>${esc(dispatch.hospital.name)}</b> will be released and ambulance <b>${esc(dispatch.ambulance.vehicle_number)}</b> becomes Available again.`,
      confirmText: "Cancel Dispatch",
      cancelText: "Keep Dispatch",
      danger: true,
      iconName: "xCircle",
    });
    if (!ok || destroyed) return;
    try {
      const data = await api.post(`/api/dispatches/${dispatch.id}/cancel`, {});
      stopPolling();
      applyDispatch(data.dispatch);
      toast(`${dispatch.code} cancelled — bed released and ambulance is Available.`, "success");
    } catch (error) {
      toast(error.message || "Could not cancel the dispatch.", "error");
    }
  }

  function stopPolling() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  async function poll() {
    if (destroyed || !timer) return;
    try {
      const data = await api.get(`/api/dispatches/${id}`);
      if (destroyed) return;
      pollErrors = 0;
      applyDispatch(data.dispatch);
      if (!data.dispatch.isActive) {
        stopPolling();
        if (data.dispatch.status === "Completed") toast(`${data.dispatch.code} completed — ambulance is Available again.`, "success", 5000);
      }
    } catch (error) {
      pollErrors += 1;
      if (pollErrors === 1) toast("Connection hiccup while updating live tracking — retrying…", "warning", 3000);
      if (error.status === 404) stopPolling();
    }
  }

  applyDispatch(dispatch);
  if (dispatch.isActive) {
    timer = setInterval(poll, 700);
    // Fetch once right away so the marker reflects the true server time.
    poll();
  }

  return () => {
    destroyed = true;
    stopPolling();
    if (map) map.destroy();
  };
}
