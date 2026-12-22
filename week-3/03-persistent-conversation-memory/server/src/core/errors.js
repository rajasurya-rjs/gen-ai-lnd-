/**
 * Application error types. Each carries the HTTP status the error middleware
 * should send, so controllers and services never touch `res` for failures.
 */
export class AppError extends Error {
  constructor(status, message, { details, cause } = {}) {
    super(message, { cause });
    this.name = new.target.name;
    this.status = status;
    this.details = details;
  }
}

/** 400 - the client sent something we refuse to forward to the model or the database. */
export class ValidationError extends AppError {
  constructor(message, details) {
    super(400, message, { details });
  }
}

/** 404 - unknown route or unknown conversation. */
export class NotFoundError extends AppError {
  constructor(message) {
    super(404, message);
  }
}

/**
 * 502 - the upstream AI call failed, timed out or produced no usable answer.
 * The client only ever sees the generic public message; `reason`/`cause` are logged.
 */
export class UpstreamError extends AppError {
  constructor(reason, { cause } = {}) {
    super(502, "AI service failed to produce a response. Please try again later.", { cause });
    this.reason = reason;
  }
}

/**
 * 500 - a MongoDB read or write failed (connection lost, timeout, write error).
 * Kept separate from UpstreamError so a database outage is never reported as a model failure.
 */
export class DatabaseError extends AppError {
  constructor(operation, { cause } = {}) {
    super(500, "Database operation failed. Please try again later.", { cause });
    this.operation = operation;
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
