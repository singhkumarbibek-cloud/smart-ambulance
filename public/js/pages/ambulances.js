/**
 * pages/ambulances.js — Ambulance Fleet.
 *   - Everyone signed in can view the fleet.
 *   - Admin can add, edit, delete and toggle Available <-> Offline.
 *   - "On Duty" is controlled only by the dispatch lifecycle.
 */
import { api } from "../api.js";
import {
  esc, icon, toast, openModal, confirmDialog, ambStatusBadge, typeBadge, fmtNum, loadingBox,
} from "../ui.js";

export async function renderAmbulances(container, ctx) {
  const isAdmin = ctx.user.role === "admin";
  let ambulances = [];
  let destroyed = false;

  container.innerHTML = `
    <div class="page-head">
      <div>
        <p>${isAdmin
          ? "Add or edit ambulances, move a unit between Available and Offline, and monitor which units are On Duty. On Duty is set automatically when a dispatch is confirmed and cleared when it completes."
          : "Live fleet status. Only administrators can add, edit or remove ambulances — dispatchers can see which units are currently Available for recommendation."}</p>
      </div>
      ${isAdmin ? `<div class="ph-actions"><button type="button" class="btn btn-primary" id="add-amb-btn">${icon("plus", 16)} Add Ambulance</button></div>` : ""}
    </div>
    <div class="grid grid-4 mb-3" id="amb-stats"></div>
    <div class="card">
      <div class="card-head">
        <h2><span class="ico">🚑</span> Fleet</h2>
        <span class="small muted" id="amb-count"></span>
      </div>
      <div class="table-wrap">
        <table class="data">
          <thead>
            <tr>
              <th>Vehicle</th>
              <th>Type</th>
              <th>Driver</th>
              <th>Base location</th>
              <th>Status</th>
              <th class="right">Actions</th>
            </tr>
          </thead>
          <tbody id="amb-body">
            <tr><td colspan="6"><div class="loading-box"><span class="spinner lg"></span><span>Loading fleet…</span></div></td></tr>
          </tbody>
        </table>
      </div>
    </div>`;

  const $ = (sel) => container.querySelector(sel);
  const bodyEl = $("#amb-body");

  function nearestArea(lat, lng) {
    let best = null; let bestD = Infinity;
    for (const a of ctx.meta.areas) {
      const d = (a.lat - lat) ** 2 + (a.lng - lng) ** 2;
      if (d < bestD) { bestD = d; best = a; }
    }
    return best ? best.name : "";
  }

  function renderStats() {
    const counts = { Available: 0, "On Duty": 0, Offline: 0 };
    ambulances.forEach((a) => { counts[a.status] = (counts[a.status] || 0) + 1; });
    const als = ambulances.filter((a) => a.type === "ALS").length;
    $("#amb-stats").innerHTML = `
      <div class="card stat-card"><div class="stat-top"><span class="stat-label">Total fleet</span><span class="stat-ico navy">${icon("ambulance", 18)}</span></div><div class="stat-value">${ambulances.length}</div><div class="stat-sub">${als} ALS · ${ambulances.length - als} BLS</div></div>
      <div class="card stat-card"><div class="stat-top"><span class="stat-label">Available</span><span class="stat-ico green">${icon("checkCircle", 18)}</span></div><div class="stat-value">${counts.Available}</div><div class="stat-sub">Eligible for new dispatches</div></div>
      <div class="card stat-card"><div class="stat-top"><span class="stat-label">On Duty</span><span class="stat-ico amber">${icon("navigation", 18)}</span></div><div class="stat-value">${counts["On Duty"]}</div><div class="stat-sub">Assigned to active dispatches</div></div>
      <div class="card stat-card"><div class="stat-top"><span class="stat-label">Offline</span><span class="stat-ico red">${icon("power", 18)}</span></div><div class="stat-value">${counts.Offline}</div><div class="stat-sub">Not available (maintenance / inactive)</div></div>`;
  }

  function renderTable() {
    $("#amb-count").textContent = `${ambulances.length} vehicles`;
    if (!ambulances.length) {
      bodyEl.innerHTML = `<tr><td colspan="6"><div class="empty"><div class="e-ico">🚑</div><strong>No ambulances in the fleet</strong><span>${isAdmin ? "Click “Add Ambulance” to register the first vehicle." : "Ask the administrator to add ambulances."}</span></div></td></tr>`;
      return;
    }
    bodyEl.innerHTML = ambulances.map((a) => {
      const onDuty = a.status === "On Duty";
      return `
        <tr>
          <td><span class="mono bold" style="font-size:0.9rem">${esc(a.vehicle_number)}</span><div class="tiny muted">ID #${a.id}</div></td>
          <td>${typeBadge(a.type)}<div class="tiny muted mt-1">${a.type === "ALS" ? "Advanced Life Support" : "Basic Life Support"}</div></td>
          <td><strong>${esc(a.driver_name)}</strong><div class="tiny muted">${esc(a.driver_phone)}</div></td>
          <td>${esc(nearestArea(a.lat, a.lng) || "—")}<div class="tiny muted mono">${fmtNum(a.lat, 4)}, ${fmtNum(a.lng, 4)}</div></td>
          <td>${ambStatusBadge(a.status)}</td>
          <td>
            <div class="actions">
              ${isAdmin ? `
                <button type="button" class="btn btn-ghost btn-sm" data-toggle="${a.id}" ${onDuty ? 'disabled title="On Duty is managed by the active dispatch"' : `title="Set ${onDuty ? "" : (a.status === "Available" ? "Offline" : "Available")}"`}>
                  ${icon("power", 14)} ${a.status === "Available" ? "Set Offline" : onDuty ? "On Duty" : "Set Available"}
                </button>
                <button type="button" class="btn btn-ghost btn-icon btn-sm" data-edit="${a.id}" title="Edit ambulance" aria-label="Edit ${esc(a.vehicle_number)}">${icon("edit", 15)}</button>
                <button type="button" class="btn btn-danger btn-icon btn-sm" data-delete="${a.id}" title="Delete ambulance" aria-label="Delete ${esc(a.vehicle_number)}">${icon("trash", 15)}</button>`
                : `<span class="small muted">${onDuty ? "On an active dispatch" : a.status === "Available" ? "Ready for dispatch" : "Not in service"}</span>`}
            </div>
          </td>
        </tr>`;
    }).join("");
  }

  async function load() {
    try {
      const data = await api.get("/api/ambulances");
      if (destroyed) return;
      ambulances = data.ambulances;
      renderStats();
      renderTable();
    } catch (error) {
      if (destroyed || error.status === 401) return;
      bodyEl.innerHTML = `<tr><td colspan="6"><div class="empty"><div class="e-ico">⚠️</div><strong>Could not load the fleet</strong><span>${esc(error.message)}</span><button type="button" class="btn btn-ghost btn-sm mt-1" id="retry-btn">Try again</button></div></td></tr>`;
      bodyEl.querySelector("#retry-btn")?.addEventListener("click", load);
    }
  }

  function openForm(existing = null) {
    const isEdit = Boolean(existing);
    const a = existing || {
      vehicle_number: "", type: "BLS", driver_name: "", driver_phone: "",
      lat: ctx.meta.bengaluruCenter.lat, lng: ctx.meta.bengaluruCenter.lng, status: "Available",
    };
    const onDuty = isEdit && existing.status === "On Duty";

    const modal = openModal({
      title: isEdit ? `Edit ${a.vehicle_number}` : "Add Ambulance",
      sub: isEdit ? "Update vehicle, driver or base location." : "Register a new ambulance in the fleet.",
      body: `
        <div class="banner danger inline-alert" id="amb-form-alert"><span class="b-ico">⚠</span><span id="amb-form-alert-text"></span></div>
        <form id="amb-form" class="form-grid" novalidate>
          <div class="field span-2">
            <label for="a-vehicle">Vehicle number</label>
            <input type="text" id="a-vehicle" maxlength="20" placeholder="KA-01-AB-1234" value="${esc(a.vehicle_number)}" style="text-transform:uppercase" />
            <span class="err" id="err-vehicle_number"></span>
          </div>
          <div class="field">
            <label for="a-type">Type</label>
            <select id="a-type">
              <option value="BLS" ${a.type === "BLS" ? "selected" : ""}>BLS — Basic Life Support</option>
              <option value="ALS" ${a.type === "ALS" ? "selected" : ""}>ALS — Advanced Life Support</option>
            </select>
            <span class="hint">ALS is required for Critical, Heart Attack &amp; Stroke.</span>
            <span class="err" id="err-type"></span>
          </div>
          <div class="field">
            <label for="a-status">Status</label>
            ${onDuty
              ? `<input type="text" value="On Duty (active dispatch)" readonly />`
              : `<select id="a-status">
                   <option value="Available" ${a.status === "Available" ? "selected" : ""}>Available</option>
                   <option value="Offline" ${a.status === "Offline" ? "selected" : ""}>Offline</option>
                 </select>`}
            <span class="err" id="err-status"></span>
          </div>
          <div class="field">
            <label for="a-driver">Driver name</label>
            <input type="text" id="a-driver" maxlength="60" placeholder="Full name" value="${esc(a.driver_name)}" />
            <span class="err" id="err-driver_name"></span>
          </div>
          <div class="field">
            <label for="a-phone">Driver phone</label>
            <input type="tel" id="a-phone" maxlength="14" placeholder="10-digit mobile" value="${esc(a.driver_phone)}" />
            <span class="err" id="err-driver_phone"></span>
          </div>
          <div class="field">
            <label for="a-lat">Base latitude</label>
            <input type="number" id="a-lat" step="0.0001" min="-90" max="90" value="${esc(a.lat)}" />
            <span class="err" id="err-lat"></span>
          </div>
          <div class="field">
            <label for="a-lng">Base longitude</label>
            <input type="number" id="a-lng" step="0.0001" min="-180" max="180" value="${esc(a.lng)}" />
            <span class="err" id="err-lng"></span>
          </div>
          <p class="span-2 small muted">Coordinates use the WGS-84 decimal format (e.g. Bengaluru centre ≈ 12.9716, 77.5946). The nearest area is detected automatically from these coordinates.</p>
        </form>`,
      footer: `
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="button" class="btn btn-primary" id="amb-save-btn">${icon("check", 16)} ${isEdit ? "Save changes" : "Add ambulance"}</button>`,
    });

    const formEl = modal.el.querySelector("#amb-form");
    const alertEl = modal.el.querySelector("#amb-form-alert");
    const alertText = modal.el.querySelector("#amb-form-alert-text");
    const saveBtn = modal.el.querySelector("#amb-save-btn");

    function setErr(field, msg = "") {
      const el = modal.el.querySelector(`#err-${field}`);
      if (el) el.textContent = msg;
    }

    async function save() {
      modal.el.querySelectorAll(".err").forEach((e) => { e.textContent = ""; });
      alertEl.classList.remove("show");
      const payload = {
        vehicle_number: modal.el.querySelector("#a-vehicle").value.trim().toUpperCase(),
        type: modal.el.querySelector("#a-type").value,
        driver_name: modal.el.querySelector("#a-driver").value.trim(),
        driver_phone: modal.el.querySelector("#a-phone").value.replace(/\s+/g, ""),
        lat: modal.el.querySelector("#a-lat").value,
        lng: modal.el.querySelector("#a-lng").value,
      };
      const statusSel = modal.el.querySelector("#a-status");
      if (statusSel) payload.status = statusSel.value;
      else payload.status = existing.status;

      // Quick client-side checks (the server validates everything again).
      let hasError = false;
      if (payload.vehicle_number.length < 6) { setErr("vehicle_number", "Enter a valid vehicle number."); hasError = true; }
      if (payload.driver_name.length < 2) { setErr("driver_name", "Enter the driver's name."); hasError = true; }
      if (!/^[6-9]\d{9}$/.test(payload.driver_phone)) { setErr("driver_phone", "Enter a valid 10-digit mobile number."); hasError = true; }
      if (payload.lat === "" || !Number.isFinite(Number(payload.lat))) { setErr("lat", "Enter a valid latitude."); hasError = true; }
      if (payload.lng === "" || !Number.isFinite(Number(payload.lng))) { setErr("lng", "Enter a valid longitude."); hasError = true; }
      if (hasError) return;

      saveBtn.disabled = true;
      const original = saveBtn.innerHTML;
      saveBtn.innerHTML = '<span class="spinner" style="border-top-color:#fff"></span> Saving…';
      try {
        if (isEdit) await api.put(`/api/ambulances/${a.id}`, payload);
        else await api.post("/api/ambulances", payload);
        modal.close();
        toast(isEdit ? `${payload.vehicle_number} updated.` : `${payload.vehicle_number} added to the fleet.`, "success");
        await load();
      } catch (error) {
        if (error.fields) Object.entries(error.fields).forEach(([field, msg]) => setErr(field, msg));
        alertText.textContent = error.message || "Could not save the ambulance.";
        alertEl.classList.add("show");
        saveBtn.disabled = false;
        saveBtn.innerHTML = original;
      }
    }

    saveBtn.addEventListener("click", save);
    formEl.addEventListener("submit", (e) => { e.preventDefault(); save(); });
    formEl.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } });
    setTimeout(() => modal.el.querySelector("#a-vehicle").focus(), 60);
  }

  bodyEl.addEventListener("click", async (event) => {
    const toggleBtn = event.target.closest("[data-toggle]");
    const editBtn = event.target.closest("[data-edit]");
    const deleteBtn = event.target.closest("[data-delete]");
    if (toggleBtn) {
      const amb = ambulances.find((x) => x.id === Number(toggleBtn.dataset.toggle));
      if (!amb) return;
      const nextStatus = amb.status === "Available" ? "Offline" : "Available";
      toggleBtn.disabled = true;
      try {
        await api.patch(`/api/ambulances/${amb.id}/status`, { status: nextStatus });
        toast(`${amb.vehicle_number} is now ${nextStatus}.`, "success");
        await load();
      } catch (error) {
        toast(error.message, "error");
        await load();
      }
    } else if (editBtn) {
      const amb = ambulances.find((x) => x.id === Number(editBtn.dataset.edit));
      if (amb) openForm(amb);
    } else if (deleteBtn) {
      const amb = ambulances.find((x) => x.id === Number(deleteBtn.dataset.delete));
      if (!amb) return;
      const ok = await confirmDialog({
        title: "Delete ambulance?",
        message: `Delete <b>${esc(amb.vehicle_number)}</b> (${esc(amb.type)}) permanently? This is only possible when the vehicle has no dispatch history. To keep the history, set it <b>Offline</b> instead.`,
        confirmText: "Delete ambulance",
        danger: true,
        iconName: "trash",
      });
      if (!ok) return;
      try {
        await api.del(`/api/ambulances/${amb.id}`);
        toast(`${amb.vehicle_number} deleted.`, "success");
        await load();
      } catch (error) {
        toast(error.message, "error", 6000);
      }
    }
  });

  if (isAdmin) $("#add-amb-btn").addEventListener("click", () => openForm(null));

  await load();
  return () => { destroyed = true; };
}
