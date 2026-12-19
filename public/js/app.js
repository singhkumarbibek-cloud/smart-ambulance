/**
 * app.js — application shell + hash router.
 *
 *  - Boots the theme, restores the session from the stored JWT,
 *  - renders the sidebar / topbar shell once the user is signed in,
 *  - maps hash URLs (#/dashboard, #/track/15, #/history ...) to page modules,
 *  - enforces role-based access to pages.
 */
import { api, getToken, setToken } from "./api.js";
import { icon, toast, initTheme, toggleTheme, getTheme, esc, initials, roleBadge, errorBox } from "./ui.js";
import { renderLogin } from "./pages/login.js";
import { renderDashboard } from "./pages/dashboard.js";
import { renderTracking } from "./pages/tracking.js";
import { renderHistory } from "./pages/history.js";
import { renderAmbulances } from "./pages/ambulances.js";
import { renderHospitals, renderHospitalDashboard } from "./pages/hospitals.js";
import { renderUsers } from "./pages/users.js";
import { renderAnalytics } from "./pages/analytics.js";
import { renderEvaluation } from "./pages/evaluation.js";

const ALL_ROLES = ["admin", "dispatcher", "hospital"];
const OPS_ROLES = ["admin", "dispatcher"];

/** Shared application state. */
export const state = {
  token: getToken(),
  user: null,
  meta: null,
  cleanup: null,
  shellMounted: false,
  currentKey: null,
};

/* ------------------------------- Route table ------------------------------ */
/* `nav: true` entries appear in the sidebar; `group` decides the section.    */

const ROUTES = [
  {
    key: "dashboard", pattern: /^#\/dashboard\/?$/, roles: ALL_ROLES, nav: true, group: "Operations",
    icon: "dashboard", label: "Dispatch Console", labelFor: (u) => (u.role === "hospital" ? "My Hospital" : "Dispatch Console"),
    titleFor: (u) => (u.role === "hospital" ? "Hospital Dashboard" : "Dispatch Console"),
    subtitleFor: (u) => (u.role === "hospital" ? "Update your hospital's beds, ICU and facilities" : "Enter an emergency, compare recommendations and confirm a dispatch"),
    load: (el, ctx) => (ctx.user.role === "hospital" ? renderHospitalDashboard(el, ctx) : renderDashboard(el, ctx)),
  },
  {
    key: "track", pattern: /^#\/track\/(\d+)\/?$/, roles: OPS_ROLES, nav: false,
    title: "Live Tracking", subtitle: "Simulated ambulance movement along the route (≈20× speed-up)", load: renderTracking,
  },
  {
    key: "history", pattern: /^#\/history\/?$/, roles: OPS_ROLES, nav: true, group: "Operations",
    icon: "history", label: "Dispatch History", title: "Dispatch History",
    subtitle: "Search, filter and export past and live dispatches", load: renderHistory,
  },
  {
    key: "ambulances", pattern: /^#\/ambulances\/?$/, roles: ALL_ROLES, nav: true, group: "Resources",
    icon: "ambulance", label: "Ambulance Fleet", title: "Ambulance Fleet",
    subtitle: "Fleet status, drivers and availability", load: renderAmbulances,
  },
  {
    key: "hospitals", pattern: /^#\/hospitals\/?$/, roles: ALL_ROLES, nav: true, group: "Resources",
    icon: "hospital", label: "Hospitals", title: "Hospitals & Bed Availability",
    subtitle: "Facilities, free beds and ICU capacity", load: renderHospitals,
  },
  {
    key: "analytics", pattern: /^#\/analytics\/?$/, roles: OPS_ROLES, nav: true, group: "Insights",
    icon: "chart", label: "Analytics", title: "Analytics & Insights",
    subtitle: "Dispatch trends, hospital load and response times", load: renderAnalytics,
  },
  {
    key: "users", pattern: /^#\/users\/?$/, roles: ["admin"], nav: true, group: "Administration",
    icon: "users", label: "Users", title: "User Management",
    subtitle: "Approve account requests and manage users (admin only)", load: renderUsers,
  },
  {
    key: "evaluation", pattern: /^#\/evaluation\/?$/, roles: ["admin"], nav: true, group: "Administration",
    icon: "flask", label: "Testing & Evaluation", title: "Testing & Evaluation",
    subtitle: "Admin-only evaluation: 10 pre-loaded scenarios vs manual selection time", load: renderEvaluation,
  },
];

function resolveRoute(hash) {
  for (const route of ROUTES) {
    const match = hash.match(route.pattern);
    if (match) return { route, params: match.slice(1) };
  }
  return null;
}

export function defaultHashFor(user) {
  return "#/dashboard";
}

/* --------------------------------- Router -------------------------------- */

let routeSeq = 0;

export function navigate(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

async function route() {
  const seq = ++routeSeq;

  if (!getToken()) {
    state.user = null;
    state.token = null;
    showLogin();
    return;
  }

  if (!state.user) {
    // Restore session from the saved token.
    try {
      if (!state.meta) state.meta = await api.get("/api/meta", { auth: false });
      const data = await api.get("/api/auth/me");
      if (seq !== routeSeq) return;
      state.user = data.user;
      state.token = getToken();
    } catch (error) {
      if (seq !== routeSeq) return;
      if (error.status !== 401) toast(error.message || "Could not restore your session.", "error");
      setToken(null);
      showLogin();
      return;
    }
  }

  const hash = location.hash || "";
  const resolved = resolveRoute(hash);
  if (!resolved) {
    navigate(defaultHashFor(state.user));
    return;
  }
  if (!resolved.route.roles.includes(state.user.role)) {
    toast("You do not have permission to open that page.", "warning");
    navigate(defaultHashFor(state.user));
    return;
  }

  if (!state.shellMounted) mountShell();
  updateShell(resolved.route);

  // Clean up the previous page (timers, maps, charts) and close any open modal.
  if (state.cleanup) {
    try { state.cleanup(); } catch { /* ignore cleanup errors */ }
    state.cleanup = null;
  }
  document.getElementById("modal-root").innerHTML = "";
  document.getElementById("sidebar")?.classList.remove("open");
  document.getElementById("sidebar-scrim")?.classList.remove("show");

  const content = document.getElementById("page-content");
  content.innerHTML = "";
  state.currentKey = resolved.route.key;
  window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });

  const ctx = {
    user: state.user,
    meta: state.meta,
    params: resolved.params,
    navigate,
    refreshUser: async () => {
      const data = await api.get("/api/auth/me");
      state.user = data.user;
      updateShell(ROUTES.find((r) => r.key === state.currentKey) || resolved.route);
      renderUserChip();
    },
    logout,
    /** Register cleanup from inside a page if needed (return value is preferred). */
    setCleanup: (fn) => { state.cleanup = fn; },
  };

  try {
    const cleanup = await resolved.route.load(content, ctx);
    if (seq !== routeSeq) {
      if (typeof cleanup === "function") cleanup();
      return;
    }
    state.cleanup = typeof cleanup === "function" ? cleanup : null;
  } catch (error) {
    if (seq !== routeSeq) return;
    if (error.status === 401) return; // handled by the global "sa:unauthorized" listener
    console.error(error);
    errorBox(content, error.message || "Could not load this page.", () => route());
  }
}

/* --------------------------------- Shell --------------------------------- */

function navMarkup(user) {
  const groups = [];
  for (const route of ROUTES) {
    if (!route.nav || !route.roles.includes(user.role)) continue;
    let group = groups.find((g) => g.name === route.group);
    if (!group) { group = { name: route.group, items: [] }; groups.push(group); }
    group.items.push(route);
  }
  return groups
    .map(
      (g) => `
      <div class="sidebar-section">${esc(g.name)}</div>
      ${g.items
        .map(
          (r) => `<a class="nav-item" data-route="${r.key}" href="${defaultLinkFor(r)}">${icon(r.icon, 18)}<span>${esc(r.labelFor ? r.labelFor(user) : r.label)}</span></a>`
        )
        .join("")}`
    )
    .join("");
}

function defaultLinkFor(route) {
  return route.key === "track" ? "#/dashboard" : `#/${route.key}`;
}

function renderUserChip() {
  const chip = document.getElementById("user-chip");
  if (!chip || !state.user) return;
  chip.innerHTML = `
    <span class="avatar">${esc(initials(state.user.name))}</span>
    <span class="u-meta">
      <span class="u-name">${esc(state.user.name)}</span><br />
      <span class="u-role">${esc(state.user.role === "hospital" ? `Hospital Staff${state.user.hospital_name ? ` · ${state.user.hospital_name}` : ""}` : state.user.role)}</span>
    </span>`;
}

function mountShell() {
  const app = document.getElementById("app");
  app.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar" id="sidebar">
        <div class="sidebar-brand">
          <div class="logo-mark">✚</div>
          <div>
            <strong>Smart Ambulance</strong>
            <span>Dispatch &amp; Hospital</span>
          </div>
        </div>
        <nav id="sidebar-nav" aria-label="Main navigation"></nav>
        <div class="sidebar-foot">
          <div class="sim-pill"><span class="dot"></span> Simulation ${state.meta ? esc(state.meta.simSpeedFactor) : 20}× live</div>
          <div>Academic decision-support prototype with <b>simulated data</b>. Not a replacement for emergency number <b>108</b>.</div>
        </div>
      </aside>
      <div class="sidebar-scrim" id="sidebar-scrim"></div>
      <div class="main">
        <header class="topbar">
          <button type="button" class="btn btn-ghost btn-icon hamburger" id="hamburger" aria-label="Toggle menu">${icon("menu", 20)}</button>
          <div class="grow">
            <h1 id="page-title">Dashboard</h1>
            <div class="subtitle" id="page-subtitle"></div>
          </div>
          <div class="topbar-actions">
            <button type="button" class="btn btn-ghost btn-icon" id="theme-toggle" aria-label="Toggle dark mode" title="Toggle dark / light mode"></button>
            <div class="user-chip" id="user-chip"></div>
            <button type="button" class="btn btn-ghost btn-icon" id="logout-btn" aria-label="Sign out" title="Sign out">${icon("logout", 18)}</button>
          </div>
        </header>
        <main class="content" id="page-content"></main>
      </div>
    </div>`;

  document.getElementById("sidebar-nav").innerHTML = navMarkup(state.user);
  renderUserChip();
  updateThemeButton();

  document.getElementById("hamburger").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("open");
    document.getElementById("sidebar-scrim").classList.toggle("show");
  });
  document.getElementById("sidebar-scrim").addEventListener("click", () => {
    document.getElementById("sidebar").classList.remove("open");
    document.getElementById("sidebar-scrim").classList.remove("show");
  });
  document.getElementById("theme-toggle").addEventListener("click", () => {
    toggleTheme();
    updateThemeButton();
  });
  document.getElementById("logout-btn").addEventListener("click", () => logout(true));
  state.shellMounted = true;
}

function updateThemeButton() {
  const btn = document.getElementById("theme-toggle");
  if (btn) btn.innerHTML = icon(getTheme() === "dark" ? "sun" : "moon", 18);
}

function updateShell(route) {
  if (!route || !state.user) return;
  const title = route.titleFor ? route.titleFor(state.user) : route.title;
  const subtitle = route.subtitleFor ? route.subtitleFor(state.user) : route.subtitle || "";
  document.getElementById("page-title").textContent = title;
  document.getElementById("page-subtitle").textContent = subtitle;
  document.title = `${title} · Smart Ambulance Dispatch`;
  document.querySelectorAll("#sidebar-nav .nav-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.route === route.key || (route.key === "track" && el.dataset.route === "dashboard"));
  });
}

/* --------------------------------- Auth ---------------------------------- */

function showLogin() {
  if (state.cleanup) {
    try { state.cleanup(); } catch { /* ignore */ }
    state.cleanup = null;
  }
  state.shellMounted = false;
  state.currentKey = null;
  document.getElementById("modal-root").innerHTML = "";
  renderLogin(document.getElementById("app"), { onLogin: handleLogin });
  document.title = "Sign in · Smart Ambulance Dispatch";
}

async function handleLogin(token, user) {
  setToken(token);
  state.token = token;
  state.user = user;
  if (!state.meta) state.meta = await api.get("/api/meta", { auth: false });
  toast(`Welcome, ${user.name}!`, "success");
  if (location.hash) route();
  else navigate(defaultHashFor(user));
}

function logout(showMessage = false) {
  setToken(null);
  state.token = null;
  state.user = null;
  state.shellMounted = false;
  state.currentKey = null;
  if (showMessage) toast("You have been signed out.", "info");
  if (location.hash) {
    history.replaceState(null, "", location.pathname + location.search);
  }
  showLogin();
}

/* --------------------------------- Boot ---------------------------------- */

initTheme();
window.addEventListener("hashchange", route);
window.addEventListener("sa:unauthorized", () => {
  if (!getToken()) return; // already on the login screen
  toast("Your session expired. Please sign in again.", "warning");
  logout(false);
});

// Re-sync the theme button if the theme was changed elsewhere.
window.addEventListener("sa:theme", updateThemeButton);

route();
