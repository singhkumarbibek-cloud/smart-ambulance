/**
 * api.js — thin fetch wrapper around the REST API.
 *  - stores the JWT in localStorage ("sa_token"),
 *  - adds the Authorization header automatically,
 *  - converts error responses into ApiError { message, status, fields },
 *  - broadcasts "sa:unauthorized" on 401 so the app can return to the login page.
 */
const TOKEN_KEY = "sa_token";

export class ApiError extends Error {
  constructor(message, status = 0, fields = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields || {};
  }
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request(method, path, body, { auth = true, raw = false } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("Cannot reach the server. Is it still running on port 3000?", 0);
  }

  if (raw) {
    if (!response.ok) {
      let data = null;
      try { data = await response.json(); } catch { /* ignore */ }
      if (response.status === 401) window.dispatchEvent(new CustomEvent("sa:unauthorized"));
      throw new ApiError((data && data.error) || `Request failed (${response.status}).`, response.status, data && data.fields);
    }
    return { blob: await response.blob(), headers: response.headers };
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { /* non-JSON response */ }
  }

  if (!response.ok) {
    if (response.status === 401 && !path.includes("/api/auth/login")) {
      window.dispatchEvent(new CustomEvent("sa:unauthorized"));
    }
    throw new ApiError(
      (data && data.error) || `Request failed (${response.status}).`,
      response.status,
      data && data.fields
    );
  }
  return data;
}

export const api = {
  get: (path, opts) => request("GET", path, undefined, opts),
  post: (path, body, opts) => request("POST", path, body ?? {}, opts),
  put: (path, body) => request("PUT", path, body ?? {}),
  patch: (path, body) => request("PATCH", path, body ?? {}),
  del: (path) => request("DELETE", path),
  download: (path) => request("GET", path, undefined, { raw: true }),

  /** Download a blob as a file (used for CSV exports). */
  async saveFile(path, fallbackName) {
    const { blob, headers } = await request("GET", path, undefined, { raw: true });
    const disposition = headers.get("content-disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match ? match[1] : fallbackName;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return filename;
  },
};

export function buildQuery(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== "") search.set(key, String(value).trim());
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}
