/**
 * pages/hospitals.js
 *   - renderHospitals(container, ctx): hospital cards for every role.
 *       admin          -> add, full edit, delete
 *       hospital staff -> update ONLY their own hospital's available beds, ICU beds and facilities
 *       dispatcher     -> read-only
 *   - renderHospitalDashboard(container, ctx): inline bed/facility editor for hospital staff.
 */
import { api } from "../api.js";
import {
  esc, icon, toast, openModal, confirmDialog, fmtNum, fmtDateTime, loadingBox,
} from "../ui.js";

/* ------------------------------ Shared bits ------------------------------ */

function facilitiesHtml(selected = [], name = "facility", disabled = false) {
  return selected.map((f) => `<span class="tag">${esc(f)}</span>`).join(" ") || '<span class="small muted">No facilities listed</span>';
}

function facilityChecksHtml(all, selected, disabled = false) {
  return all.map((f) => `
    <label class="fac-pill">
      <input type="checkbox" name="h-facility" value="${esc(f)}" ${selected.includes(f) ? "checked" : ""} ${disabled ? "disabled" : ""} />
      <span>${esc(f)}</span>
    </label>`).join("");
}

function occupancyClass(pct) {
  if (pct >= 90) return "";
  if (pct >= 70) return "blue";
  return "green";
}

function meterRow(label, available, total) {
  const used = Math.max(0, total - available);
  const pct = total > 0 ? Math.round((used / total) * 100) : 0;
  return `
    <div class="meter-row">
      <div class="mr-top"><span>${esc(label)}</span><span><b>${esc(available)}</b> / ${esc(total)} free · ${pct}% occupied</span></div>
      <div class="progress thin ${occupancyClass(pct)}"><i style="width:${pct}%"></i></div>
    </div>`;
}

/* --------------------- Staff limited-edit modal (shared) ------------------ */

export function openStaffEditModal(hospital, onSaved) {
  const modal = openModal({
    title: `Update ${hospital.name}`,
    sub: "Hospital staff can edit only their own hospital's available beds, ICU beds and facilities.",
    body: `
      <div class="banner danger inline-alert" id="staff-alert"><span class="b-ico">⚠</span><span id="staff-alert-text"></span></div>
      <div class="banner info mb-2"><span class="b-ico">ℹ</span><span>Capacity limits: <b>${esc(hospital.total_beds)}</b> total beds · <b>${esc(hospital.icu_total)}</b> total ICU beds. Name, location, phone and totals are managed by the admin.</span></div>
      <form id="staff-form" class="stack" novalidate>
        <div class="form-grid">
          <div class="field">
            <label for="s-beds">Available general beds</label>
            <input type="number" id="s-beds" min="0" max="${esc(hospital.total_beds)}" step="1" value="${esc(hospital.available_beds)}" />
            <span class="hint">0 – ${esc(hospital.total_beds)}</span>
            <span class="err" id="err-available_beds"></span>
          </div>
          <div class="field">
            <label for="s-icu">Available ICU beds</label>
            <input type="number" id="s-icu" min="0" max="${esc(hospital.icu_total)}" step="1" value="${esc(hospital.icu_available)}" />
            <span class="hint">0 – ${esc(hospital.icu_total)}</span>
            <span class="err" id="err-icu_available"></span>
          </div>
        </div>
        <div class="field">
          <span class="field-label">Facilities offered</span>
          <div class="fac-grid" id="s-facilities"></div>
          <span class="hint">Unticking a facility removes this hospital from recommendations that need it.</span>
          <span class="err" id="err-facilities"></span>
        </div>
      </form>`,
    footer: `
      <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
      <button type="button" class="btn btn-primary" id="staff-save-btn">${icon("check", 16)} Save changes</button>`,
  });

  modal.el.querySelector("#s-facilities").innerHTML = facilityChecksHtml(
    ["ICU", "Trauma", "Cardiology", "Neurology", "Burns", "Maternity", "Pediatrics"],
    hospital.facilities
  );

  const saveBtn = modal.el.querySelector("#staff-save-btn");
  const alertEl = modal.el.querySelector("#staff-alert");

  saveBtn.addEventListener("click", async () => {
    modal.el.querySelectorAll(".err").forEach((e) => { e.textContent = ""; });
    alertEl.classList.remove("show");
    const bedsRaw = modal.el.querySelector("#s-beds").value;
    const icuRaw = modal.el.querySelector("#s-icu").value;
    const facilities = [...modal.el.querySelectorAll('#s-facilities input[name="h-facility"]:checked')].map((cb) => cb.value);
    const payload = { available_beds: bedsRaw === "" ? null : Number(bedsRaw), icu_available: icuRaw === "" ? null : Number(icuRaw), facilities };

    let hasError = false;
    if (!Number.isInteger(payload.available_beds) || payload.available_beds < 0 || payload.available_beds > hospital.total_beds) {
      modal.el.querySelector("#err-available_beds").textContent = `Enter a whole number between 0 and ${hospital.total_beds}.`;
      hasError = true;
    }
    if (!Number.isInteger(payload.icu_available) || payload.icu_available < 0 || payload.icu_available > hospital.icu_total) {
      modal.el.querySelector("#err-icu_available").textContent = `Enter a whole number between 0 and ${hospital.icu_total}.`;
      hasError = true;
    }
    if (hasError) return;

    saveBtn.disabled = true;
    const original = saveBtn.innerHTML;
    saveBtn.innerHTML = '<span class="spinner" style="border-top-color:#fff"></span> Saving…';
    try {
      const data = await api.put(`/api/hospitals/${hospital.id}`, payload);
      modal.close();
      toast(`${data.hospital.name} updated — recommendations and analytics now use the new values.`, "success");
      if (onSaved) onSaved(data.hospital);
    } catch (error) {
      if (error.fields) Object.entries(error.fields).forEach(([f, m]) => { const el = modal.el.querySelector(`#err-${f}`); if (el) el.textContent = m; });
      modal.el.querySelector("#staff-alert-text").textContent = error.message || "Could not save changes.";
      alertEl.classList.add("show");
      saveBtn.disabled = false;
      saveBtn.innerHTML = original;
    }
  });
}

/* ============================ HOSPITALS PAGE ============================= */

export async function renderHospitals(container, ctx) {
  const { user, meta } = ctx;
  const isAdmin = user.role === "admin";
  const isStaff = user.role === "hospital";
  let hospitals = [];
  let destroyed = false;

  container.innerHTML = `
    <div class="page-head">
      <div>
        <p>${isAdmin
          ? "Manage the hospital network: capacity, ICU beds and the facilities each hospital offers. The recommendation engine uses these live values as hard filters."
          : isStaff
            ? "You can update the available beds, ICU beds and facilities of your own hospital. Other hospitals are read-only."
            : "Live hospital capacity and facilities. The recommendation engine filters by required facilities, free beds and ICU beds."}</p>
      </div>
      ${isAdmin ? `<div class="ph-actions"><button type="button" class="btn btn-primary" id="add-hosp-btn">${icon("plus", 16)} Add Hospital</button></div>` : ""}
    </div>
    <div class="grid grid-4 mb-3" id="hosp-stats"></div>
    <div id="hosp-grid-wrap">
      <div class="hosp-grid" id="hosp-grid"></div>
    </div>`;

  const $ = (sel) => container.querySelector(sel);

  function renderStats() {
    const totalBeds = hospitals.reduce((s, h) => s + h.total_beds, 0);
    const availBeds = hospitals.reduce((s, h) => s + h.available_beds, 0);
    const icuTotal = hospitals.reduce((s, h) => s + h.icu_total, 0);
    const icuAvail = hospitals.reduce((s, h) => s + h.icu_available, 0);
    const low = hospitals.filter((h) => h.available_beds <= 5).length;
    $("#hosp-stats").innerHTML = `
      <div class="card stat-card"><div class="stat-top"><span class="stat-label">Hospitals</span><span class="stat-ico blue">${icon("hospital", 18)}</span></div><div class="stat-value">${hospitals.length}</div><div class="stat-sub">In the recommendation network</div></div>
      <div class="card stat-card"><div class="stat-top"><span class="stat-label">Free general beds</span><span class="stat-ico green">${icon("bed", 18)}</span></div><div class="stat-value">${availBeds} <small>/ ${totalBeds}</small></div><div class="stat-sub">${totalBeds ? Math.round(((totalBeds - availBeds) / totalBeds) * 100) : 0}% occupied across all hospitals</div></div>
      <div class="card stat-card"><div class="stat-top"><span class="stat-label">Free ICU beds</span><span class="stat-ico red">${icon("heart", 18)}</span></div><div class="stat-value">${icuAvail} <small>/ ${icuTotal}</small></div><div class="stat-sub">Needed when ICU is a required facility</div></div>
      <div class="card stat-card"><div class="stat-top"><span class="stat-label">Low-bed hospitals</span><span class="stat-ico amber">${icon("alert", 18)}</span></div><div class="stat-value">${low}</div><div class="stat-sub">≤ 5 free beds (get a +6 min score penalty)</div></div>`;
  }

  function cardHtml(h) {
    const own = isStaff && Number(user.hospital_id) === Number(h.id);
    const canEditOwn = own;
    return `
      <div class="card hosp-card" data-hosp="${h.id}">
        <div class="hc-head">
          <div class="hc-ico">🏥</div>
          <div class="grow">
            <div class="hc-title">${esc(h.name)}</div>
            <div class="hc-sub">${esc(h.area)} · ${esc(h.phone)}</div>
            <div class="tiny muted mono mt-1">${fmtNum(h.lat, 4)}, ${fmtNum(h.lng, 4)}</div>
          </div>
          ${own ? '<span class="badge green">Your hospital</span>' : ""}
        </div>
        <div class="hc-body">
          ${meterRow("General beds", h.available_beds, h.total_beds)}
          ${meterRow("ICU beds", h.icu_available, h.icu_total)}
          <div>
            <div class="field-label mb-1">Facilities</div>
            <div class="row" style="gap:5px">${facilitiesHtml(h.facilities)}</div>
          </div>
        </div>
        <div class="hc-foot">
          ${isAdmin ? `
            <button type="button" class="btn btn-danger btn-icon btn-sm" data-delete="${h.id}" title="Delete hospital" aria-label="Delete ${esc(h.name)}">${icon("trash", 15)}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-edit="${h.id}">${icon("edit", 14)} Edit hospital</button>` : ""}
          ${canEditOwn ? `<button type="button" class="btn btn-primary btn-sm" data-staff-edit="${h.id}">${icon("edit", 14)} Update beds &amp; facilities</button>` : ""}
          ${isStaff && !own ? '<span class="small muted">Read-only (other hospital)</span>' : ""}
        </div>
      </div>`;
  }

  function renderGrid() {
    const grid = $("#hosp-grid");
    if (!hospitals.length) {
      grid.innerHTML = `<div class="card"><div class="empty"><div class="e-ico">🏥</div><strong>No hospitals registered</strong><span>${isAdmin ? "Click “Add Hospital” to register the first one." : "Ask the administrator to add hospitals."}</span></div></div>`;
      return;
    }
    grid.innerHTML = hospitals.map(cardHtml).join("");
  }

  async function load() {
    try {
      const data = await api.get("/api/hospitals");
      if (destroyed) return;
      hospitals = data.hospitals;
      renderStats();
      renderGrid();
    } catch (error) {
      if (destroyed || error.status === 401) return;
      $("#hosp-grid-wrap").innerHTML = `<div class="card"><div class="empty"><div class="e-ico">⚠️</div><strong>Could not load hospitals</strong><span>${esc(error.message)}</span><button type="button" class="btn btn-ghost btn-sm mt-1" id="retry-btn">Try again</button></div></div>`;
      $("#retry-btn")?.addEventListener("click", () => { $("#hosp-grid-wrap").innerHTML = '<div class="hosp-grid" id="hosp-grid"></div>'; load(); });
    }
  }

  function openAdminForm(existing = null) {
    const isEdit = Boolean(existing);
    const h = existing || {
      name: "", area: "", phone: "", lat: 12.9716, lng: 77.5946,
      total_beds: 200, available_beds: 100, icu_total: 40, icu_available: 15, facilities: ["ICU", "Trauma"],
    };

    const modal = openModal({
      title: isEdit ? `Edit ${h.name}` : "Add Hospital",
      sub: isEdit ? "Update capacity, location or facilities." : "Register a new hospital in the network.",
      wide: true,
      body: `
        <div class="banner danger inline-alert" id="hosp-alert"><span class="b-ico">⚠</span><span id="hosp-alert-text"></span></div>
        <form id="hosp-form" class="form-grid" novalidate>
          <div class="field span-2">
            <label for="h-name">Hospital name</label>
            <input type="text" id="h-name" maxlength="120" placeholder="e.g. City General Hospital" value="${esc(h.name)}" />
            <span class="err" id="err-name"></span>
          </div>
          <div class="field">
            <label for="h-area">Area</label>
            <input type="text" id="h-area" maxlength="60" placeholder="e.g. Indiranagar" value="${esc(h.area)}" />
            <span class="err" id="err-area"></span>
          </div>
          <div class="field">
            <label for="h-phone">Phone</label>
            <input type="tel" id="h-phone" maxlength="15" placeholder="080XXXXXXXX" value="${esc(h.phone)}" />
            <span class="err" id="err-phone"></span>
          </div>
          <div class="field">
            <label for="h-lat">Latitude</label>
            <input type="number" id="h-lat" step="0.0001" min="-90" max="90" value="${esc(h.lat)}" />
            <span class="err" id="err-lat"></span>
          </div>
          <div class="field">
            <label for="h-lng">Longitude</label>
            <input type="number" id="h-lng" step="0.0001" min="-180" max="180" value="${esc(h.lng)}" />
            <span class="err" id="err-lng"></span>
          </div>
          <div class="field">
            <label for="h-total">Total general beds</label>
            <input type="number" id="h-total" min="1" step="1" value="${esc(h.total_beds)}" />
            <span class="err" id="err-total_beds"></span>
          </div>
          <div class="field">
            <label for="h-avail">Available general beds</label>
            <input type="number" id="h-avail" min="0" step="1" value="${esc(h.available_beds)}" />
            <span class="err" id="err-available_beds"></span>
          </div>
          <div class="field">
            <label for="h-icutotal">Total ICU beds</label>
            <input type="number" id="h-icutotal" min="0" step="1" value="${esc(h.icu_total)}" />
            <span class="err" id="err-icu_total"></span>
          </div>
          <div class="field">
            <label for="h-icuavail">Available ICU beds</label>
            <input type="number" id="h-icuavail" min="0" step="1" value="${esc(h.icu_available)}" />
            <span class="err" id="err-icu_available"></span>
          </div>
          <div class="field span-2">
            <span class="field-label">Facilities offered</span>
            <div class="fac-grid" id="h-facilities">${facilityChecksHtml(meta.facilities, h.facilities)}</div>
            <span class="err" id="err-facilities"></span>
          </div>
        </form>`,
      footer: `
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="button" class="btn btn-primary" id="hosp-save-btn">${icon("check", 16)} ${isEdit ? "Save changes" : "Add hospital"}</button>`,
    });

    const alertEl = modal.el.querySelector("#hosp-alert");
    const alertText = modal.el.querySelector("#hosp-alert-text");
    const saveBtn = modal.el.querySelector("#hosp-save-btn");

    async function save() {
      modal.el.querySelectorAll(".err").forEach((e) => { e.textContent = ""; });
      alertEl.classList.remove("show");
      const num = (id) => {
        const v = modal.el.querySelector(id).value;
        return v === "" ? null : Number(v);
      };
      const payload = {
        name: modal.el.querySelector("#h-name").value.trim(),
        area: modal.el.querySelector("#h-area").value.trim(),
        phone: modal.el.querySelector("#h-phone").value.trim(),
        lat: num("#h-lat"),
        lng: num("#h-lng"),
        total_beds: num("#h-total"),
        available_beds: num("#h-avail"),
        icu_total: num("#h-icutotal"),
        icu_available: num("#h-icuavail"),
        facilities: [...modal.el.querySelectorAll('#h-facilities input[name="h-facility"]:checked')].map((cb) => cb.value),
      };

      let hasError = false;
      const fail = (field, msg) => { const el = modal.el.querySelector(`#err-${field}`); if (el) el.textContent = msg; hasError = true; };
      if (payload.name.length < 2) fail("name", "Enter the hospital name.");
      if (payload.area.length < 2) fail("area", "Enter the area.");
      if (!/^[0-9+\- ]{8,15}$/.test(payload.phone)) fail("phone", "Enter a valid phone number (8–15 digits).");
      if (!Number.isFinite(payload.lat) || payload.lat < -90 || payload.lat > 90) fail("lat", "Latitude must be between -90 and 90.");
      if (!Number.isFinite(payload.lng) || payload.lng < -180 || payload.lng > 180) fail("lng", "Longitude must be between -180 and 180.");
      if (!Number.isInteger(payload.total_beds) || payload.total_beds < 1) fail("total_beds", "Total beds must be at least 1.");
      if (!Number.isInteger(payload.available_beds) || payload.available_beds < 0) fail("available_beds", "Must be 0 or more.");
      else if (Number.isInteger(payload.total_beds) && payload.available_beds > payload.total_beds) fail("available_beds", "Cannot be more than total beds.");
      if (!Number.isInteger(payload.icu_total) || payload.icu_total < 0) fail("icu_total", "Must be 0 or more.");
      if (!Number.isInteger(payload.icu_available) || payload.icu_available < 0) fail("icu_available", "Must be 0 or more.");
      else if (Number.isInteger(payload.icu_total) && payload.icu_available > payload.icu_total) fail("icu_available", "Cannot be more than total ICU beds.");
      if (hasError) return;

      saveBtn.disabled = true;
      const original = saveBtn.innerHTML;
      saveBtn.innerHTML = '<span class="spinner" style="border-top-color:#fff"></span> Saving…';
      try {
        if (isEdit) await api.put(`/api/hospitals/${h.id}`, payload);
        else await api.post("/api/hospitals", payload);
        modal.close();
        toast(isEdit ? `${payload.name} updated.` : `${payload.name} added to the hospital network.`, "success");
        await load();
      } catch (error) {
        if (error.fields) Object.entries(error.fields).forEach(([f, m]) => { const el = modal.el.querySelector(`#err-${f}`); if (el) el.textContent = m; });
        alertText.textContent = error.message || "Could not save the hospital.";
        alertEl.classList.add("show");
        saveBtn.disabled = false;
        saveBtn.innerHTML = original;
      }
    }
    saveBtn.addEventListener("click", save);
    modal.el.querySelector("#hosp-form").addEventListener("submit", (e) => { e.preventDefault(); save(); });
  }

  // Delegated on the persistent wrapper so it survives reloads / retries.
  $("#hosp-grid-wrap").addEventListener("click", async (event) => {
    const editBtn = event.target.closest("[data-edit]");
    const deleteBtn = event.target.closest("[data-delete]");
    const staffBtn = event.target.closest("[data-staff-edit]");
    if (editBtn) {
      const h = hospitals.find((x) => x.id === Number(editBtn.dataset.edit));
      if (h) openAdminForm(h);
    } else if (staffBtn) {
      const h = hospitals.find((x) => x.id === Number(staffBtn.dataset.staffEdit));
      if (h) openStaffEditModal(h, () => load());
    } else if (deleteBtn) {
      const h = hospitals.find((x) => x.id === Number(deleteBtn.dataset.delete));
      if (!h) return;
      const ok = await confirmDialog({
        title: "Delete hospital?",
        message: `Delete <b>${esc(h.name)}</b> permanently? Hospitals that appear in dispatch history or have staff accounts linked cannot be deleted.`,
        confirmText: "Delete hospital",
        danger: true,
        iconName: "trash",
      });
      if (!ok) return;
      try {
        await api.del(`/api/hospitals/${h.id}`);
        toast(`${h.name} deleted.`, "success");
        await load();
      } catch (error) {
        toast(error.message, "error", 6500);
      }
    }
  });

  if (isAdmin) $("#add-hosp-btn").addEventListener("click", () => openAdminForm(null));

  await load();
  return () => { destroyed = true; };
}

/* ======================= HOSPITAL STAFF DASHBOARD ======================== */

export async function renderHospitalDashboard(container, ctx) {
  const { user, meta } = ctx;
  let hospital = null;
  let destroyed = false;

  if (!user.hospital_id) {
    container.innerHTML = `<div class="card"><div class="empty"><div class="e-ico">🏥</div><strong>No hospital linked to your account</strong><span>Ask the administrator to link your user account to a hospital.</span></div></div>`;
    return undefined;
  }

  loadingBox(container, "Loading your hospital…");

  async function load() {
    try {
      const data = await api.get(`/api/hospitals/${user.hospital_id}`);
      if (destroyed) return;
      hospital = data.hospital;
      render();
    } catch (error) {
      if (destroyed || error.status === 401) return;
      container.innerHTML = `<div class="card"><div class="empty"><div class="e-ico">⚠️</div><strong>Could not load your hospital</strong><span>${esc(error.message)}</span><button type="button" class="btn btn-ghost btn-sm mt-1" id="retry-btn">Try again</button></div></div>`;
      container.querySelector("#retry-btn")?.addEventListener("click", () => { loadingBox(container, "Loading your hospital…"); load(); });
    }
  }

  function render() {
    const h = hospital;
    container.innerHTML = `
      <div class="page-head">
        <div>
          <p>Welcome, <b>${esc(user.name)}</b>. Keep your hospital's bed and ICU availability up to date — the dispatch engine filters hospitals by these live numbers, so accurate updates directly help patients reach the right hospital faster.</p>
        </div>
        <div class="ph-actions">
          <a class="btn btn-ghost" href="#/hospitals">${icon("hospital", 15)} All hospitals</a>
        </div>
      </div>

      <div class="grid grid-4 mb-3">
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">General beds free</span><span class="stat-ico green">${icon("bed", 18)}</span></div><div class="stat-value">${esc(h.available_beds)} <small>/ ${esc(h.total_beds)}</small></div><div class="stat-sub">${h.total_beds ? Math.round(((h.total_beds - h.available_beds) / h.total_beds) * 100) : 0}% occupied</div></div>
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">ICU beds free</span><span class="stat-ico red">${icon("heart", 18)}</span></div><div class="stat-value">${esc(h.icu_available)} <small>/ ${esc(h.icu_total)}</small></div><div class="stat-sub">${h.icu_total ? Math.round(((h.icu_total - h.icu_available) / h.icu_total) * 100) : 0}% occupied</div></div>
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">Facilities offered</span><span class="stat-ico blue">${icon("checkCircle", 18)}</span></div><div class="stat-value">${h.facilities.length} <small>/ ${meta.facilities.length}</small></div><div class="stat-sub">${esc(h.facilities.join(", ") || "None")}</div></div>
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">Last updated</span><span class="stat-ico amber">${icon("clock", 18)}</span></div><div class="stat-value" style="font-size:1.05rem">${esc(fmtDateTime(h.updated_at))}</div><div class="stat-sub">Bed reservations change this automatically</div></div>
      </div>

      <div class="grid grid-2" style="align-items:start">
        <div class="card">
          <div class="card-head">
            <h2><span class="ico">🏥</span> ${esc(h.name)}</h2>
            <span class="badge green">Your hospital</span>
          </div>
          <div class="card-body stack">
            <dl class="kv">
              <dt>Area</dt><dd>${esc(h.area)}</dd>
              <dt>Phone</dt><dd>${esc(h.phone)}</dd>
              <dt>Location</dt><dd class="mono">${fmtNum(h.lat, 4)}, ${fmtNum(h.lng, 4)}</dd>
              <dt>Total beds</dt><dd>${esc(h.total_beds)}</dd>
              <dt>Total ICU beds</dt><dd>${esc(h.icu_total)}</dd>
            </dl>
            <div>
              ${meterRow("General beds", h.available_beds, h.total_beds)}
              <div class="mt-2">${meterRow("ICU beds", h.icu_available, h.icu_total)}</div>
            </div>
            <div>
              <div class="field-label mb-1">Facilities</div>
              <div class="row" style="gap:5px">${facilitiesHtml(h.facilities)}</div>
            </div>
            <div class="banner info"><span class="b-ico">ℹ</span><span>When a dispatcher confirms a dispatch to your hospital, one general bed (and one ICU bed if ICU is required) is reserved automatically. Cancelled dispatches release the bed again. Completed transports keep the bed consumed.</span></div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2><span class="ico green">${icon("edit", 16)}</span> Update beds &amp; facilities</h2>
            <span class="small muted">Only your hospital</span>
          </div>
          <div class="card-body">
            <div class="banner danger inline-alert" id="hd-alert"><span class="b-ico">⚠</span><span id="hd-alert-text"></span></div>
            <form id="hd-form" class="stack" novalidate>
              <div class="form-grid">
                <div class="field">
                  <label for="hd-beds">Available general beds</label>
                  <input type="number" id="hd-beds" min="0" max="${esc(h.total_beds)}" step="1" value="${esc(h.available_beds)}" />
                  <span class="hint">Between 0 and ${esc(h.total_beds)}</span>
                  <span class="err" id="err-available_beds"></span>
                </div>
                <div class="field">
                  <label for="hd-icu">Available ICU beds</label>
                  <input type="number" id="hd-icu" min="0" max="${esc(h.icu_total)}" step="1" value="${esc(h.icu_available)}" />
                  <span class="hint">Between 0 and ${esc(h.icu_total)}</span>
                  <span class="err" id="err-icu_available"></span>
                </div>
              </div>
              <div class="field">
                <span class="field-label">Facilities offered</span>
                <div class="fac-grid" id="hd-facilities">${facilityChecksHtml(meta.facilities, h.facilities)}</div>
                <span class="err" id="err-facilities"></span>
              </div>
              <button type="submit" class="btn btn-primary btn-lg" id="hd-save-btn">${icon("check", 17)} Save changes</button>
              <p class="small muted">Changes apply immediately to new recommendations. Dispatches already in progress are not affected.</p>
            </form>
          </div>
        </div>
      </div>`;

    const $ = (sel) => container.querySelector(sel);

    $("#hd-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      container.querySelectorAll(".err").forEach((e) => { e.textContent = ""; });
      const alertEl = $("#hd-alert");
      alertEl.classList.remove("show");
      const bedsRaw = $("#hd-beds").value;
      const icuRaw = $("#hd-icu").value;
      const payload = {
        available_beds: bedsRaw === "" ? null : Number(bedsRaw),
        icu_available: icuRaw === "" ? null : Number(icuRaw),
        facilities: [...container.querySelectorAll('#hd-facilities input[name="h-facility"]:checked')].map((cb) => cb.value),
      };
      let hasError = false;
      if (!Number.isInteger(payload.available_beds) || payload.available_beds < 0 || payload.available_beds > hospital.total_beds) {
        $("#err-available_beds").textContent = `Enter a whole number between 0 and ${hospital.total_beds}.`;
        hasError = true;
      }
      if (!Number.isInteger(payload.icu_available) || payload.icu_available < 0 || payload.icu_available > hospital.icu_total) {
        $("#err-icu_available").textContent = `Enter a whole number between 0 and ${hospital.icu_total}.`;
        hasError = true;
      }
      if (hasError) return;

      const btn = $("#hd-save-btn");
      const original = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner" style="border-top-color:#fff"></span> Saving…';
      try {
        const data = await api.put(`/api/hospitals/${hospital.id}`, payload);
        if (destroyed) return;
        hospital = data.hospital;
        toast("Hospital availability updated — recommendations now use the new values.", "success");
        render();
      } catch (error) {
        if (destroyed) return;
        if (error.fields) Object.entries(error.fields).forEach(([f, m]) => { const el = container.querySelector(`#err-${f}`); if (el) el.textContent = m; });
        $("#hd-alert-text").textContent = error.message || "Could not save changes.";
        $("#hd-alert").classList.add("show");
        btn.disabled = false;
        btn.innerHTML = original;
      }
    });
  }

  await load();
  return () => { destroyed = true; };
}
