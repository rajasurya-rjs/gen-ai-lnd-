import { once } from "node:events";
import { createLogger } from "../../src/core/logger.js";

/**
 * Starts the Express app on a random free port, sends one request with the
 * global fetch, and shuts the server down again.
 */
export async function request(app, { method = "POST", path, body, rawBody, headers = {} }) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  try {
    const init = { method, headers: { ...headers } };
    if (rawBody !== undefined) {
      init.body = rawBody;
      init.headers["content-type"] ??= "application/json";
    } else if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers["content-type"] = "application/json";
    }
    const res = await fetch(`http://127.0.0.1:${port}${path}`, init);
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: res.status, body: json, text };
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
}

/** Real logger (with redaction) that records lines in memory instead of printing them. */
export function createMemoryLogger() {
  const lines = [];
  const sink = { log: (line) => lines.push(line), error: (line) => lines.push(line) };
  return Object.assign(createLogger({ sink }), { lines });
}
