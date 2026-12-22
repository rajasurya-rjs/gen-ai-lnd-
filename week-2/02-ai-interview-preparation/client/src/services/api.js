// Small fetch helper (same shape as StudyPilot's services/api.js). Every page
// loads its data from the Express API; nothing is kept in localStorage, so a
// browser refresh shows exactly what MongoDB holds.
const base = import.meta.env.VITE_API_URL || "/api";

export class ApiError extends Error {
  constructor(message, status, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export async function api(path, method = "GET", body) {
  let res;
  try {
    res = await fetch(base + path, {
      method,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError("Cannot reach the API server. Is it running on port 4202?", 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data?.details);
  return data;
}

export const profilesApi = {
  list: () => api("/profiles"),
  create: (profile) => api("/profiles", "POST", profile),
  reviews: (id) => api(`/profiles/${id}/reviews`),
  practiceSets: (id) => api(`/profiles/${id}/practice-sets`),
};

export const practiceApi = {
  generate: (profileId, questionCount) => api("/practice/generate", "POST", { profileId, questionCount }),
  review: (payload) => api("/practice/review", "POST", payload),
};
