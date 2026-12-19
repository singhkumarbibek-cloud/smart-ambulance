/**
 * pages/evaluation.js — Testing & Evaluation (admin only).
 *
 *  - 10 pre-loaded emergency scenarios with an editable "manual selection time"
 *    (how long a dispatcher would take by phone / registers, in seconds).
 *  - "Run all tests" executes the recommendation engine on a CLEAN COPY of the
 *    seed dataset (offline fallback router => deterministic), checks every rule
 *    and compares Expected vs Actual.
 *  - Summary: passed/10, accuracy %, avg manual time, avg prototype time and
 *    % time saved. Results can be exported as CSV.
 *
 *  Prototype time (s) = form entry time (constant, default 20 s) + engine time (ms) / 1000
 *  Time saved (%)     = (manual time − prototype time) / manual time × 100
 */
/* global Chart */
import { api } from "../api.js";
import {
  esc, icon, toast, fmtNum, fmtPct, fmtSeconds, loadingBox, severityBadge, cssVar,
} from "../ui.js";

export async function renderEvaluation(container, ctx) {
  let scenarios = [];
  let formEntryTimeSec = 20;
  let manualTimes = {};        // current input values (strings/numbers) keyed by scenario id
  let resultsById = {};        // latest run results keyed by scenario id
  let evaluation = null;       // latest run response { generatedAt, summary, results }
  let chart = null;
  let destroyed = false;
  let running = false;
  let saving = false;

  container.innerHTML = loadingBoxMarkup();
  function loadingBoxMarkup() {
    return `<div class="card"><div class="loading-box"><span class="spinner lg"></span><span>Loading evaluation scenarios…</span></div></div>`;
  }

  try {
    const data = await api.get("/api/evaluation/scenarios");
    if (destroyed) return undefined;
    scenarios = data.scenarios;
    formEntryTimeSec = data.formEntryTimeSec;
    scenarios.forEach((s) => { manualTimes[s.id] = s.manualTimeSec; });
  } catch (error) {
    if (destroyed || error.status === 401) return undefined;
    container.innerHTML = `<div class="card"><div class="empty"><div class="e-ico">⚠️</div><strong>Could not load the evaluation scenarios</strong><span>${esc(error.message)}</span><span class="small muted">Evaluation is available to admins only.</span></div></div>`;
    return undefined;
  }

  /* ------------------------------- Layout -------------------------------- */
  container.innerHTML = `
    <div class="page-head">
      <div>
        <p>Ten pre-loaded emergency scenarios are run on a <b>clean copy of the seed dataset</b> with the offline Haversine fallback router, so every run is repeatable and independent of live data changes. Expected answers (best ambulance + best hospital) are compared with the engine's actual output.</p>
      </div>
      <div class="ph-actions">
        <button type="button" class="btn btn-ghost" id="eval-save-btn">${icon("check", 15)} Save manual times</button>
        <button type="button" class="btn btn-ghost" id="eval-csv-btn" disabled>${icon("download", 15)} Export results CSV</button>
        <button type="button" class="btn btn-primary" id="eval-run-btn">${icon("activity", 16)} Run all tests</button>
      </div>
    </div>

    <div class="banner info mb-3">
      <span class="b-ico">🧪</span>
      <span>
        <strong>How each scenario is checked (9 rule checks):</strong>
        only Available ambulances · ALS requirement met · top ambulance has the lowest score ·
        all required facilities present · free beds &gt; 0 · free ICU bed when ICU is needed ·
        lowest hospital score (or best partial match) · expected vs actual match · top-3 limit respected.
        <span class="dot-sep"></span>
        <b>Prototype time (s) = form entry (${esc(formEntryTimeSec)} s) + engine time (ms) ÷ 1000</b>.
        <span class="dot-sep"></span>
        <b>Time saved (%) = (manual − prototype) ÷ manual × 100</b>.
      </span>
    </div>

    <div id="eval-summary" class="grid mb-3" style="grid-template-columns:repeat(auto-fit,minmax(185px,1fr))"></div>

    <div class="card chart-card mb-3 hidden" id="eval-chart-card">
      <div class="card-head"><h2><span class="ico">📊</span> Manual Selection Time vs Prototype Decision Time</h2><span class="small muted">seconds per scenario · lower is better</span></div>
      <div class="chart-box"><canvas id="eval-chart"></canvas></div>
    </div>

    <div class="card">
      <div class="card-head">
        <h2><span class="ico">📋</span> Test Scenarios &amp; Results</h2>
        <span class="small muted">Edit the <b>manual time</b> column to match your own stopwatch readings, then run again</span>
      </div>
      <div class="table-wrap">
        <table class="data" id="eval-table">
          <thead>
            <tr>
              <th style="min-width:250px">Scenario &amp; input</th>
              <th style="min-width:230px">Expected</th>
              <th class="right">Manual time (s)</th>
              <th class="right">Prototype time (s)</th>
              <th class="right">Time saved</th>
              <th style="min-width:300px">Actual &amp; checks</th>
              <th>Result</th>
              <th class="right">Engine time</th>
            </tr>
          </thead>
          <tbody id="eval-body"></tbody>
        </table>
      </div>
      <div class="card-foot small muted" id="eval-foot">No test run yet. Press <b>Run all tests</b> to evaluate all 10 scenarios.</div>
    </div>`;

  const $ = (sel) => container.querySelector(sel);
  const bodyEl = $("#eval-body");

  /* --------------------------- Summary cards ------------------------------ */
  function summaryHtml() {
    if (!evaluation) {
      const cards = [
        { label: "Tests passed", iconName: "checkCircle", cls: "green", value: "— <small>/ 10</small>", sub: "Run all tests to see the result" },
        { label: "Accuracy", iconName: "shield", cls: "blue", value: "—", sub: "passed ÷ total scenarios × 100" },
        { label: "Avg manual time", iconName: "clock", cls: "amber", value: "—", sub: "dispatcher using phone / registers" },
        { label: "Avg prototype time", iconName: "activity", cls: "red", value: "—", sub: `form entry ${formEntryTimeSec} s + engine time` },
        { label: "Time saved", iconName: "chart", cls: "purple", value: "—", sub: "(manual − prototype) ÷ manual × 100" },
      ];
      return cards.map((c) => `
        <div class="card stat-card">
          <div class="stat-top"><span class="stat-label">${esc(c.label)}</span><span class="stat-ico ${c.cls}">${icon(c.iconName, 18)}</span></div>
          <div class="stat-value">${c.value}</div><div class="stat-sub">${esc(c.sub)}</div>
        </div>`).join("");
    }
    const s = evaluation.summary;
    return `
      <div class="card stat-card">
        <div class="stat-top"><span class="stat-label">Tests passed</span><span class="eval-score-ring" style="--pct:${s.accuracyPct}"><span>${s.accuracyPct}%</span></span></div>
        <div class="stat-value">${s.passed} <small>/ ${s.total}</small></div>
        <div class="stat-sub">${s.failed === 0 ? "All rule checks passed" : `${s.failed} scenario${s.failed === 1 ? "" : "s"} failed`} · accuracy ${fmtPct(s.accuracyPct)}</div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="stat-label">Avg manual time</span><span class="stat-ico amber">${icon("clock", 18)}</span></div>
        <div class="stat-value">${fmtNum(s.avgManualSec, 1)} <small>s</small></div>
        <div class="stat-sub">≈ ${fmtSeconds(s.avgManualSec)} per emergency (editable)</div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="stat-label">Avg prototype time</span><span class="stat-ico red">${icon("activity", 18)}</span></div>
        <div class="stat-value">${fmtNum(s.avgPrototypeSec, 2)} <small>s</small></div>
        <div class="stat-sub">form entry ${esc(s.formEntryTimeSec)} s + avg engine ${fmtNum(s.avgEngineMs, 2)} ms</div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="stat-label">Time saved</span><span class="stat-ico purple">${icon("chart", 18)}</span></div>
        <div class="stat-value">${fmtPct(s.timeSavedPct)}</div>
        <div class="stat-sub">avg ${fmtNum(s.avgManualSec - s.avgPrototypeSec, 1)} s saved per emergency</div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="stat-label">Avg engine time</span><span class="stat-ico green">${icon("shield", 18)}</span></div>
        <div class="stat-value">${fmtNum(s.avgEngineMs, 3)} <small>ms</small></div>
        <div class="stat-sub">${esc(s.routingMode || "Fallback router")}</div>
      </div>`;
  }

  /* ----------------------------- Table rows ------------------------------- */
  function facilityChips(list) {
    return list.length ? list.map((f) => `<span class="tag">${esc(f)}</span>`).join(" ") : '<span class="small muted">No specific facility</span>';
  }

  function rowHtml(s) {
    const r = resultsById[s.id] || null;
    const manualVal = manualTimes[s.id];
    const proto = r ? r.prototypeTimeSec : null;
    const saved = r ? r.timeSavedPct : null;
    const expectedText = `${esc(s.expectedAmbulance)} + ${esc(s.expectedHospital)}${s.expectNoFullMatch ? ` (no full match${s.expectedMissing?.length ? ` — missing ${esc(s.expectedMissing.join(", "))}` : ""})` : ""}`;

    let actualCell = `<span class="small muted">Not run yet — press “Run all tests”.</span>`;
    if (r) {
      const amb = r.actual.ambulance;
      const hosp = r.actual.hospital;
      const actualTitle = amb && hosp
        ? `${esc(amb.vehicle_number)} (${esc(amb.type)}, ETA ${fmtNum(amb.etaMin)} min) + ${esc(hosp.name)} (ETA ${fmtNum(hosp.etaMin)} min)`
        : amb ? `${esc(amb.vehicle_number)} (${esc(amb.type)}) + no hospital` : "No ambulance / hospital";
      const missingNote = r.actual.noFullMatch && r.actual.missing.length
        ? `<div class="tiny" style="color:var(--red);font-weight:700;margin-top:3px">No full match — missing: ${esc(r.actual.missing.join(", "))}</div>`
        : "";
      actualCell = `
        <div class="expected-box">
          <div class="exp-line"><b>Actual:</b> <span>${actualTitle}</span></div>
          ${missingNote}
          <details class="expand">
            <summary>${r.passedCount}/${r.totalChecks} rule checks ${r.passed ? "passed" : "— see failures"}</summary>
            <ul class="checks-list">
              ${r.checks.map((c) => `
                <li class="${c.pass ? "pass" : "fail"}">
                  <span class="ck">${c.pass ? "✓" : "✕"}</span>
                  <span><b>${esc(c.rule)}</b> — expected: ${esc(c.expected)} <span class="ck-detail">· actual: ${esc(c.actual)}</span></span>
                </li>`).join("")}
            </ul>
          </details>
        </div>`;
    }

    return `
      <tr data-scenario="${esc(s.id)}" class="${r && !r.passed ? "row-fail" : ""}">
        <td>
          <div class="flex" style="gap:7px;align-items:center"><span class="badge navy mono">${esc(s.id)}</span><strong>${esc(s.name)}</strong></div>
          <div class="eval-scn-desc">${esc(s.description)}</div>
          <div class="small mt-1">${esc(s.area)} · ${esc(s.category)} · ${severityBadge(s.severity)} <span class="badge outline">${esc(s.traffic)} traffic</span></div>
          <div class="rec-tags mt-1">${facilityChips(s.facilities)}</div>
        </td>
        <td>
          <div class="expected-box">
            <div class="exp-line"><b>Ambulance:</b> <span class="mono">${esc(s.expectedAmbulance)}</span></div>
            <div class="exp-line"><b>Hospital:</b> <span>${esc(s.expectedHospital)}</span></div>
            ${s.expectNoFullMatch ? `<div class="exp-line"><b>Warning:</b> <span>No full match — partial match missing ${esc((s.expectedMissing || []).join(", "))}</span></div>` : ""}
          </div>
        </td>
        <td class="right">
          <input type="number" class="manual-input" data-manual="${esc(s.id)}" min="1" max="3600" step="1" value="${esc(manualVal)}" aria-label="Manual selection time for ${esc(s.id)} in seconds" />
          <div class="tiny muted">seconds</div>
        </td>
        <td class="right nowrap">${r ? `<strong>${fmtNum(proto, 3)}</strong> s<div class="tiny muted">${esc(r.formEntryTimeSec)} s + ${fmtNum(r.engineTimeMs, 3)} ms</div>` : '<span class="muted">—</span>'}</td>
        <td class="right nowrap">${r ? `<span class="badge ${saved >= 0 ? "green" : "red"}">${fmtPct(saved)}</span>` : '<span class="muted">—</span>'}</td>
        <td>${actualCell}</td>
        <td>${r ? `<span class="pass-pill ${r.passed ? "pass" : "fail"}">${r.passed ? "✓ Pass" : "✕ Fail"}</span>` : '<span class="badge outline">Not run</span>'}</td>
        <td class="right nowrap">${r ? `<span class="mono">${fmtNum(r.engineTimeMs, 3)}</span> <span class="tiny muted">ms</span>` : '<span class="muted">—</span>'}</td>
      </tr>`;
  }

  function renderTable() {
    bodyEl.innerHTML = scenarios.map(rowHtml).join("");
    // Restore input values that the user may be in the middle of editing.
    bodyEl.querySelectorAll("input[data-manual]").forEach((input) => {
      const id = input.dataset.manual;
      if (manualTimes[id] !== undefined && String(manualTimes[id]) !== input.value && document.activeElement !== input) {
        input.value = manualTimes[id];
      }
    });
  }

  /* ------------------------------ Render all ------------------------------ */
  function renderChart() {
    const card = $("#eval-chart-card");
    const canvas = $("#eval-chart");
    if (chart) { try { chart.destroy(); } catch { /* ignore */ } chart = null; }
    if (!evaluation) { card.classList.add("hidden"); return; }
    card.classList.remove("hidden");
    const text = cssVar("--text-2") || "#51617d";
    const grid = cssVar("--border") || "#dce3ef";
    chart = new Chart(canvas, {
      type: "bar",
      data: {
        labels: evaluation.results.map((r) => r.id),
        datasets: [
          { label: "Manual selection time (s)", data: evaluation.results.map((r) => r.manualTimeSec), backgroundColor: "#1d3b70", borderRadius: 6, maxBarThickness: 22 },
          { label: "Prototype decision time (s)", data: evaluation.results.map((r) => r.prototypeTimeSec), backgroundColor: "#dc2626", borderRadius: 6, maxBarThickness: 22 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 450 },
        plugins: {
          legend: { position: "top", align: "end", labels: { color: text, usePointStyle: true, pointStyle: "circle", boxWidth: 9, boxHeight: 9, font: { size: 11.5 } } },
          tooltip: {
            backgroundColor: "#0b1b3a", padding: 10, cornerRadius: 8,
            callbacks: { label: (c) => ` ${c.dataset.label}: ${fmtNum(c.parsed.y, 3)} s` },
          },
        },
        scales: {
          x: { ticks: { color: text, font: { size: 11 } }, grid: { display: false }, border: { display: false } },
          y: { beginAtZero: true, title: { display: true, text: "seconds", color: text, font: { size: 11 } }, ticks: { color: text, font: { size: 11 } }, grid: { color: grid }, border: { display: false } },
        },
      },
    });
  }

  function renderAll() {
    $("#eval-summary").innerHTML = summaryHtml();
    renderTable();
    renderChart();
    const csvBtn = $("#eval-csv-btn");
    csvBtn.disabled = !evaluation;
    if (evaluation) {
      const s = evaluation.summary;
      $("#eval-foot").innerHTML = `Last run: <b>${esc(new Date(evaluation.generatedAt).toLocaleString("en-IN"))}</b> · ${s.passed}/${s.total} scenarios passed (${fmtPct(s.accuracyPct)}) · avg manual ${fmtNum(s.avgManualSec, 1)} s vs prototype ${fmtNum(s.avgPrototypeSec, 2)} s · <b>${fmtPct(s.timeSavedPct)} time saved</b> · ${esc(s.routingMode || "")}`;
    } else {
      $("#eval-foot").innerHTML = `No test run yet. Press <b>Run all tests</b> to evaluate all 10 scenarios. Form entry time = ${esc(formEntryTimeSec)} s.`;
    }
  }

  /* ----------------------------- Interactions ----------------------------- */
  bodyEl.addEventListener("input", (event) => {
    const input = event.target.closest("input[data-manual]");
    if (!input) return;
    manualTimes[input.dataset.manual] = input.value;
  });

  /** Validate the inputs and return a clean { S01: number, ... } object (or null). */
  function collectManualTimes({ silent = false } = {}) {
    const out = {};
    for (const s of scenarios) {
      const raw = manualTimes[s.id];
      const n = Number(raw);
      if (raw === "" || raw === null || raw === undefined || !Number.isFinite(n) || n < 1 || n > 3600) {
        if (!silent) toast(`${s.id}: manual time must be between 1 and 3600 seconds.`, "error");
        const input = bodyEl.querySelector(`input[data-manual="${s.id}"]`);
        if (input) { input.classList.add("invalid"); input.focus(); }
        return null;
      }
      out[s.id] = Math.round(n * 100) / 100;
    }
    return out;
  }

  $("#eval-save-btn").addEventListener("click", async () => {
    if (saving) return;
    bodyEl.querySelectorAll("input[data-manual]").forEach((i) => i.classList.remove("invalid"));
    const values = collectManualTimes();
    if (!values) return;
    saving = true;
    const btn = $("#eval-save-btn");
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Saving…';
    try {
      const data = await api.put("/api/evaluation/manual-times", { manualTimes: values });
      if (destroyed) return;
      scenarios = data.scenarios;
      scenarios.forEach((s) => { manualTimes[s.id] = s.manualTimeSec; });
      toast("Manual selection times saved.", "success");
      renderAll();
    } catch (error) {
      if (destroyed || error.status === 401) return;
      if (error.fields) {
        Object.entries(error.fields).forEach(([id, msg]) => {
          const input = bodyEl.querySelector(`input[data-manual="${id}"]`);
          if (input) { input.classList.add("invalid"); input.title = msg; }
        });
      }
      toast(error.message || "Could not save manual times.", "error");
    } finally {
      saving = false;
      if (!destroyed) { btn.disabled = false; btn.innerHTML = original; }
    }
  });

  $("#eval-run-btn").addEventListener("click", async () => {
    if (running) return;
    bodyEl.querySelectorAll("input[data-manual]").forEach((i) => i.classList.remove("invalid"));
    const values = collectManualTimes();
    if (!values) return;
    running = true;
    const btn = $("#eval-run-btn");
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner" style="border-top-color:#fff"></span> Running 10 scenarios…';
    try {
      const data = await api.post("/api/evaluation/run", { manualTimes: values });
      if (destroyed) return;
      evaluation = data;
      resultsById = {};
      data.results.forEach((r) => { resultsById[r.id] = r; });
      scenarios.forEach((s) => { manualTimes[s.id] = resultsById[s.id]?.manualTimeSec ?? manualTimes[s.id]; });
      renderAll();
      const s = data.summary;
      if (s.failed === 0) toast(`All ${s.total} scenarios passed — accuracy ${fmtPct(s.accuracyPct)}, ${fmtPct(s.timeSavedPct)} time saved.`, "success", 5000);
      else toast(`${s.passed}/${s.total} scenarios passed. Expand the failing row to see which rule check failed.`, "warning", 6000);
    } catch (error) {
      if (destroyed || error.status === 401) return;
      toast(error.message || "Could not run the evaluation.", "error");
    } finally {
      running = false;
      if (!destroyed) { btn.disabled = false; btn.innerHTML = original; }
    }
  });

  $("#eval-csv-btn").addEventListener("click", () => {
    if (!evaluation) return;
    const headers = [
      "Scenario ID", "Scenario", "Area", "Category", "Severity", "Traffic", "Required Facilities",
      "Expected Ambulance", "Expected Hospital", "Expected Note",
      "Actual Ambulance", "Actual Ambulance Type", "Actual Hospital", "Actual No Full Match", "Actual Missing",
      "Manual Time (s)", "Form Entry Time (s)", "Engine Time (ms)", "Prototype Time (s)", "Time Saved (%)",
      "Checks Passed", "Total Checks", "Result", "Check Details",
    ];
    const csvEsc = (v) => {
      if (v === null || v === undefined) return "";
      const t = String(v);
      return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const rows = evaluation.results.map((r) => [
      r.id, r.name, r.area, r.category, r.severity, r.traffic, r.facilities.join("; "),
      r.expected.ambulance, r.expected.hospital,
      r.expected.noFullMatch ? `No full match — missing: ${r.expected.missing.join(", ")}` : "Full match",
      r.actual.ambulance?.vehicle_number || "", r.actual.ambulance?.type || "", r.actual.hospital?.name || "",
      r.actual.noFullMatch ? "Yes" : "No", r.actual.missing.join("; "),
      r.manualTimeSec, r.formEntryTimeSec, r.engineTimeMs, r.prototypeTimeSec, r.timeSavedPct,
      r.passedCount, r.totalChecks, r.passed ? "PASS" : "FAIL",
      r.checks.map((c) => `${c.pass ? "PASS" : "FAIL"} ${c.rule} [expected: ${c.expected} | actual: ${c.actual}]`).join(" || "),
    ]);
    const s = evaluation.summary;
    const summaryRows = [
      [], ["Summary"], ["Total scenarios", s.total], ["Passed", s.passed], ["Failed", s.failed],
      ["Accuracy (%)", s.accuracyPct], ["Avg manual time (s)", s.avgManualSec],
      ["Avg prototype time (s)", s.avgPrototypeSec], ["Avg engine time (ms)", s.avgEngineMs],
      ["Time saved (%)", s.timeSavedPct], ["Form entry time (s)", s.formEntryTimeSec],
      ["Routing mode", s.routingMode], ["Generated at", evaluation.generatedAt],
    ];
    const lines = [headers.map(csvEsc).join(",")];
    rows.forEach((row) => lines.push(row.map(csvEsc).join(",")));
    summaryRows.forEach((row) => lines.push(row.map(csvEsc).join(",")));
    const csv = `\uFEFF${lines.join("\r\n")}\r\n`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "evaluation-results.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast("Exported evaluation-results.csv.", "success");
  });

  const onTheme = () => { if (!destroyed && evaluation) renderChart(); };
  window.addEventListener("sa:theme", onTheme);

  renderAll();

  return () => {
    destroyed = true;
    window.removeEventListener("sa:theme", onTheme);
    if (chart) { try { chart.destroy(); } catch { /* ignore */ } chart = null; }
  };
}
