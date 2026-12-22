/**
 * Application error types. Each carries the HTTP status the error middleware
 * should send, so controllers and services never build failure responses.
 */
export class AppError extends Error {
  constructor(status, message, { details, cause } = {}) {
    super(message, { cause });
    this.name = new.target.name;
    this.status = status;
    this.details = details;
  }
}

/** 400 - malformed id, invalid body, text too long, missing criteria. */
export class ValidationError extends AppError {
  constructor(message, details) {
    super(400, message, { details });
  }
}

/** 404 - unknown route, or a referenced rubric / submission / review does not exist. */
export class NotFoundError extends AppError {
  constructor(message) {
    super(404, message);
  }
}

/** 409 - the request conflicts with the current state (e.g. the review is already approved). */
export class ConflictError extends AppError {
  constructor(message) {
    super(409, message);
  }
}

/**
 * 502 - the model call failed, timed out, returned nothing, or its draft failed
 * the deterministic post-check twice. The client sees only the generic public
 * message; `reason` and `cause` are logged server-side.
 */
export class UpstreamError extends AppError {
  constructor(reason, { cause, details } = {}) {
    super(502, "AI service failed to produce a usable draft review. No review was saved. Please try again.", { cause, details });
    this.reason = reason;
  }
}

/** Thrown at startup when required environment variables are missing/invalid. */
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
