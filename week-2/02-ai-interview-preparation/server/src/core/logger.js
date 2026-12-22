/**
 * Tiny console logger. Every line passes through `redact()` so an API key can
 * never reach the terminal, even if a library puts one in an error message.
 */
const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/g, // Google API keys
  /AQ\.[0-9A-Za-z_.-]{20,}/g, // Google AI Studio keys (newer format)
  /tvly-[0-9A-Za-z_-]{10,}/g, // Tavily keys
  /sk-[0-9A-Za-z_-]{20,}/g,
];
const KEY_QUERY_PARAM = /([?&]key=)[^&\s"']+/g; // key passed as a URL query parameter

export function redact(value) {
  let text = typeof value === "string" ? value : safeStringify(value);
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, "[REDACTED]");
  return text.replace(KEY_QUERY_PARAM, "$1[REDACTED]");
}

export function truncate(text, max = 240) {
  const oneLine = String(text).replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max)}... (${oneLine.length} chars)` : oneLine;
}

function safeStringify(value) {
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return typeof value === "object" ? JSON.stringify(value) : String(value);
  } catch {
    return String(value);
  }
}

export function createLogger({ silent = false, sink = console } = {}) {
  const write = (level, parts) => {
    if (silent) return;
    const line = `${new Date().toISOString()} ${level.padEnd(5)} ${parts.map(redact).join(" ")}`;
    (level === "ERROR" ? sink.error : sink.log).call(sink, line);
  };
  return {
    info: (...parts) => write("INFO", parts),
    warn: (...parts) => write("WARN", parts),
    error: (...parts) => write("ERROR", parts),
  };
}
