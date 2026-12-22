import { AppError, NotFoundError, UpstreamError } from "../core/errors.js";

/** Unknown routes become a JSON 404 instead of Express's HTML page. */
export function notFoundHandler(req, _res, next) {
  next(new NotFoundError(`Route ${req.method} ${req.path} not found`));
}

/** Mongoose / MongoDB driver errors that mean "the database failed", not "bad input". */
function isDatabaseError(err) {
  const name = err?.name ?? "";
  return (
    name.startsWith("Mongo") || // MongoServerError, MongoNetworkError, MongoServerSelectionError, MongooseError ...
    name === "DocumentNotFoundError" ||
    name === "ParallelSaveError" ||
    name === "VersionError"
  );
}

/** Single place that turns any error into a JSON response with the right status. */
export function createErrorHandler(logger) {
  // Express recognises error middleware by its four parameters.
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, _next) => {
    if (err?.type === "entity.parse.failed") {
      return res.status(400).json({ error: "Malformed JSON in request body" });
    }
    if (err?.type === "entity.too.large") {
      return res.status(413).json({ error: "Request body is too large" });
    }
    if (err instanceof AppError) {
      if (err instanceof UpstreamError) {
        logger.error(
          `[upstream] ${req.method} ${req.path} -> 502: ${err.reason}`,
          err.cause ? `| cause: ${err.cause.name ?? "Error"}: ${String(err.cause.message ?? err.cause).slice(0, 300)}` : "",
        );
      }
      const body = { error: err.message };
      if (err.code) body.code = err.code;
      if (err.details) body.details = err.details;
      return res.status(err.status).json(body);
    }
    // Starter behaviour kept for the CRUD routes: schema validation / cast failures are client errors.
    if (err?.name === "ValidationError" || err?.name === "CastError") {
      return res.status(400).json({ error: err.message });
    }
    if (isDatabaseError(err)) {
      logger.error(`[db] ${req.method} ${req.path} -> 500: ${err.name}: ${String(err.message).slice(0, 300)}`);
      return res.status(500).json({ error: "Database error. Nothing was saved; please try again." });
    }
    logger.error(`[unhandled] ${req.method} ${req.path}:`, err?.stack ?? err);
    return res.status(500).json({ error: "Internal server error" });
  };
}
