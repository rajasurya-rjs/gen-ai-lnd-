import { once } from "node:events";
import { createLogger } from "../../src/core/logger.js";

/** Starts the Express app on a random free port; returns { baseUrl, send(), close() }. */
export async function startServer(app) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    baseUrl,
    send: (options) => send(baseUrl, options),
    close: () => {
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

async function send(baseUrl, { method = "GET", path, body, rawBody, headers = {} }) {
  const init = { method, headers: { ...headers } };
  if (rawBody !== undefined) {
    init.body = rawBody;
    init.headers["content-type"] ??= "application/json";
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers["content-type"] = "application/json";
  }
  const res = await fetch(`${baseUrl}${path}`, init);
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, body: json, text };
}

/** One request against a fresh listener (like the week-1 helper). */
export async function request(app, options) {
  const server = await startServer(app);
  try {
    return await server.send(options);
  } finally {
    await server.close();
  }
}

/** Real logger (with redaction) that records lines in memory instead of printing them. */
export function createMemoryLogger() {
  const lines = [];
  const sink = { log: (line) => lines.push(line), error: (line) => lines.push(line) };
  return Object.assign(createLogger({ sink }), { lines });
}
