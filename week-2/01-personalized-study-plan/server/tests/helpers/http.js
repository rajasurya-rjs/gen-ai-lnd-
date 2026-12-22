import { once } from "node:events";
import { createLogger } from "../../src/core/logger.js";

/**
 * Starts the Express app on a random free port (once per test file) and sends
 * requests with the global fetch.
 */
export async function startServer(app) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  async function request({ method = "GET", path, body, rawBody, headers = {} }) {
    const init = { method, headers: { ...headers } };
    if (rawBody !== undefined) {
      init.body = rawBody;
      init.headers["content-type"] ??= "application/json";
    } else if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers["content-type"] = "application/json";
    }
    const res = await fetch(base + path, init);
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: res.status, body: json, text, headers: res.headers };
  }

  return {
    request,
    post: (path, body, extra = {}) => request({ method: "POST", path, body, ...extra }),
    get: (path) => request({ path }),
    patch: (path, body) => request({ method: "PATCH", path, body }),
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** Real logger (with redaction) that records lines in memory instead of printing them. */
export function createMemoryLogger() {
  const lines = [];
  const sink = { log: (line) => lines.push(line), error: (line) => lines.push(line) };
  return Object.assign(createLogger({ sink }), { lines });
}
