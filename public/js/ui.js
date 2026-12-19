/**
 * ui.js — shared UI helpers: HTML escaping, formatters, icons, toasts, modals, theme.
 * Keeping these in one module keeps the page modules short and consistent.
 */

/* ------------------------------ HTML escape ------------------------------ */

/** Escape text before inserting into innerHTML (protects against XSS via user input). */
export function esc(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* ------------------------------ Formatters ------------------------------- */

export function fmtNum(value, digits = 2) {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return n.toFixed(digits);
}

/** 95.4 -> "95.4%", 20 -> "20%" */
export function fmtPct(value, digits = 1) {
  if (value === null || value === undefined) return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return `${Number(n.toFixed(digits))}%`;
}

/** Seconds -> "1m 35s" / "12.3s" */
export function fmtSeconds(sec) {
  if (sec === null || sec === undefined) return "—";
  const n = Number(sec);
  if (!Number.isFinite(n)) return "—";
  if (n < 60) return `${n.toFixed(n < 10 ? 1 : 0)}s`;
  const m = Math.floor(n / 60);
  const s = Math.round(n - m * 60);
  return `${m}m ${s}s`;
}

export function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function fmtTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function fmtDateShort(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

export function timeAgo(iso) {
  if (!iso) return "—";
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (!Number.isFinite(diff)) return "—";
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} d ago`;
  return fmtDateShort(iso);
}

/** Today's date as YYYY-MM-DD (for default date filters). */
export function todayIso() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

/* -------------------------------- Icons ---------------------------------- */

const ICONS = {
  activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/><polyline points="12 7 12 12 15.5 14"/>',
  ambulance: '<path d="M3 7h11v9H3z"/><path d="M14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/><path d="M8.5 9.5v4M6.5 11.5h4"/>',
  hospital: '<path d="M4 21V8l8-5 8 5v13"/><path d="M9 21v-5h6v5"/><path d="M12 8v5M9.5 10.5h5"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  chart: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/><line x1="2" y1="20" x2="22" y2="20"/>',
  flask: '<path d="M9 3h6"/><path d="M10 3v6l-5.5 9.5A2 2 0 0 0 6.2 22h11.6a2 2 0 0 0 1.7-3.5L14 9V3"/><path d="M7.5 15h9"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  menu: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>',
  sun: '<circle cx="12" cy="12" r="4.5"/><line x1="12" y1="1.5" x2="12" y2="4"/><line x1="12" y1="20" x2="12" y2="22.5"/><line x1="4.2" y1="4.2" x2="6" y2="6"/><line x1="18" y1="18" x2="19.8" y2="19.8"/><line x1="1.5" y1="12" x2="4" y2="12"/><line x1="20" y1="12" x2="22.5" y2="12"/><line x1="4.2" y1="19.8" x2="6" y2="18"/><line x1="18" y1="6" x2="19.8" y2="4.2"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  pin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  locate: '<circle cx="12" cy="12" r="3"/><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.8 2.1z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>',
  alert: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  checkCircle: '<path d="M22 11.1V12a10 10 0 1 1-5.9-9.1"/><polyline points="22 4 12 14.01 9 11.01"/>',
  xCircle: '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
  navigation: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  bed: '<path d="M2 4v16"/><path d="M2 12h20v8"/><path d="M22 12V9a2 2 0 0 0-2-2h-8v5"/><circle cx="7" cy="9.5" r="2"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.2l7.8-7.7 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  arrowLeft: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
  filter: '<polygon points="22 3 2 3 10 12.5 10 19 14 21 14 12.5 22 3"/>',
  power: '<path d="M18.4 6.6a9 9 0 1 1-12.7 0"/><line x1="12" y1="2" x2="12" y2="12"/>',
  key: '<path d="M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>',
};

/** Inline SVG icon (stroke = currentColor). */
export function icon(name, size = 18, strokeWidth = 2) {
  const body = ICONS[name] || ICONS.info;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/* -------------------------------- Toasts --------------------------------- */

const TOAST_ICONS = { success: "✓", error: "✕", warning: "!", info: "i" };

/**
 * Show a toast notification (auto-dismiss).
 * @param {string} message
 * @param {"success"|"error"|"warning"|"info"} [type]
 * @param {number} [timeoutMs]
 */
export function toast(message, type = "info", timeoutMs = 4200) {
  const stack = document.getElementById("toast-stack");
  if (!stack) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.setAttribute("role", type === "error" ? "alert" : "status");
  el.innerHTML = `<span class="t-ico">${TOAST_ICONS[type] || "i"}</span><div class="t-msg">${esc(message)}</div>`;
  stack.appendChild(el);
  const remove = () => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 220);
  };
  el.addEventListener("click", remove);
  setTimeout(remove, timeoutMs);
}

/* -------------------------------- Modals --------------------------------- */

/**
 * Open a modal dialog.
 * @param {object} opts
 * @param {string} opts.title
 * @param {string} [opts.sub]
 * @param {string|HTMLElement} opts.body   HTML string or DOM element
 * @param {string} [opts.footer]           footer HTML (buttons)
 * @param {boolean} [opts.wide]
 * @param {(modalEl:HTMLElement, close:Function)=>void} [opts.onMount]
 * @returns {{close:Function, el:HTMLElement, bodyEl:HTMLElement, footEl:HTMLElement}}
 */
export function openModal({ title, sub = "", body, footer = "", wide = false, onMount, dismissible = true }) {
  const root = document.getElementById("modal-root");
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <div class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head">
        <div>
          <h3>${esc(title)}</h3>
          ${sub ? `<div class="sub">${esc(sub)}</div>` : ""}
        </div>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-modal-close aria-label="Close">${icon("close", 16)}</button>
      </div>
      <div class="modal-body"></div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ""}
    </div>`;
  const bodyEl = backdrop.querySelector(".modal-body");
  if (body instanceof HTMLElement) bodyEl.appendChild(body);
  else bodyEl.innerHTML = body;

  const close = () => {
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
  };
  const onKey = (e) => {
    if (e.key === "Escape" && document.querySelectorAll(".modal-backdrop").length) {
      // Only close the newest modal on Escape.
      const all = document.querySelectorAll(".modal-backdrop");
      if (all[all.length - 1] === backdrop) close();
    }
  };
  document.addEventListener("keydown", onKey);
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop && dismissible) close();
  });
  backdrop.querySelectorAll("[data-modal-close]").forEach((btn) => btn.addEventListener("click", close));
  root.appendChild(backdrop);

  const footEl = backdrop.querySelector(".modal-foot");
  if (onMount) onMount(backdrop.querySelector(".modal"), close, backdrop);
  return { close, el: backdrop.querySelector(".modal"), bodyEl, footEl };
}

/** Promise-based confirmation dialog. Resolves true when confirmed. */
export function confirmDialog({ title, message, confirmText = "Confirm", cancelText = "Cancel", danger = false, iconName = "alert" }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    const modal = openModal({
      title,
      body: `<div class="flex" style="gap:14px;align-items:flex-start">
               <div class="stat-ico ${danger ? "red" : "amber"}" style="flex:none">${icon(iconName, 20)}</div>
               <div style="font-size:0.9rem;color:var(--text-2);line-height:1.55">${message}</div>
             </div>`,
      footer: `<button type="button" class="btn btn-ghost" data-act="cancel">${esc(cancelText)}</button>
               <button type="button" class="btn ${danger ? "btn-primary" : "btn-navy"}" data-act="ok">${esc(confirmText)}</button>`,
    });
    modal.footEl.querySelector('[data-act="cancel"]').addEventListener("click", () => { done(false); modal.close(); });
    modal.footEl.querySelector('[data-act="ok"]').addEventListener("click", () => { done(true); modal.close(); });
    const observer = new MutationObserver(() => {
      if (!document.body.contains(modal.el)) { done(false); observer.disconnect(); }
    });
    observer.observe(document.getElementById("modal-root"), { childList: true });
  });
}

/* -------------------------------- Badges --------------------------------- */

export function severityBadge(severity) {
  const cls = severity === "Critical" ? "red" : severity === "Serious" ? "amber" : severity === "Moderate" ? "green" : "";
  return `<span class="badge ${cls}">${esc(severity)}</span>`;
}

export function statusBadge(status) {
  const cls = {
    Dispatched: "red",
    "Reached Patient": "amber",
    "Going to Hospital": "blue",
    Completed: "green",
    Cancelled: "navy",
  }[status] || "";
  const dot = ["Dispatched", "Reached Patient", "Going to Hospital"].includes(status);
  return `<span class="badge ${cls}">${dot ? '<span class="bdot"></span>' : ""}${esc(status)}</span>`;
}

export function ambStatusBadge(status) {
  const cls = status === "Available" ? "green" : status === "On Duty" ? "amber" : "outline";
  return `<span class="badge ${cls}">${esc(status)}</span>`;
}

export function typeBadge(type) {
  return `<span class="badge ${type === "ALS" ? "purple" : "blue"}">${esc(type)}</span>`;
}

export function roleBadge(role) {
  const cls = role === "admin" ? "red" : role === "dispatcher" ? "blue" : "green";
  const label = role === "admin" ? "Admin" : role === "dispatcher" ? "Dispatcher" : "Hospital Staff";
  return `<span class="badge ${cls}">${label}</span>`;
}

export function facilityTag(name) {
  return `<span class="tag">${esc(name)}</span>`;
}

/* ----------------------------- Loading helpers --------------------------- */

export function spinner(text = "") {
  return `<span class="flex" style="gap:8px"><span class="spinner"></span>${text ? `<span>${esc(text)}</span>` : ""}</span>`;
}

export function loadingBox(el, text = "Loading…") {
  el.innerHTML = `<div class="loading-box"><span class="spinner lg"></span><span>${esc(text)}</span></div>`;
}

export function errorBox(el, message, retryFn = null) {
  el.innerHTML = `<div class="empty">
      <div class="e-ico">⚠️</div>
      <strong>Something went wrong</strong>
      <span>${esc(message)}</span>
      ${retryFn ? `<button type="button" class="btn btn-ghost btn-sm mt-1" data-retry>${icon("refresh", 14)} Try again</button>` : ""}
    </div>`;
  if (retryFn) el.querySelector("[data-retry]")?.addEventListener("click", retryFn);
}

/** Simple debounce for search inputs. */
export function debounce(fn, delay = 300) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

/* --------------------------------- Theme --------------------------------- */

export function getTheme() {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

export function initTheme() {
  const saved = localStorage.getItem("sa_theme");
  const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.setAttribute("data-theme", saved || (prefersDark ? "dark" : "light"));
}

export function setTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("sa_theme", theme);
  window.dispatchEvent(new CustomEvent("sa:theme", { detail: theme }));
}

export function toggleTheme() {
  const next = getTheme() === "dark" ? "light" : "dark";
  setTheme(next);
  return next;
}

/* ---------------------------------- Misc --------------------------------- */

/** Format a list of names for display, with "and N more". */
export function listPreview(items, max = 3) {
  if (!items || !items.length) return "";
  if (items.length <= max) return items.join(", ");
  return `${items.slice(0, max).join(", ")} +${items.length - max} more`;
}

/** CSS variable value from the current theme (used by Chart.js). */
export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function initials(name = "") {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "?";
}
