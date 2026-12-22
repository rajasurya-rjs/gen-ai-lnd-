/**
 * Application error types. Each carries the HTTP status the error middleware
 * should send, so controllers and services never build failure responses.
 */
export class AppError extends Error {
  constructor(status, message, { details, cause, code } = {}) {
    super(message, { cause });
    this.name = new.target.name;
    this.status = status;
    this.details = details;
    this.code = code;
  }
}

/** 400 - malformed input or a deterministic business rule failed. The model is never called. */
export class ValidationError extends AppError {
  constructor(message, details, code) {
    super(400, message, { details, code });
  }
}

/** 404 - unknown resource (goal, plan) or unknown route. */
export class NotFoundError extends AppError {
  constructor(message) {
    super(404, message);
  }
}

/** 409 - stale preview, referenced goal, or a preview identifier reused for different content. */
export class ConflictError extends AppError {
  constructor(message, code) {
    super(409, message, { code });
  }
}

/** 410 - an endpoint that was deliberately retired. */
export class GoneError extends AppError {
  constructor(message) {
    super(410, message);
  }
}

/**
 * 502 - the model call failed, timed out, returned nothing, or returned a plan
 * that breaks the deterministic day/hour budget even after one retry.
 * The client sees the public message; `reason` and `cause` are only logged.
 */
export class UpstreamError extends AppError {
  constructor(reason, { cause, publicMessage } = {}) {
    super(502, publicMessage ?? "The AI planner failed to produce a plan. No plan was saved. Please try again.", { cause });
    this.reason = reason;
  }
}

/** Thrown at startup when required environment variables are missing or invalid. */
export class ConfigError extends Error {
  constructor(problems) {
    super(
      "Invalid configuration:\n" +
        problems.map((p) => `  - ${p}`).join("\n") +
        "\nCopy .env.example to .env and fill in the values."
    );
    this.name = "ConfigError";
  }
}
