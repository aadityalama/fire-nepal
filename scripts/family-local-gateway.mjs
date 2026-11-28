#!/usr/bin/env node
/**
 * Tiny Kong-like proxy for isolated local Family Reminders testing.
 * Forwards /auth/v1/* → GoTrue and /rest/v1/* → PostgREST.
 * Does NOT touch production. Bind: 127.0.0.1 only.
 */
import http from "node:http";

const GATEWAY_PORT = Number(process.env.FAMILY_LOCAL_GATEWAY_PORT || 54321);
const AUTH_ORIGIN = process.env.FAMILY_LOCAL_AUTH_URL || "http://127.0.0.1:9999";
const REST_ORIGIN = process.env.FAMILY_LOCAL_REST_URL || "http://127.0.0.1:3001";

function proxy(req, res, targetBase, stripPrefix) {
  const u = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
  const path = u.pathname.startsWith(stripPrefix)
    ? u.pathname.slice(stripPrefix.length) || "/"
    : u.pathname;
  const target = new URL(path + u.search, targetBase);
  const headers = { ...req.headers, host: target.host };
  const upstream = http.request(
    target,
    { method: req.method, headers },
    (up) => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", (err) => {
    res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "upstream_error", message: String(err.message || err) }));
  });
  req.pipe(upstream);
}

const server = http.createServer((req, res) => {
  const path = req.url || "/";
  if (path.startsWith("/auth/v1")) return proxy(req, res, AUTH_ORIGIN, "/auth/v1");
  if (path.startsWith("/rest/v1")) return proxy(req, res, REST_ORIGIN, "/rest/v1");
  if (path === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, auth: AUTH_ORIGIN, rest: REST_ORIGIN }));
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not_found" }));
});

server.listen(GATEWAY_PORT, "127.0.0.1", () => {
  console.log(
    JSON.stringify({
      ok: true,
      gateway: `http://127.0.0.1:${GATEWAY_PORT}`,
      auth: AUTH_ORIGIN,
      rest: REST_ORIGIN,
    }),
  );
});
