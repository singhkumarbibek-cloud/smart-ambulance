/**
 * pages/users.js — User Management (admin only).
 * Create accounts for admins, dispatchers and hospital staff; reset passwords; delete users.
 * Passwords are hashed with bcrypt on the server and never returned by the API.
 */
import { api } from "../api.js";
import {
  esc, icon, toast, openModal, confirmDialog, roleBadge, fmtDateTime, initials, debounce,
} from "../ui.js";

export async function renderUsers(container, ctx) {
  const { user } = ctx;
  let users = [];
  let hospitals = [];
  let search = "";
  let destroyed = false;

  container.innerHTML = `
    <div class="page-head">
      <div>
        <p>Approve self-registered accounts, create users and assign roles. <b>Admins</b> manage the whole system, <b>dispatchers</b> run the dispatch console, and <b>hospital staff</b> can update only their own hospital's beds, ICU beds and facilities.</p>
      </div>
      <div class="ph-actions"><button type="button" class="btn btn-primary" id="add-user-btn">${icon("plus", 16)} Add User</button></div>
    </div>
    <div class="banner warning mb-3 hidden" id="pending-banner">
      <span class="b-ico">🛡️</span>
      <span id="pending-text"></span>
    </div>
    <div class="card">
      <div class="table-tools">
        <div class="field" style="max-width:320px;flex:1">
          <input type="search" id="user-search" placeholder="Search by name, email, role or status…" aria-label="Search users" />
        </div>
        <span class="small muted" id="user-count"></span>
      </div>
      <div class="table-wrap">
        <table class="data">
          <thead>
            <tr>
              <th>User</th>
              <th>Email</th>
              <th>Role</th>
              <th>Status</th>
              <th>Linked hospital</th>
              <th>Created</th>
              <th class="right">Actions</th>
            </tr>
          </thead>
          <tbody id="user-body">
            <tr><td colspan="7"><div class="loading-box"><span class="spinner lg"></span><span>Loading users…</span></div></td></tr>
          </tbody>
        </table>
      </div>
    </div>`;

  const $ = (sel) => container.querySelector(sel);
  const bodyEl = $("#user-body");

  function renderRows() {
    const pendingCount = users.filter((u) => !u.is_approved).length;
    const pendingBanner = $("#pending-banner");
    pendingBanner.classList.toggle("hidden", pendingCount === 0);
    $("#pending-text").innerHTML = `<strong>${pendingCount} account request${pendingCount === 1 ? "" : "s"} awaiting approval.</strong> Pending accounts cannot sign in until you click <b>Approve</b>.`;

    const q = search.trim().toLowerCase();
    const filtered = users
      .filter((u) =>
        !q || [u.name, u.email, u.role, u.hospital_name || "", u.is_approved ? "active approved" : "pending approval"].some((v) =>
          String(v).toLowerCase().includes(q)
        )
      )
      .sort((a, b) => Number(a.is_approved) - Number(b.is_approved) || a.id - b.id);

    $("#user-count").textContent = `${filtered.length} of ${users.length} user${users.length === 1 ? "" : "s"}${pendingCount ? ` · ${pendingCount} pending` : ""}`;
    if (!filtered.length) {
      bodyEl.innerHTML = `<tr><td colspan="7"><div class="empty"><div class="e-ico">👤</div><strong>No users match your search</strong><span>Try a different name, email, role or status.</span></div></td></tr>`;
      return;
    }
    bodyEl.innerHTML = filtered.map((u) => {
      const self = u.id === user.id;
      return `
        <tr>
          <td>
            <div class="flex" style="gap:10px">
              <span class="avatar">${esc(initials(u.name))}</span>
              <div><strong>${esc(u.name)}</strong> ${self ? '<span class="badge outline">You</span>' : ""}<div class="tiny muted">ID #${u.id}</div></div>
            </div>
          </td>
          <td>${esc(u.email)}</td>
          <td>${roleBadge(u.role)}</td>
          <td>${u.is_approved
            ? '<span class="badge green"><span class="bdot"></span>Active</span>'
            : '<span class="badge amber"><span class="bdot"></span>Pending approval</span>'}</td>
          <td>${u.role === "hospital" ? esc(u.hospital_name || "— (not linked)") : '<span class="muted">—</span>'}</td>
          <td class="nowrap small muted">${esc(fmtDateTime(u.created_at))}</td>
          <td>
            <div class="actions">
              ${!u.is_approved ? `<button type="button" class="btn btn-primary btn-sm" data-approve="${u.id}" title="Approve ${esc(u.email)}">${icon("check", 14)} Approve</button>` : ""}
              <button type="button" class="btn btn-ghost btn-icon btn-sm" data-edit="${u.id}" title="Edit user" aria-label="Edit ${esc(u.name)}">${icon("edit", 15)}</button>
              <button type="button" class="btn btn-danger btn-icon btn-sm" data-delete="${u.id}" ${self ? 'disabled title="You cannot delete your own account"' : `title="Reject / delete user" aria-label="Delete ${esc(u.name)}"`}>${icon("trash", 15)}</button>
            </div>
          </td>
        </tr>`;
    }).join("");
  }

  async function load() {
    try {
      const [uData, hData] = await Promise.all([api.get("/api/users"), api.get("/api/hospitals")]);
      if (destroyed) return;
      users = uData.users;
      hospitals = hData.hospitals;
      renderRows();
    } catch (error) {
      if (destroyed || error.status === 401) return;
      bodyEl.innerHTML = `<tr><td colspan="7"><div class="empty"><div class="e-ico">⚠️</div><strong>Could not load users</strong><span>${esc(error.message)}</span><button type="button" class="btn btn-ghost btn-sm mt-1" id="retry-btn">Try again</button></div></td></tr>`;
      bodyEl.querySelector("#retry-btn")?.addEventListener("click", load);
    }
  }

  function openForm(existing = null) {
    const isEdit = Boolean(existing);
    const u = existing || { name: "", email: "", role: "dispatcher", hospital_id: hospitals[0]?.id || "", hospital_name: "" };

    const modal = openModal({
      title: isEdit ? `Edit ${u.name}` : "Add User",
      sub: isEdit ? "Leave the password blank to keep the current password." : "Create a new active account with a role and (for hospital staff) a linked hospital.",
      body: `
        <div class="banner danger inline-alert" id="user-alert"><span class="b-ico">⚠</span><span id="user-alert-text"></span></div>
        <form id="user-form" class="form-grid" novalidate autocomplete="off">
          <div class="field span-2">
            <label for="u-name">Full name</label>
            <input type="text" id="u-name" maxlength="80" placeholder="e.g. Dr. Kavya Rao" value="${esc(u.name)}" />
            <span class="err" id="err-name"></span>
          </div>
          <div class="field span-2">
            <label for="u-email">Email address</label>
            <input type="email" id="u-email" maxlength="120" placeholder="name@smartamb.org" value="${esc(u.email)}" />
            <span class="err" id="err-email"></span>
          </div>
          <div class="field">
            <label for="u-role">Role</label>
            <select id="u-role">
              <option value="dispatcher" ${u.role === "dispatcher" ? "selected" : ""}>Dispatcher</option>
              <option value="hospital" ${u.role === "hospital" ? "selected" : ""}>Hospital Staff</option>
              <option value="admin" ${u.role === "admin" ? "selected" : ""}>Admin</option>
            </select>
            <span class="hint" id="role-hint"></span>
            <span class="err" id="err-role"></span>
          </div>
          <div class="field" id="hospital-field">
            <label for="u-hospital">Linked hospital</label>
            <select id="u-hospital">
              ${hospitals.map((h) => `<option value="${h.id}" ${Number(u.hospital_id) === h.id ? "selected" : ""}>${esc(h.name)}</option>`).join("")}
            </select>
            <span class="err" id="err-hospital_id"></span>
          </div>
          <div class="field span-2">
            <label for="u-password">${isEdit ? "New password (optional)" : "Password"}</label>
            <input type="password" id="u-password" maxlength="100" autocomplete="new-password" placeholder="${isEdit ? "Leave blank to keep the current password" : "At least 8 characters"}" />
            <span class="hint">${isEdit ? "Only fill this to reset the password." : "Minimum 8 characters. Stored as a bcrypt hash."}</span>
            <span class="err" id="err-password"></span>
          </div>
        </form>`,
      footer: `
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="button" class="btn btn-primary" id="user-save-btn">${icon("check", 16)} ${isEdit ? "Save changes" : "Create user"}</button>`,
    });

    const alertEl = modal.el.querySelector("#user-alert");
    const alertText = modal.el.querySelector("#user-alert-text");
    const roleSel = modal.el.querySelector("#u-role");
    const hospField = modal.el.querySelector("#hospital-field");
    const saveBtn = modal.el.querySelector("#user-save-btn");

    function syncRoleUi() {
      const role = roleSel.value;
      hospField.classList.toggle("hidden", role !== "hospital");
      modal.el.querySelector("#role-hint").textContent = role === "admin"
        ? "Full access: fleet, hospitals, users, analytics & Testing and Evaluation."
        : role === "dispatcher"
          ? "Dispatch console, history & analytics (no fleet/user management or evaluation)."
          : "Can update only the linked hospital's beds, ICU beds and facilities.";
    }
    syncRoleUi();
    roleSel.addEventListener("change", syncRoleUi);

    async function save() {
      modal.el.querySelectorAll(".err").forEach((e) => { e.textContent = ""; });
      alertEl.classList.remove("show");
      const role = roleSel.value;
      const payload = {
        name: modal.el.querySelector("#u-name").value.trim(),
        email: modal.el.querySelector("#u-email").value.trim().toLowerCase(),
        role,
        hospital_id: role === "hospital" ? Number(modal.el.querySelector("#u-hospital").value) : null,
        password: modal.el.querySelector("#u-password").value,
      };
      let hasError = false;
      const fail = (field, msg) => { const el = modal.el.querySelector(`#err-${field}`); if (el) el.textContent = msg; hasError = true; };
      if (payload.name.length < 2) fail("name", "Enter the user's full name.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) fail("email", "Enter a valid email address.");
      if (role === "hospital" && (!Number.isInteger(payload.hospital_id) || payload.hospital_id < 1)) fail("hospital_id", "Select a hospital for this account.");
      if (!isEdit && payload.password.length < 8) fail("password", "Password must be at least 8 characters.");
      if (isEdit && payload.password !== "" && payload.password.length < 8) fail("password", "New password must be at least 8 characters.");
      if (hasError) return;

      saveBtn.disabled = true;
      const original = saveBtn.innerHTML;
      saveBtn.innerHTML = '<span class="spinner" style="border-top-color:#fff"></span> Saving…';
      try {
        if (isEdit) await api.put(`/api/users/${u.id}`, payload);
        else await api.post("/api/users", payload);
        modal.close();
        toast(isEdit ? `${payload.name} updated.` : `Account created for ${payload.email}.`, "success");
        await load();
      } catch (error) {
        if (error.fields) Object.entries(error.fields).forEach(([f, m]) => { const el = modal.el.querySelector(`#err-${f}`); if (el) el.textContent = m; });
        alertText.textContent = error.message || "Could not save the user.";
        alertEl.classList.add("show");
        saveBtn.disabled = false;
        saveBtn.innerHTML = original;
      }
    }

    saveBtn.addEventListener("click", save);
    modal.el.querySelector("#user-form").addEventListener("submit", (e) => { e.preventDefault(); save(); });
    setTimeout(() => modal.el.querySelector("#u-name").focus(), 60);
  }

  bodyEl.addEventListener("click", async (event) => {
    const approveBtn = event.target.closest("[data-approve]");
    const editBtn = event.target.closest("[data-edit]");
    const deleteBtn = event.target.closest("[data-delete]");
    if (approveBtn) {
      const u = users.find((x) => x.id === Number(approveBtn.dataset.approve));
      if (!u) return;
      const roleLabel = u.role === "hospital" ? `Hospital Staff${u.hospital_name ? ` · ${u.hospital_name}` : ""}` : "Dispatcher";
      const ok = await confirmDialog({
        title: "Approve account request?",
        message: `Approve <b>${esc(u.name)}</b> (${esc(u.email)}) as <b>${esc(roleLabel)}</b>? They will be able to sign in immediately after approval.`,
        confirmText: "Approve account",
        iconName: "shield",
      });
      if (!ok) return;
      try {
        await api.patch(`/api/users/${u.id}/approve`);
        toast(`${u.name} approved — they can sign in now.`, "success");
        await load();
      } catch (error) {
        toast(error.message, "error", 6000);
      }
    } else if (editBtn) {
      const u = users.find((x) => x.id === Number(editBtn.dataset.edit));
      if (u) openForm(u);
    } else if (deleteBtn) {
      const u = users.find((x) => x.id === Number(deleteBtn.dataset.delete));
      if (!u) return;
      const pending = !u.is_approved;
      const ok = await confirmDialog({
        title: pending ? "Reject account request?" : "Delete user account?",
        message: pending
          ? `Reject and delete the account request from <b>${esc(u.name)}</b> (${esc(u.email)})? They will not be able to sign in.`
          : `Delete <b>${esc(u.name)}</b> (${esc(u.email)}) permanently? They will no longer be able to sign in.`,
        confirmText: pending ? "Reject & delete" : "Delete user",
        danger: true,
        iconName: "trash",
      });
      if (!ok) return;
      try {
        await api.del(`/api/users/${u.id}`);
        toast(`${u.email} deleted.`, "success");
        await load();
      } catch (error) {
        toast(error.message, "error", 6000);
      }
    }
  });

  $("#add-user-btn").addEventListener("click", () => openForm(null));
  $("#user-search").addEventListener("input", debounce((e) => { search = e.target.value; renderRows(); }, 150));

  await load();
  return () => { destroyed = true; };
}
