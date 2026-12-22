/** Logs method, path, status and duration. Request bodies are never logged. */
export function createRequestLogger(logger) {
  return (req, res, next) => {
    const started = process.hrtime.bigint();
    res.on("finish", () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      logger.info(`[http] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${ms.toFixed(0)} ms)`);
    });
    next();
  };
}
