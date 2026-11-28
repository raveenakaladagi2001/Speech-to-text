export const API_BASE = (import.meta.env.VITE_API_BASE || "").replace(/\/$/, "");
export const WS_BASE = (API_BASE || location.origin).replace(/^http/, "ws");

export class ApiError extends Error {
  constructor(message, fieldErrors = {}) {
    super(message);
    this.fieldErrors = fieldErrors;
  }
}

/** JSON helper. `raw` returns the Response; `rawBody` sends bytes (e.g. an audio file) with `contentType`. */
export async function api(path, { method = "GET", body, raw = false, rawBody, contentType } = {}) {
  let res;
  try {
    res = await fetch(
      API_BASE + path,
      rawBody
        ? { method, headers: { "Content-Type": contentType }, body: rawBody }
        : { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined },
    );
  } catch {
    throw new ApiError("Cannot reach the server. Check your connection.");
  }
  if (!res.ok) {
    let message = `Request failed (${res.status}).`;
    const fields = {};
    try {
      const data = await res.json();
      if (typeof data.detail === "string") message = data.detail;
      else if (Array.isArray(data.detail)) {
        for (const e of data.detail) {
          const field = e.loc?.[e.loc.length - 1];
          const msg = String(e.msg || "").replace(/^Value error, /, "");
          if (typeof field === "string") fields[field] = msg;
        }
        message = Object.values(fields)[0] || "Please check the form and try again.";
      }
    } catch {
      /* non-JSON error */
    }
    throw new ApiError(message, fields);
  }
  if (res.status === 204) return null;
  return raw ? res : res.json();
}
