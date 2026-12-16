import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const http = require("http");
const https = require("https");

const {
  QBITTORRENT_PROXY_PATH,
  createQbittorrentProxyHandler,
  validateQbittorrentTarget,
  isLinkLocalHostname,
  extractSid
} = require(path.join(rootDir, "services", "webos", "src", "qbittorrentProxy.js"));
const handler = createQbittorrentProxyHandler();

const originalHttpRequest = http.request;
const originalHttpsRequest = https.request;
const upstreamCalls = [];
let upstreamResolver = () => ({ statusCode: 200, headers: {}, chunks: ["{}"] });

function makeUpstreamRequest(options, callback) {
  upstreamCalls.push(options);
  const request = new EventEmitter();
  request.write = () => {};
  request.destroy = () => {};
  request.abort = () => {};
  request.setTimeout = (_ms, onTimeout) => {
    if (String(options.hostname || "").includes("timeout")) {
      setImmediate(() => onTimeout());
    }
  };
  request.end = () => {
    if (String(options.hostname || "").includes("timeout")) {
      return;
    }
    const spec = upstreamResolver(options) || {};
    const response = new EventEmitter();
    response.statusCode = Number(spec.statusCode || 0);
    response.headers = spec.headers || {};
    response.resume = () => {};
    response.destroy = () => {};
    callback(response);
    for (const chunk of spec.chunks || []) {
      response.emit("data", Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    if (spec.emitEnd !== false) {
      response.emit("end");
    }
  };
  return request;
}

function invokeProxy(payload, options = {}) {
  const request = new EventEmitter();
  request.method = options.method || "POST";
  request.url = options.url || QBITTORRENT_PROXY_PATH;
  request.destroy = () => {};
  let resolveResponse;
  const responsePromise = new Promise((resolve) => {
    resolveResponse = resolve;
  });
  const response = {
    headersSent: false,
    writeHead(statusCode, headers) {
      this.statusCode = statusCode;
      this.headers = headers;
      this.headersSent = true;
    },
    end(body) {
      resolveResponse({
        statusCode: this.statusCode,
        headers: this.headers || {},
        body: String(body ?? "")
      });
    }
  };
  const handled = handler(request, response);
  if (handled && options.sendBody !== false) {
    const raw = options.rawBody !== undefined ? options.rawBody : JSON.stringify(payload || {});
    request.emit("data", Buffer.from(raw));
    request.emit("end");
  }
  return { handled, responsePromise };
}

test.beforeEach(() => {
  upstreamCalls.length = 0;
  upstreamResolver = () => ({ statusCode: 200, headers: {}, chunks: ["{}"] });
  http.request = makeUpstreamRequest;
  https.request = makeUpstreamRequest;
});

test.after(() => {
  http.request = originalHttpRequest;
  https.request = originalHttpsRequest;
});

test("qbittorrent target validation blocks link-local, metadata and non-/api/v2 targets", () => {
  assert.equal(isLinkLocalHostname("169.254.169.254"), true);
  assert.equal(isLinkLocalHostname("fe80::1"), true);
  assert.equal(isLinkLocalHostname("::ffff:169.254.169.254"), true);
  assert.equal(isLinkLocalHostname("metadata.google.internal"), true);
  assert.equal(isLinkLocalHostname("192.168.1.10"), false);

  const blocked = validateQbittorrentTarget({
    baseUrl: "http://169.254.169.254",
    path: "/api/v2/app/version"
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.statusCode, 403);

  assert.equal(
    validateQbittorrentTarget({
      baseUrl: "http://user:pass@192.168.1.10:8080",
      path: "/api/v2/app/version"
    }).ok,
    false
  );
  assert.equal(
    validateQbittorrentTarget({ baseUrl: "ftp://192.168.1.10", path: "/api/v2/app/version" }).ok,
    false
  );
  assert.equal(
    validateQbittorrentTarget({ baseUrl: "http://192.168.1.10:8080", path: "/api/v2/../secret" })
      .ok,
    false
  );
  assert.equal(
    validateQbittorrentTarget({
      baseUrl: "http://192.168.1.10:8080",
      path: "/api/v2/%2e%2e/secret"
    }).ok,
    false
  );
  assert.equal(
    validateQbittorrentTarget({ baseUrl: "http://192.168.1.10:8080", path: "/query/secret" }).ok,
    false
  );
  assert.equal(
    validateQbittorrentTarget({
      baseUrl: "http://192.168.1.10:8080",
      path: "/api/v2/app/version",
      method: "DELETE"
    }).ok,
    false
  );

  const allowed = validateQbittorrentTarget({
    baseUrl: "http://192.168.1.10:8080/qb/",
    path: "api/v2/app/version",
    query: { filter: "all" }
  });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.path, "/qb/api/v2/app/version?filter=all");
  assert.equal(allowed.hostname, "192.168.1.10");
  assert.equal(allowed.port, "8080");
});

test("extractSid reads the SID cookie from set-cookie headers", () => {
  assert.equal(extractSid("SID=abc123; HttpOnly; Path=/"), "abc123");
  assert.equal(extractSid(["foo=bar; Path=/", "SID=xyz789; Path=/"]), "xyz789");
  assert.equal(extractSid(""), "");
});

test("proxy rejects redirects instead of following them", async () => {
  upstreamResolver = (options) => {
    if (String(options.hostname).includes("redirect")) {
      return {
        statusCode: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data" },
        chunks: []
      };
    }
    return { statusCode: 200, headers: {}, chunks: ["{}"] };
  };
  const { handled, responsePromise } = invokeProxy({
    baseUrl: "http://redirect.local:8080",
    path: "/api/v2/app/version"
  });
  assert.equal(handled, true);
  const result = await responsePromise;
  assert.equal(result.statusCode, 502);
  assert.deepEqual(JSON.parse(result.body), { ok: false, error: "Redirects are not allowed" });
  assert.equal(upstreamCalls.length, 1);
});

test("proxy rejects responses larger than 2 MiB and settles once", async () => {
  upstreamResolver = () => ({
    statusCode: 200,
    headers: { "content-type": "application/json" },
    chunks: [Buffer.alloc(1024 * 1024), Buffer.alloc(1024 * 1024 + 128)],
    emitEnd: false
  });
  const { responsePromise } = invokeProxy({
    baseUrl: "http://big.local:8080",
    path: "/api/v2/torrents/info"
  });
  const result = await responsePromise;
  assert.equal(result.statusCode, 502);
  assert.deepEqual(JSON.parse(result.body), { ok: false, error: "qBittorrent response too large" });
});

test("proxy aborts requests that exceed the 15 second upstream timeout", async () => {
  const { responsePromise } = invokeProxy({
    baseUrl: "http://timeout.local:8080",
    path: "/api/v2/app/version"
  });
  const result = await responsePromise;
  assert.equal(result.statusCode, 502);
  assert.equal(JSON.parse(result.body).ok, false);
  assert.match(JSON.parse(result.body).error, /timed out/i);
});

test("proxy wraps upstream responses and forwards session cookies and headers", async () => {
  upstreamResolver = () => ({
    statusCode: 403,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "set-cookie": ["SID=freshSid; path=/; HttpOnly"]
    },
    chunks: ["Forbidden"]
  });
  const { responsePromise } = invokeProxy({
    baseUrl: "http://192.168.1.10:8080/qb",
    method: "POST",
    path: "/api/v2/torrents/add",
    query: { filter: "all" },
    sid: "oldSid",
    body: "urls=magnet%3A%3Fxt%3Durn%3Abtih%3Aabc",
    contentType: "application/x-www-form-urlencoded"
  });
  const result = await responsePromise;
  assert.equal(result.statusCode, 200);
  const envelope = JSON.parse(result.body);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.status, 403);
  assert.equal(envelope.body, "Forbidden");
  assert.equal(envelope.sid, "freshSid");
  assert.equal(envelope.contentType, "text/plain; charset=utf-8");

  const upstream = upstreamCalls[0];
  assert.equal(upstream.hostname, "192.168.1.10");
  assert.equal(upstream.port, "8080");
  assert.equal(upstream.path, "/qb/api/v2/torrents/add?filter=all");
  assert.equal(upstream.headers.Cookie, "SID=oldSid");
  assert.equal(upstream.headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.equal(
    Number(upstream.headers["Content-Length"]),
    Buffer.byteLength("urls=magnet%3A%3Fxt%3Durn%3Abtih%3Aabc")
  );
});

test("proxy preserves multipart boundary case and rejects header injection", async () => {
  const boundary = "----ToruvioAbC123";
  const body = `--${boundary}\r\nContent-Disposition: form-data; name="urls"\r\n\r\nmagnet:?xt=urn:btih:abc\r\n--${boundary}--\r\n`;
  const { responsePromise } = invokeProxy({
    baseUrl: "http://192.168.1.10:8080",
    method: "POST",
    path: "/api/v2/torrents/add",
    body,
    contentType: `multipart/form-data; boundary=${boundary}`
  });
  const result = await responsePromise;
  assert.equal(result.statusCode, 200);
  assert.equal(
    upstreamCalls[0].headers["Content-Type"],
    `multipart/form-data; boundary=${boundary}`
  );

  upstreamCalls.length = 0;
  await invokeProxy({
    baseUrl: "http://192.168.1.10:8080",
    method: "POST",
    path: "/api/v2/torrents/add",
    body: "a=b",
    contentType: "application/x-www-form-urlencoded\r\nX-Injected: 1"
  }).responsePromise;
  assert.equal(upstreamCalls[0].headers["Content-Type"], "application/x-www-form-urlencoded");
});

test("proxy authenticates with an API key Bearer token instead of a SID cookie", async () => {
  const apiKey = `qbt_${"a".repeat(28)}`;
  const { responsePromise } = invokeProxy({
    baseUrl: "http://192.168.1.10:8080",
    method: "GET",
    path: "/api/v2/app/version",
    apiKey,
    sid: "oldSid"
  });
  const result = await responsePromise;
  assert.equal(result.statusCode, 200);
  const upstream = upstreamCalls[0];
  assert.equal(upstream.headers.Authorization, `Bearer ${apiKey}`);
  assert.equal(upstream.headers.Cookie, undefined);

  upstreamCalls.length = 0;
  const invalid = await invokeProxy({
    baseUrl: "http://192.168.1.10:8080",
    path: "/api/v2/app/version",
    apiKey: "bad\r\nX-Injected: 1"
  }).responsePromise;
  assert.equal(invalid.statusCode, 400);
  assert.deepEqual(JSON.parse(invalid.body), { ok: false, error: "Invalid qBittorrent API key" });
  assert.equal(upstreamCalls.length, 0);
});

test("proxy enforces TLS verification unless self-signed certificates are explicitly allowed", async () => {
  await invokeProxy({
    baseUrl: "https://192.168.1.10:8080",
    path: "/api/v2/app/version"
  }).responsePromise;
  assert.equal(upstreamCalls[0].rejectUnauthorized, true);

  upstreamCalls.length = 0;
  await invokeProxy({
    baseUrl: "https://192.168.1.10:8080",
    allowSelfSigned: true,
    path: "/api/v2/app/version"
  }).responsePromise;
  assert.equal(upstreamCalls[0].rejectUnauthorized, false);
});

test("proxy rejects disallowed payloads, methods and paths on the HTTP surface", async () => {
  const blockedTarget = await invokeProxy({
    baseUrl: "http://169.254.169.254",
    path: "/api/v2/app/version"
  }).responsePromise;
  assert.equal(blockedTarget.statusCode, 403);

  const blockedPath = await invokeProxy({
    baseUrl: "http://192.168.1.10:8080",
    path: "/api/v2/../secret"
  }).responsePromise;
  assert.equal(blockedPath.statusCode, 400);
  assert.equal(upstreamCalls.length, 0);

  const wrongMethod = await invokeProxy(null, { method: "GET", sendBody: false });
  assert.equal(wrongMethod.handled, true);
  const wrongMethodResult = await wrongMethod.responsePromise;
  assert.equal(wrongMethodResult.statusCode, 405);

  const preflight = await invokeProxy(null, { method: "OPTIONS", sendBody: false });
  assert.equal(preflight.handled, true);
  const preflightResult = await preflight.responsePromise;
  assert.equal(preflightResult.statusCode, 204);

  const otherRoute = invokeProxy(null, { url: "/not-qbittorrent", sendBody: false });
  assert.equal(otherRoute.handled, false);

  const oversizedRequest = await invokeProxy(null, {
    rawBody: JSON.stringify({ pad: "x".repeat(600 * 1024) })
  }).responsePromise;
  assert.equal(oversizedRequest.statusCode, 400);
});
