/**
 * Application error types. Each one carries the HTTP status that the central
 * error middleware sends, so controllers and services never build failure
 * responses themselves.
 */
export class AppError extends Error {
  constructor(status, message, { details, cause } = {}) {
    super(message, { cause });
    this.name = new.target.name;
    this.status = status;
    this.details = details;
  }
}

/** 400: the request is invalid. Thrown before any database write or model call. */
export class ValidationError extends AppError {
  constructor(message, details) {
    super(400, message, { details });
  }
}

/** 404: unknown route or a record (profile) that does not exist. */
export class NotFoundError extends AppError {
  constructor(message) {
    super(404, message);
  }
}

/**
 * 502: the model provider failed, timed out, or returned output we cannot use
 * (empty, wrong question count, missing evaluation sections). The client sees a
 * generic message; the technical `reason` and `cause` are logged server-side.
 */
export class UpstreamError extends AppError {
  constructor(reason, { cause } = {}) {
    super(502, "AI service failed to produce a usable response. Nothing was saved. Please try again.", { cause });
    this.reason = reason;
  }
}

/** 500: MongoDB failed (connection lost, write rejected, query error). */
export class DatabaseError extends AppError {
  constructor(operation, { cause } = {}) {
    super(500, "Database error. Please try again later.", { cause });
    this.operation = operation;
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
