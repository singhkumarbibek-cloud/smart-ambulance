/**
 * pages/login.js — split-screen sign-in page with one-click demo credentials
 * and a public "Create account" request form (new accounts start pending and
 * become usable only after an Admin approves them from User Management).
 */
import { api } from "../api.js";
import { esc, icon, toast } from "../ui.js";

const DEMO_ACCOUNTS = [
  {
    role: "Dispatcher", email: "dispatcher@smartamb.org", password: "Dispatcher@123",
    desc: "Create emergencies, compare recommendations & confirm dispatch",
    icon: "🚑", bg: "var(--blue-soft)", color: "var(--blue)",
  },
  {
    role: "Admin", email: "admin@smartamb.org", password: "Admin@123",
    desc: "Approve accounts, manage fleet, hospitals, users, analytics & evaluation",
    icon: "🛡️", bg: "var(--red-soft)", color: "var(--red)",
  },
  {
    role: "Hospital Staff", email: "hospital@smartamb.org", password: "Hospital@123",
    desc: "Update Manipal Hospital, Hebbal beds, ICU & facilities",
    icon: "🏥", bg: "var(--green-soft)", color: "var(--green)",
  },
];

export function renderLogin(root, { onLogin }) {
  root.innerHTML = `
    <div class="login-wrap">
      <section class="login-hero">
        <div class="login-brand">
          <div class="logo-mark">✚</div>
          <div class="brand-text">
            <strong>SMART AMBULANCE DISPATCH</strong>
            <span>&amp; Hospital Recommendation System</span>
          </div>
        </div>

        <div>
          <h1>Faster emergency response with <em>data-driven</em> dispatch decisions.</h1>
          <p class="lead">
            Enter an emergency once. The system ranks the nearest available ambulances and the most suitable
            hospitals, shows the total time to treatment, and tracks the dispatched ambulance live.
          </p>
          <div class="login-features">
            <div class="login-feature">
              <div class="fi">🚑</div>
              <div><strong>Ambulance engine</strong><span>Only Available units · ETA score · ALS preference for Critical, Heart Attack &amp; Stroke</span></div>
            </div>
            <div class="login-feature">
              <div class="fi">🏥</div>
              <div><strong>Hospital engine</strong><span>Required facilities, free beds &amp; ICU as hard filters · low-bed penalty · best partial match warning</span></div>
            </div>
            <div class="login-feature">
              <div class="fi">📍</div>
              <div><strong>Live tracking simulation</strong><span>Ambulance moves along the route at ≈20× speed; status updates automatically until completion</span></div>
            </div>
            <div class="login-feature">
              <div class="fi">🧪</div>
              <div><strong>Testing &amp; evaluation (Admin only)</strong><span>10 pre-loaded scenarios compare prototype decision time against manual selection time</span></div>
            </div>
          </div>
        </div>

        <div class="hero-foot">
          Academic societal-project prototype (SDG 3 — Good Health &amp; Well-being) with <b>simulated data</b>.
          Decision-support only — <b>not a replacement for India's emergency helpline 108</b>.
        </div>
      </section>

      <section class="login-panel">
        <div class="login-card">
          <div class="card card-pad">
            <div class="flex" style="gap:10px;margin-bottom:6px">
              <span class="stat-ico red" style="width:34px;height:34px;border-radius:10px;display:grid;place-items:center">${icon("shield", 18)}</span>
              <div>
                <h2 id="auth-heading">Sign in to continue</h2>
                <p class="small muted" id="auth-sub">Use a demo account below or your own credentials.</p>
              </div>
            </div>

            <div class="auth-tabs" role="tablist" aria-label="Sign in or create account">
              <button type="button" class="auth-tab active" id="tab-signin" role="tab" aria-selected="true">Sign in</button>
              <button type="button" class="auth-tab" id="tab-signup" role="tab" aria-selected="false">Create account</button>
            </div>

            <!-- ------------------------------ Sign in ------------------------------ -->
            <div id="signin-view">
              <div class="banner success inline-alert" id="login-notice">
                <span class="b-ico">✓</span><span id="login-notice-text"></span>
              </div>

              <div class="banner danger inline-alert" id="login-alert">
                <span class="b-ico">⚠</span><span id="login-alert-text"></span>
              </div>

              <form id="login-form" novalidate class="stack" autocomplete="on">
                <div class="field">
                  <label for="login-email">Email address</label>
                  <input type="email" id="login-email" name="email" placeholder="name@smartamb.org" autocomplete="username" required />
                </div>
                <div class="field">
                  <label for="login-password">Password</label>
                  <div style="position:relative">
                    <input type="password" id="login-password" name="password" placeholder="Enter your password" autocomplete="current-password" required style="padding-right:44px" />
                    <button type="button" id="toggle-password" aria-label="Show password" title="Show / hide password"
                      style="position:absolute;right:6px;top:50%;transform:translateY(-50%);border:none;background:transparent;color:var(--muted);cursor:pointer;padding:6px;display:grid;place-items:center">
                      ${icon("eye", 17)}
                    </button>
                  </div>
                </div>
                <button type="submit" class="btn btn-primary btn-lg btn-block" id="login-submit">Sign in</button>
              </form>

              <div class="login-demo-title">Demo accounts — click to fill</div>
              <div id="demo-list">
                ${DEMO_ACCOUNTS.map(
                  (a, i) => `
                  <button type="button" class="demo-account" data-demo="${i}">
                    <span class="da-icon" style="background:${a.bg};color:${a.color}">${a.icon}</span>
                    <span class="grow">
                      <strong>${esc(a.role)} · ${esc(a.email)}</strong>
                      <span>${esc(a.desc)} · password: <code>${esc(a.password)}</code></span>
                    </span>
                    <span class="da-fill">Use</span>
                  </button>`
                ).join("")}
              </div>
              <p class="login-note mt-2">
                Passwords are stored as bcrypt hashes. Failed logins are rate-limited (10 per 15 minutes per IP).
                All names, vehicles, hospitals and dispatches in this project are <b>simulated for academic demonstration</b>.
              </p>
            </div>

            <!-- --------------------------- Create account -------------------------- -->
            <div id="signup-view" class="hidden">
              <div class="banner info" style="margin-bottom:14px">
                <span class="b-ico">🛡️</span>
                <span><strong>Admin approval required.</strong> Create a Dispatcher or Hospital Staff account request. You can sign in only after an Admin approves it. Admin accounts are created by an existing admin in User Management.</span>
              </div>

              <div class="banner danger inline-alert" id="signup-alert">
                <span class="b-ico">⚠</span><span id="signup-alert-text"></span>
              </div>

              <form id="signup-form" class="stack" novalidate autocomplete="off">
                <div class="field">
                  <label for="su-name">Full name</label>
                  <input type="text" id="su-name" maxlength="80" placeholder="e.g. Dr. Kavita Rao" autocomplete="name" />
                  <span class="err" id="err-su-name"></span>
                </div>
                <div class="field">
                  <label for="su-email">Email address</label>
                  <input type="email" id="su-email" maxlength="120" placeholder="name@smartamb.org" autocomplete="email" />
                  <span class="err" id="err-su-email"></span>
                </div>
                <div class="field">
                  <label for="su-role">Requested role</label>
                  <select id="su-role">
                    <option value="dispatcher">Dispatcher</option>
                    <option value="hospital">Hospital Staff</option>
                  </select>
                  <span class="hint" id="su-role-hint"></span>
                  <span class="err" id="err-su-role"></span>
                </div>
                <div class="field hidden" id="su-hospital-field">
                  <label for="su-hospital">Hospital you work at</label>
                  <select id="su-hospital">
                    <option value="">Loading hospitals…</option>
                  </select>
                  <span class="err" id="err-su-hospital"></span>
                </div>
                <div class="field">
                  <label for="su-password">Password</label>
                  <input type="password" id="su-password" maxlength="100" placeholder="At least 8 characters" autocomplete="new-password" />
                  <span class="hint">Minimum 8 characters. Stored as a bcrypt hash.</span>
                  <span class="err" id="err-su-password"></span>
                </div>
                <div class="field">
                  <label for="su-confirm">Confirm password</label>
                  <input type="password" id="su-confirm" maxlength="100" placeholder="Re-enter your password" autocomplete="new-password" />
                  <span class="err" id="err-su-confirm"></span>
                </div>
                <button type="submit" class="btn btn-primary btn-lg btn-block" id="signup-submit">${icon("check", 16)} Create account request</button>
              </form>

              <div id="signup-success" class="hidden">
                <div class="banner success" style="margin-bottom:14px">
                  <span class="b-ico">✓</span>
                  <span id="signup-success-text"></span>
                </div>
                <button type="button" class="btn btn-primary btn-block" id="signup-goto-signin">Go to Sign in</button>
              </div>
            </div>
          </div>
          <p class="login-note mt-2 center">Smart Ambulance Dispatch &amp; Hospital Recommendation System · SDG 3 prototype</p>
        </div>
      </section>
    </div>`;

  /* ------------------------------ Sign in logic ----------------------------- */
  const $ = (sel) => root.querySelector(sel);
  const emailInput = $("#login-email");
  const passwordInput = $("#login-password");
  const submitBtn = $("#login-submit");
  const alertBox = $("#login-alert");
  const alertText = $("#login-alert-text");
  const noticeBox = $("#login-notice");
  const noticeText = $("#login-notice-text");

  function showError(message) {
    noticeBox.classList.remove("show");
    alertText.textContent = message;
    alertBox.classList.add("show");
  }
  function hideError() {
    alertBox.classList.remove("show");
  }
  function clearInvalid() {
    emailInput.classList.remove("invalid");
    passwordInput.classList.remove("invalid");
  }

  root.querySelectorAll("[data-demo]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const account = DEMO_ACCOUNTS[Number(btn.dataset.demo)];
      emailInput.value = account.email;
      passwordInput.value = account.password;
      clearInvalid();
      hideError();
      passwordInput.focus();
      toast(`${account.role} credentials filled — press "Sign in".`, "info", 2200);
    });
  });

  $("#toggle-password").addEventListener("click", () => {
    passwordInput.type = passwordInput.type === "password" ? "text" : "password";
  });

  [emailInput, passwordInput].forEach((input) => input.addEventListener("input", () => {
    input.classList.remove("invalid");
    hideError();
    noticeBox.classList.remove("show");
  }));

  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    hideError();
    clearInvalid();

    const email = emailInput.value.trim().toLowerCase();
    const password = passwordInput.value;
    if (!email) {
      emailInput.classList.add("invalid");
      emailInput.focus();
      showError("Please enter your email address.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      emailInput.classList.add("invalid");
      emailInput.focus();
      showError("Please enter a valid email address.");
      return;
    }
    if (!password) {
      passwordInput.classList.add("invalid");
      passwordInput.focus();
      showError("Please enter your password.");
      return;
    }

    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner" style="border-top-color:#fff"></span> Signing in…';
    try {
      const data = await api.post("/api/auth/login", { email, password }, { auth: false });
      await onLogin(data.token, data.user);
    } catch (error) {
      showError(error.message || "Sign in failed. Please try again.");
      submitBtn.disabled = false;
      submitBtn.textContent = "Sign in";
      passwordInput.focus();
      passwordInput.select();
    }
  });

  /* ----------------------------- Create account UI -------------------------- */
  const signinView = $("#signin-view");
  const signupView = $("#signup-view");
  const tabSignin = $("#tab-signin");
  const tabSignup = $("#tab-signup");
  const heading = $("#auth-heading");
  const sub = $("#auth-sub");
  const signupForm = $("#signup-form");
  const signupAlert = $("#signup-alert");
  const signupAlertText = $("#signup-alert-text");
  const signupSuccess = $("#signup-success");
  const signupSuccessText = $("#signup-success-text");
  const signupSubmit = $("#signup-submit");
  const signupSubmitDefault = signupSubmit.innerHTML;
  const roleSel = $("#su-role");
  const hospField = $("#su-hospital-field");
  const hospSel = $("#su-hospital");
  const roleHint = $("#su-role-hint");

  let hospitalsLoaded = false;
  let hospitalsLoading = false;
  let lastSignupEmail = "";

  function setMode(mode) {
    const isSignup = mode === "signup";
    tabSignin.classList.toggle("active", !isSignup);
    tabSignup.classList.toggle("active", isSignup);
    tabSignin.setAttribute("aria-selected", String(!isSignup));
    tabSignup.setAttribute("aria-selected", String(isSignup));
    signinView.classList.toggle("hidden", isSignup);
    signupView.classList.toggle("hidden", !isSignup);
    heading.textContent = isSignup ? "Create your account" : "Sign in to continue";
    sub.textContent = isSignup
      ? "Submit an account request — an Admin must approve it before first sign in."
      : "Use a demo account below or your own credentials.";
    hideError();
    if (isSignup) {
      loadHospitals();
      setTimeout(() => {
        if (!signupForm.classList.contains("hidden")) $("#su-name").focus();
      }, 60);
    }
  }

  tabSignin.addEventListener("click", () => setMode("signin"));
  tabSignup.addEventListener("click", () => setMode("signup"));

  function syncSignupRole() {
    const isHospital = roleSel.value === "hospital";
    hospField.classList.toggle("hidden", !isHospital);
    roleHint.textContent = isHospital
      ? "Hospital staff can update only the linked hospital's beds, ICU beds and facilities."
      : "Dispatchers create emergencies, confirm dispatches and view history.";
    if (isHospital) loadHospitals();
  }

  async function loadHospitals() {
    if (hospitalsLoaded || hospitalsLoading) return;
    hospitalsLoading = true;
    try {
      const data = await api.get("/api/auth/hospitals", { auth: false });
      if (Array.isArray(data.hospitals) && data.hospitals.length) {
        hospSel.innerHTML = data.hospitals
          .map((h) => `<option value="${h.id}">${esc(h.name)} — ${esc(h.area)}</option>`)
          .join("");
        hospitalsLoaded = true;
      } else {
        hospSel.innerHTML = '<option value="">No hospitals available</option>';
      }
    } catch {
      hospSel.innerHTML = '<option value="">Could not load hospitals — retry by re-selecting Hospital Staff</option>';
    } finally {
      hospitalsLoading = false;
    }
  }

  roleSel.addEventListener("change", () => {
    clearSignupErr("su-role");
    syncSignupRole();
  });

  function clearSignupErr(errId) {
    const el = root.querySelector(`#err-${errId}`);
    if (el) el.textContent = "";
  }
  function clearSignupErrors() {
    ["su-name", "su-email", "su-role", "su-hospital", "su-password", "su-confirm"].forEach(clearSignupErr);
    signupAlert.classList.remove("show");
  }
  function hideSignupAlert() {
    signupAlert.classList.remove("show");
  }
  function showSignupAlert(message) {
    signupAlertText.textContent = message;
    signupAlert.classList.add("show");
  }

  signupForm.addEventListener("input", (event) => {
    if (event.target.id) clearSignupErr(event.target.id);
    hideSignupAlert();
  });
  signupForm.addEventListener("change", (event) => {
    if (event.target.id) clearSignupErr(event.target.id);
    hideSignupAlert();
  });

  function resetSignupForm() {
    signupForm.reset();
    clearSignupErrors();
    signupForm.classList.remove("hidden");
    signupSuccess.classList.add("hidden");
    signupSubmit.disabled = false;
    signupSubmit.innerHTML = signupSubmitDefault;
    syncSignupRole();
  }

  signupForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearSignupErrors();

    const name = $("#su-name").value.trim();
    const email = $("#su-email").value.trim().toLowerCase();
    const role = roleSel.value;
    const hospitalId = hospSel.value ? Number(hospSel.value) : 0;
    const password = $("#su-password").value;
    const confirm = $("#su-confirm").value;

    let hasError = false;
    let firstInvalid = null;
    function fail(errId, message) {
      const el = root.querySelector(`#err-${errId}`);
      if (el) el.textContent = message;
      if (!firstInvalid) firstInvalid = root.querySelector(`#${errId}`);
      hasError = true;
    }

    if (name.length < 2 || name.length > 80) fail("su-name", "Enter your full name (2–80 characters).");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) fail("su-email", "Enter a valid email address.");
    if (role === "hospital" && (!Number.isInteger(hospitalId) || hospitalId < 1)) {
      fail("su-hospital", "Select the hospital you work at.");
    }
    if (password.length < 8) fail("su-password", "Password must be at least 8 characters long.");
    else if (password.length > 100) fail("su-password", "Password must be at most 100 characters long.");
    if (confirm !== password) fail("su-confirm", "Passwords do not match.");
    if (hasError) {
      firstInvalid?.focus();
      return;
    }

    signupSubmit.disabled = true;
    signupSubmit.innerHTML = '<span class="spinner" style="border-top-color:#fff"></span> Submitting request…';
    try {
      const data = await api.post(
        "/api/auth/register",
        { name, email, role, hospital_id: role === "hospital" ? hospitalId : null, password },
        { auth: false }
      );
      lastSignupEmail = email;
      signupForm.classList.add("hidden");
      signupSuccess.classList.remove("hidden");
      signupSuccessText.innerHTML = `<strong>Request sent!</strong> ${esc(data.message || "Your account request is pending admin approval.")} We will allow sign in for <b>${esc(email)}</b> once an Admin approves it.`;
      toast("Account request submitted — waiting for Admin approval.", "success", 3500);
    } catch (error) {
      const fieldToErr = {
        name: "su-name",
        email: "su-email",
        role: "su-role",
        hospital_id: "su-hospital",
        password: "su-password",
      };
      if (error.fields) {
        for (const [field, message] of Object.entries(error.fields)) {
          const errId = fieldToErr[field];
          if (errId) root.querySelector(`#err-${errId}`).textContent = message;
        }
      }
      showSignupAlert(error.message || "Could not submit the account request. Please try again.");
      signupSubmit.disabled = false;
      signupSubmit.innerHTML = signupSubmitDefault;
    }
  });

  $("#signup-goto-signin").addEventListener("click", () => {
    const email = lastSignupEmail;
    resetSignupForm();
    setMode("signin");
    if (email) emailInput.value = email;
    noticeText.innerHTML = `<strong>Account request sent.</strong> An Admin must approve it before you can sign in${email ? ` as <b>${esc(email)}</b>` : ""}.`;
    noticeBox.classList.add("show");
    passwordInput.focus();
  });

  syncSignupRole();
  loadHospitals();
}
