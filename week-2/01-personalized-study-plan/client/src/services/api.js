const base = import.meta.env.VITE_API_URL || "/api";

/** Error carrying the HTTP status and the API's error code (e.g. 409 STALE_PREVIEW). */
export class ApiError extends Error {
  constructor(message, status, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function api(path, method = "GET", body) {
  let res;
  try {
    res = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError("Cannot reach the StudyPilot API. Is the server running?", 0);
  }
  if (res.status === 204) return null;
  let data = null;
  try {
    data = await res.json();
  } catch {
    // non-JSON (e.g. proxy error page)
  }
  if (!res.ok) {
    const detail = data?.details?.map((d) => d.message).join("; ");
    throw new ApiError(
      [data?.error || `Request failed (HTTP ${res.status})`, detail].filter(Boolean).join(": "),
      res.status,
      data?.code,
      data?.details,
    );
  }
  return data;
}
