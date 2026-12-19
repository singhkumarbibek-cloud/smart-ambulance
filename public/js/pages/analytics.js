/**
 * pages/analytics.js — Analytics & Insights (admin + dispatcher).
 * KPI cards + Chart.js charts (by category, status, severity, hospital workload)
 * + hospital utilisation & fleet workload tables. Charts re-render on theme change.
 */
/* global Chart */
import { api } from "../api.js";
import {
  esc, icon, toast, fmtNum, fmtPct, ambStatusBadge, typeBadge, severityBadge, cssVar, loadingBox,
} from "../ui.js";

const PALETTE = ["#dc2626", "#1d3b70", "#2563eb", "#d97706", "#16a34a", "#7c3aed", "#ea580c", "#0891b2", "#64748b"];
const STATUS_COLORS = {
  Completed: "#16a34a",
  Dispatched: "#dc2626",
  "Reached Patient": "#d97706",
  "Going to Hospital": "#2563eb",
  Cancelled: "#64748b",
};
const SEVERITY_COLORS = { Critical: "#dc2626", Serious: "#d97706", Moderate: "#16a34a" };

export async function renderAnalytics(container, ctx) {
  let destroyed = false;
  let charts = [];
  let data = null;
  const $ = (sel) => container.querySelector(sel);

  container.innerHTML = `<div class="grid grid-4">${Array.from({ length: 4 }).map(() => `<div class="card card-pad"><div class="skeleton" style="width:50%"></div><div class="skeleton mt-2" style="width:35%;height:26px"></div><div class="skeleton mt-2" style="width:70%"></div></div>`).join("")}</div>`;

  function destroyCharts() {
    charts.forEach((c) => { try { c.destroy(); } catch { /* ignore */ } });
    charts = [];
  }

  async function load() {
    try {
      data = await api.get("/api/analytics");
      if (destroyed) return;
      render();
    } catch (error) {
      if (destroyed || error.status === 401) return;
      container.innerHTML = `<div class="card"><div class="empty"><div class="e-ico">⚠️</div><strong>Could not load analytics</strong><span>${esc(error.message)}</span><button type="button" class="btn btn-ghost btn-sm mt-1" id="retry-btn">Try again</button></div></div>`;
      container.querySelector("#retry-btn")?.addEventListener("click", () => { loadingBox(container, "Loading analytics…"); load(); });
    }
  }

  /* ------------------------------ Charts --------------------------------- */
  function chartTheme() {
    return {
      text: cssVar("--text-2") || "#51617d",
      grid: cssVar("--border") || "#dce3ef",
      surface: cssVar("--surface") || "#ffffff",
      font: "'Segoe UI', system-ui, sans-serif",
    };
  }

  function makeBarChart(canvas, labels, values, colors, { horizontal = false } = {}) {
    const t = chartTheme();
    const valueAxis = {
      beginAtZero: true,
      ticks: { color: t.text, precision: 0, font: { size: 11 } },
      grid: { color: t.grid, drawTicks: false },
      border: { display: false },
    };
    const catAxis = {
      ticks: { color: t.text, font: { size: 11 }, autoSkip: false },
      grid: { display: false },
      border: { display: false },
    };
    const chart = new Chart(canvas, {
      type: "bar",
      data: {
        labels,
        datasets: [{ data: values, backgroundColor: colors, borderRadius: 7, maxBarThickness: horizontal ? 22 : 40, borderSkipped: false }],
      },
      options: {
        indexAxis: horizontal ? "y" : "x",
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 450 },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#0b1b3a",
            padding: 10,
            cornerRadius: 8,
            titleFont: { family: t.font, size: 12 },
            bodyFont: { family: t.font, size: 12 },
            callbacks: { label: (c) => ` ${c.parsed[horizontal ? "x" : "y"]} dispatch${c.parsed[horizontal ? "x" : "y"] === 1 ? "" : "es"}` },
          },
        },
        scales: horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
      },
    });
    charts.push(chart);
    return chart;
  }

  function makeDoughnut(canvas, labels, values, colors) {
    const t = chartTheme();
    const total = values.reduce((a, b) => a + b, 0);
    const chart = new Chart(canvas, {
      type: "doughnut",
      data: {
        labels,
        datasets: [{ data: values, backgroundColor: colors, borderColor: t.surface, borderWidth: 3, hoverOffset: 6 }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "62%",
        animation: { duration: 450 },
        plugins: {
          legend: {
            position: "bottom",
            labels: { color: t.text, boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: "circle", padding: 12, font: { size: 11.5 } },
          },
          tooltip: {
            backgroundColor: "#0b1b3a",
            padding: 10,
            cornerRadius: 8,
            callbacks: {
              label: (c) => ` ${c.label}: ${c.parsed} (${total ? Math.round((c.parsed / total) * 100) : 0}%)`,
            },
          },
        },
      },
    });
    charts.push(chart);
    return chart;
  }

  /* ------------------------------- Render -------------------------------- */
  function render() {
    destroyCharts();
    const { totals, averages, byCategory, byStatus, bySeverity, hospitals, ambulances } = data;

    const topCategory = byCategory[0];
    const busiestHospital = hospitals.slice().sort((a, b) => b.dispatches - a.dispatches)[0];
    const lowestOccupancy = hospitals.slice().sort((a, b) => b.available_beds - a.available_beds)[0];
    const availableCount = ambulances.filter((a) => a.status === "Available").length;
    const onDutyCount = ambulances.filter((a) => a.status === "On Duty").length;

    container.innerHTML = `
      <div class="page-head">
        <div>
          <p>Aggregated insights from the dispatch database${data.generatedAt ? ` · generated ${esc(new Date(data.generatedAt).toLocaleTimeString("en-IN"))}` : ""}. All figures come from simulated dispatches stored in the PostgreSQL database.</p>
        </div>
        <div class="ph-actions">
          <button type="button" class="btn btn-ghost" id="refresh-analytics-btn">${icon("refresh", 15)} Refresh</button>
        </div>
      </div>

      <!-- KPI: volumes -->
      <div class="grid grid-4 mb-3">
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">Total dispatches</span><span class="stat-ico navy">${icon("history", 18)}</span></div><div class="stat-value">${totals.total}</div><div class="stat-sub">All records in the database</div></div>
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">Completed</span><span class="stat-ico green">${icon("checkCircle", 18)}</span></div><div class="stat-value">${totals.completed}</div><div class="stat-sub">${totals.total ? Math.round((totals.completed / totals.total) * 100) : 0}% of all dispatches</div></div>
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">Active now</span><span class="stat-ico red">${icon("activity", 18)}</span></div><div class="stat-value">${totals.active}</div><div class="stat-sub">${onDutyCount} ambulance${onDutyCount === 1 ? "" : "s"} On Duty · ${availableCount} Available</div></div>
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">Cancelled</span><span class="stat-ico amber">${icon("xCircle", 18)}</span></div><div class="stat-value">${totals.cancelled}</div><div class="stat-sub">Beds and ambulances were released</div></div>
      </div>

      <!-- KPI: averages -->
      <div class="grid grid-4 mb-3">
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">Avg ambulance ETA</span><span class="stat-ico red">${icon("ambulance", 18)}</span></div><div class="stat-value">${fmtNum(averages.avgAmbulanceEtaMin)} <small>min</small></div><div class="stat-sub">Completed dispatches only</div></div>
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">Avg hospital ETA</span><span class="stat-ico blue">${icon("hospital", 18)}</span></div><div class="stat-value">${fmtNum(averages.avgHospitalEtaMin)} <small>min</small></div><div class="stat-sub">Patient → hospital travel time</div></div>
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">Avg total time</span><span class="stat-ico purple">${icon("clock", 18)}</span></div><div class="stat-value">${fmtNum(averages.avgTotalTimeMin)} <small>min</small></div><div class="stat-sub">Ambulance ETA + hospital ETA</div></div>
        <div class="card stat-card"><div class="stat-top"><span class="stat-label">Avg engine time</span><span class="stat-ico green">${icon("activity", 18)}</span></div><div class="stat-value">${fmtNum(averages.avgEngineTimeMs, 1)} <small>ms</small></div><div class="stat-sub">Avg simulated transport duration: ${fmtNum(averages.avgResponseMin, 1)} min</div></div>
      </div>

      <div class="banner info mb-3">
        <span class="b-ico">💡</span>
        <span><strong>Key observations:</strong>
          ${topCategory ? `most frequent category is <b>${esc(topCategory.category)}</b> (${topCategory.count} dispatches)` : "no dispatches yet"}${busiestHospital && busiestHospital.dispatches > 0 ? `; busiest hospital is <b>${esc(busiestHospital.name)}</b> (${busiestHospital.dispatches} dispatches)` : ""}${lowestOccupancy ? `; most free beds right now at <b>${esc(lowestOccupancy.name)}</b> (${lowestOccupancy.available_beds} free)` : ""}.
        </span>
      </div>

      <!-- Charts -->
      <div class="grid grid-2 mb-3">
        <div class="card chart-card">
          <div class="card-head"><h2><span class="ico">📊</span> Dispatches by Category</h2><span class="small muted">${byCategory.length} categories</span></div>
          <div class="chart-box"><canvas id="chart-category"></canvas></div>
        </div>
        <div class="card chart-card">
          <div class="card-head"><h2><span class="ico navy">🍩</span> Dispatches by Status</h2><span class="small muted">live + history</span></div>
          <div class="chart-box"><canvas id="chart-status"></canvas></div>
        </div>
        <div class="card chart-card">
          <div class="card-head"><h2><span class="ico">⚠️</span> Dispatches by Severity</h2><span class="small muted">Critical / Serious / Moderate</span></div>
          <div class="chart-box short"><canvas id="chart-severity"></canvas></div>
        </div>
        <div class="card chart-card">
          <div class="card-head"><h2><span class="ico navy">🏥</span> Hospital Workload</h2><span class="small muted">all dispatches per hospital</span></div>
          <div class="chart-box short"><canvas id="chart-hospitals"></canvas></div>
        </div>
      </div>

      <!-- Hospital utilisation table -->
      <div class="card mb-3">
        <div class="card-head"><h2><span class="ico navy">🏥</span> Hospital Utilisation &amp; Bed Occupancy</h2><span class="small muted">from the live hospitals table</span></div>
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>Hospital</th><th>Area</th><th class="right">Dispatches</th><th class="right">Completed</th><th class="right">Active</th><th>General beds</th><th>ICU beds</th></tr></thead>
            <tbody>
              ${hospitals.map((h) => `
                <tr>
                  <td><strong>${esc(h.name)}</strong></td>
                  <td>${esc(h.area)}</td>
                  <td class="right"><strong>${h.dispatches}</strong></td>
                  <td class="right">${h.completed}</td>
                  <td class="right">${h.active > 0 ? `<span class="badge red">${h.active}</span>` : "0"}</td>
                  <td style="min-width:170px">
                    <div class="flex-between small"><span><b>${h.available_beds}</b> / ${h.total_beds} free</span><span class="muted">${fmtPct(h.occupancyPct, 0)} occ.</span></div>
                    <div class="progress thin ${h.occupancyPct >= 90 ? "" : h.occupancyPct >= 70 ? "blue" : "green"} mt-1"><i style="width:${Math.min(100, h.occupancyPct)}%"></i></div>
                  </td>
                  <td style="min-width:150px">
                    <div class="flex-between small"><span><b>${h.icu_available}</b> / ${h.icu_total} free</span><span class="muted">${fmtPct(h.icuOccupancyPct, 0)} occ.</span></div>
                    <div class="progress thin ${h.icuOccupancyPct >= 90 ? "" : h.icuOccupancyPct >= 70 ? "blue" : "green"} mt-1"><i style="width:${Math.min(100, h.icuOccupancyPct)}%"></i></div>
                  </td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Fleet workload table -->
      <div class="card">
        <div class="card-head"><h2><span class="ico">🚑</span> Ambulance Workload</h2><span class="small muted">dispatches per vehicle</span></div>
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>Vehicle</th><th>Type</th><th>Status</th><th class="right">Dispatches</th><th class="right">Completed</th><th class="right">Active</th><th class="right">Cancelled</th></tr></thead>
            <tbody>
              ${ambulances.map((a) => `
                <tr>
                  <td class="mono bold">${esc(a.vehicle_number)}</td>
                  <td>${typeBadge(a.type)}</td>
                  <td>${ambStatusBadge(a.status)}</td>
                  <td class="right"><strong>${a.dispatches}</strong></td>
                  <td class="right">${a.completed}</td>
                  <td class="right">${a.active}</td>
                  <td class="right">${a.cancelled}</td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>
      </div>`;

    $("#refresh-analytics-btn").addEventListener("click", async () => {
      toast("Refreshing analytics…", "info", 1400);
      await load();
    });

    // Charts
    makeBarChart(
      $("#chart-category"),
      byCategory.map((c) => c.category),
      byCategory.map((c) => c.count),
      byCategory.map((_, i) => PALETTE[i % PALETTE.length]),
      { horizontal: true }
    );
    makeDoughnut(
      $("#chart-status"),
      byStatus.map((s) => s.status),
      byStatus.map((s) => s.count),
      byStatus.map((s) => STATUS_COLORS[s.status] || "#64748b")
    );
    makeBarChart(
      $("#chart-severity"),
      bySeverity.map((s) => s.severity),
      bySeverity.map((s) => s.count),
      bySeverity.map((s) => SEVERITY_COLORS[s.severity] || "#64748b")
    );
    makeBarChart(
      $("#chart-hospitals"),
      hospitals.map((h) => h.name.replace(/ Hospital.*| Institute.*| College.*/i, "").slice(0, 22)),
      hospitals.map((h) => h.dispatches),
      hospitals.map((_, i) => PALETTE[(i + 1) % PALETTE.length]),
      { horizontal: true }
    );
  }

  // Re-render charts with the new theme colours when dark mode is toggled.
  const onTheme = () => { if (data && !destroyed) render(); };
  window.addEventListener("sa:theme", onTheme);

  await load();
  return () => {
    destroyed = true;
    window.removeEventListener("sa:theme", onTheme);
    destroyCharts();
  };
}
