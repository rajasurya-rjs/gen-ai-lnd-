import mongoose from "mongoose";
import { AppError, NotFoundError, UpstreamError } from "../core/errors.js";

/** Unknown routes become a JSON 404 instead of Express's HTML page. */
export function notFoundHandler(req, _res, next) {
  next(new NotFoundError(`Route ${req.method} ${req.path} not found`));
}

/** Single place that turns any error into a JSON `{ error, details? }` response with the right status. */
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
        logger.error(`[upstream] ${req.method} ${req.path}: ${err.reason}`, err.cause ? `| cause: ${err.cause.message ?? err.cause}` : "");
      } else {
        logger.warn(`[reject] ${req.method} ${req.path} -> ${err.status}: ${err.message}`);
      }
      const body = { error: err.message };
      if (err.details) body.details = err.details;
      return res.status(err.status).json(body);
    }
    // Defence in depth: request schemas run first, so these should not normally happen.
    if (err instanceof mongoose.Error.ValidationError || err instanceof mongoose.Error.CastError) {
      logger.warn(`[reject] ${req.method} ${req.path} -> 400 (mongoose ${err.name})`);
      return res.status(400).json({ error: "Invalid data", details: [{ field: err.path ?? "body", message: err.message }] });
    }
    logger.error(`[unhandled] ${req.method} ${req.path}: ${err?.name ?? "Error"}: ${err?.message ?? err}`);
    return res.status(500).json({ error: "Internal server error" });
  };
}
