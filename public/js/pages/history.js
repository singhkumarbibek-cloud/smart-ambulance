/**
 * pages/history.js — Dispatch History with search, filters (status, category,
 * date range) and CSV export. Clicking a row opens the tracking / detail page.
 */
import { api, buildQuery } from "../api.js";
import {
  esc, icon, toast, debounce, fmtNum, fmtDateTime, timeAgo, statusBadge, severityBadge, typeBadge, loadingBox,
} from "../ui.js";

const STATUSES = ["Dispatched", "Reached Patient", "Going to Hospital", "Completed", "Cancelled"];

export async function renderHistory(container, ctx) {
  const { meta } = ctx;
  const filters = { search: "", status: "", category: "", from: "", to: "" };
  let destroyed = false;
  let requestSeq = 0;
  let rows = [];

  container.innerHTML = `
    <div class="page-head">
      <div>
        <p>All confirmed dispatches — live simulations, completed transports and cancelled requests. Use the filters to narrow the list, then export exactly what you see.</p>
      </div>
      <div class="ph-actions">
        <button type="button" class="btn btn-ghost" id="refresh-btn">${icon("refresh", 15)} Refresh</button>
        <button type="button" class="btn btn-navy" id="export-btn">${icon("download", 15)} Export CSV</button>
      </div>
    </div>

    <div class="card mb-3">
      <form class="filter-bar" id="filter-form" autocomplete="off">
        <div class="field wide">
          <label for="h-search">Search</label>
          <input type="search" id="h-search" placeholder="Patient, phone, area, category, vehicle, hospital or DSP-0004" />
        </div>
        <div class="field">
          <label for="h-status">Status</label>
          <select id="h-status">
            <option value="">All statuses</option>
            ${STATUSES.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="h-category">Category</label>
          <select id="h-category">
            <option value="">All categories</option>
            ${meta.categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}
          </select>
        </div>
        <div class="field" style="flex:0 1 150px">
          <label for="h-from">From date</label>
          <input type="date" id="h-from" max="2099-12-31" />
        </div>
        <div class="field" style="flex:0 1 150px">
          <label for="h-to">To date</label>
          <input type="date" id="h-to" max="2099-12-31" />
        </div>
        <div class="fb-actions">
          <button type="submit" class="btn btn-primary">${icon("filter", 15)} Apply</button>
          <button type="button" class="btn btn-soft" id="reset-btn">Reset</button>
        </div>
      </form>
    </div>

    <div class="card">
      <div class="table-tools">
        <div class="row"><strong id="result-count" style="font-size:0.9rem">Loading…</strong><span class="badge outline" id="rows-badge"></span></div>
        <span class="small muted hide-sm">Newest first · max 500 rows · click a row to open live tracking</span>
      </div>
      <div class="table-wrap">
        <table class="data" id="history-table">
          <thead>
            <tr>
              <th>Dispatch</th>
              <th>Date &amp; time</th>
              <th>Patient</th>
              <th>Emergency</th>
              <th>Ambulance</th>
              <th>Hospital</th>
              <th class="right">Total time</th>
              <th>Status</th>
              <th class="right">Open</th>
            </tr>
          </thead>
          <tbody id="history-body">
            <tr><td colspan="9"><div class="loading-box"><span class="spinner lg"></span><span>Loading dispatches…</span></div></td></tr>
          </tbody>
        </table>
      </div>
    </div>`;

  const $ = (sel) => container.querySelector(sel);
  const bodyEl = $("#history-body");
  const countEl = $("#result-count");
  const badgeEl = $("#rows-badge");

  function currentFilters() {
    return { ...filters };
  }

  function rowHtml(d) {
    const active = d.isActive;
    return `
      <tr data-id="${d.id}" style="cursor:pointer">
        <td><span class="mono bold">${esc(d.code)}</span></td>
        <td class="nowrap">${esc(fmtDateTime(d.timestamps.createdAt))}<div class="tiny muted">${esc(timeAgo(d.timestamps.createdAt))}</div></td>
        <td><strong>${esc(d.patient.name)}</strong><div class="tiny muted">${esc(d.patient.phone)}${d.patient.area ? ` · ${esc(d.patient.area)}` : ""}</div></td>
        <td>${esc(d.category)}<div class="mt-1">${severityBadge(d.severity)}</div></td>
        <td class="nowrap">${esc(d.ambulance.vehicle_number)} ${typeBadge(d.ambulance.type)}<div class="tiny muted">${esc(d.ambulance.driver_name)}</div></td>
        <td>${esc(d.hospital.name)}<div class="tiny muted">${esc(d.hospital.area)}</div></td>
        <td class="right nowrap"><strong>${fmtNum(d.etas.totalMin)}</strong> <span class="tiny muted">min</span><div class="tiny muted">${fmtNum(d.etas.ambulanceMin)} + ${fmtNum(d.etas.hospitalMin)}</div></td>
        <td>${statusBadge(d.status)}</td>
        <td class="right"><span class="btn btn-ghost btn-sm">${active ? "Track" : "View"} ${icon("navigation", 13)}</span></td>
      </tr>`;
  }

  function renderRows() {
    countEl.textContent = `${rows.length} dispatch${rows.length === 1 ? "" : "es"} found`;
    const activeFilters = Object.entries(filters).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
    badgeEl.textContent = activeFilters.length ? `${activeFilters.length} filter${activeFilters.length === 1 ? "" : "s"} active` : "No filters";
    badgeEl.className = `badge ${activeFilters.length ? "blue" : "outline"}`;

    if (rows.length === 0) {
      bodyEl.innerHTML = `
        <tr><td colspan="9">
          <div class="empty">
            <div class="e-ico">🔎</div>
            <strong>No dispatches match these filters</strong>
            <span>Try clearing the search text or widening the date range.</span>
            <button type="button" class="btn btn-ghost btn-sm mt-1" id="empty-reset">Reset filters</button>
          </div>
        </td></tr>`;
      bodyEl.querySelector("#empty-reset")?.addEventListener("click", resetFilters);
      return;
    }
    bodyEl.innerHTML = rows.map(rowHtml).join("");
  }

  async function load() {
    const seq = ++requestSeq;
    countEl.textContent = "Loading…";
    badgeEl.textContent = "";
    badgeEl.className = "badge outline";
    countEl.closest(".card")?.classList.add("is-loading");
    try {
      const data = await api.get(`/api/dispatches${buildQuery(currentFilters())}`);
      if (destroyed || seq !== requestSeq) return;
      rows = data.dispatches;
      renderRows();
    } catch (error) {
      if (destroyed || seq !== requestSeq) return;
      if (error.status === 401) return;
      countEl.textContent = "Could not load dispatches";
      bodyEl.innerHTML = `<tr><td colspan="9"><div class="empty"><div class="e-ico">⚠️</div><strong>Could not load history</strong><span>${esc(error.message)}</span><button type="button" class="btn btn-ghost btn-sm mt-1" id="retry-btn">Try again</button></div></td></tr>`;
      bodyEl.querySelector("#retry-btn")?.addEventListener("click", load);
    }
  }

  function readFilters() {
    filters.search = $("#h-search").value.trim();
    filters.status = $("#h-status").value;
    filters.category = $("#h-category").value;
    filters.from = $("#h-from").value;
    filters.to = $("#h-to").value;
    if (filters.from && filters.to && filters.from > filters.to) {
      toast("The 'From' date is after the 'To' date — swapping them.", "info", 2400);
      [filters.from, filters.to] = [filters.to, filters.from];
      $("#h-from").value = filters.from;
      $("#h-to").value = filters.to;
    }
  }

  function applyFilters() {
    readFilters();
    load();
  }

  function resetFilters() {
    filters.search = ""; filters.status = ""; filters.category = ""; filters.from = ""; filters.to = "";
    $("#h-search").value = "";
    $("#h-status").value = "";
    $("#h-category").value = "";
    $("#h-from").value = "";
    $("#h-to").value = "";
    load();
  }

  const debouncedSearch = debounce(() => { readFilters(); load(); }, 350);

  $("#h-search").addEventListener("input", debouncedSearch);
  ["#h-status", "#h-category", "#h-from", "#h-to"].forEach((sel) => $(sel).addEventListener("change", applyFilters));
  $("#filter-form").addEventListener("submit", (e) => { e.preventDefault(); applyFilters(); });
  $("#reset-btn").addEventListener("click", resetFilters);
  $("#refresh-btn").addEventListener("click", () => { load(); toast("History refreshed.", "info", 1600); });

  $("#export-btn").addEventListener("click", async () => {
    readFilters();
    const btn = $("#export-btn");
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Preparing CSV…';
    try {
      const filename = await api.saveFile(`/api/dispatches/export.csv${buildQuery(currentFilters())}`, "dispatch-history.csv");
      toast(`Exported ${filename} with the current filters.`, "success");
    } catch (error) {
      if (error.status !== 401) toast(error.message || "Could not export CSV.", "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = original;
    }
  });

  bodyEl.addEventListener("click", (event) => {
    const tr = event.target.closest("tr[data-id]");
    if (!tr) return;
    ctx.navigate(`#/track/${tr.dataset.id}`);
  });

  load();

  return () => { destroyed = true; };
}
