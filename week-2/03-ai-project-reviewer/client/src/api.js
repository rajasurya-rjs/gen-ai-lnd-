const BASE = import.meta.env.VITE_API_URL || "/api";

/** Error carrying the HTTP status and the server's `details` list. */
export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

async function call(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Cannot reach the API server. Is it running on port 4203?");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data?.details);
  return data;
}

export const api = {
  listRubrics: () => call("/rubrics"),
  createRubric: (rubric) => call("/rubrics", { method: "POST", body: rubric }),
  listSubmissions: () => call("/submissions"),
  createSubmission: (submission) => call("/submissions", { method: "POST", body: submission }),
  getReviews: (submissionId) => call(`/submissions/${submissionId}/reviews`),
  generateDraft: (submissionId) => call(`/submissions/${submissionId}/reviews`, { method: "POST" }),
  approveReview: (reviewId, finalFeedback) => call(`/reviews/${reviewId}/approve`, { method: "PATCH", body: { finalFeedback } }),
};
