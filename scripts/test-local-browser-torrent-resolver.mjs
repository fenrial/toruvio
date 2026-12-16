import assert from "node:assert/strict";
import test from "node:test";

const ORIGIN = "http://127.0.0.1:4173";
const HASH = "08ada5a7a6183aae1e09d831df6748d566095a10";

globalThis.__NUVIO_PLATFORM__ = "browser";
Object.defineProperty(globalThis, "location", {
  configurable: true,
  writable: true,
  value: { origin: ORIGIN, search: "" }
});

const storage = new Map();
globalThis.localStorage = {
  getItem(key) {
    return storage.has(String(key)) ? storage.get(String(key)) : null;
  },
  setItem(key, value) {
    storage.set(String(key), String(value));
  },
  removeItem(key) {
    storage.delete(String(key));
  },
  key(index) {
    return Array.from(storage.keys())[index] ?? null;
  },
  get length() {
    return storage.size;
  }
};

function jsonResponse(status, payload) {
  const text = JSON.stringify(payload);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => payload
  };
}

const fetchCalls = [];
let createPayload = null;

globalThis.fetch = async (url, init = {}) => {
  const href = String(url);
  const parsed = new URL(href);
  const method = String(init.method || "GET").toUpperCase();
  fetchCalls.push({ href, method, body: init.body || "" });

  if (parsed.pathname === "/settings") {
    if (parsed.origin === ORIGIN) {
      return jsonResponse(200, { baseUrl: "", local: true });
    }
    return jsonResponse(404, {});
  }
  assert.equal(
    parsed.origin,
    ORIGIN,
    `browser resolver must stay on the dev-server origin, got ${href}`
  );

  if (method === "POST" && parsed.pathname === `/${HASH}/create`) {
    createPayload = JSON.parse(String(init.body || "{}"));
    return jsonResponse(200, {
      infoHash: HASH,
      guessedFileIdx: 0,
      files: [{ name: "Sintel.mp4", length: 129241752, offset: 0 }]
    });
  }
  if (method === "GET" && parsed.pathname === `/${HASH}/remove`) {
    return jsonResponse(200, {});
  }
  throw new Error(`Unexpected fetch in local browser torrent resolver test: ${method} ${href}`);
};

const { Platform } = await import("../js/platform/index.js");
const { TorrentSettingsStore } = await import("../js/data/local/torrentSettingsStore.js");
const { WebOsEngineFsResolver, getCachedLocalEngineFsBaseUrl } =
  await import("../js/core/p2p/webosEngineFsResolver.js");

test.beforeEach(() => {
  fetchCalls.length = 0;
  createPayload = null;
  storage.clear();
});

test("browser dev server exposes local P2P only when the profile enables P2P", () => {
  assert.equal(Platform.isBrowser(), true);
  assert.equal(WebOsEngineFsResolver.supportsP2p(), true);

  const stream = { infoHash: HASH, fileIdx: 0, title: "Sintel" };
  assert.equal(WebOsEngineFsResolver.canResolveStream(stream), false);

  TorrentSettingsStore.setP2pEnabled(true);
  assert.equal(WebOsEngineFsResolver.canResolveStream(stream), true);
});

test("browser resolver discovers the same-origin EngineFS proxy and creates via POST", async () => {
  TorrentSettingsStore.setP2pEnabled(true);
  const stream = {
    infoHash: HASH,
    fileIdx: 0,
    sources: ["tracker:udp://tracker.example.test:80/announce"],
    title: "Sintel"
  };

  const result = await WebOsEngineFsResolver.resolve(stream, { season: null, episode: null });
  assert.equal(result.status, "success");
  assert.equal(getCachedLocalEngineFsBaseUrl(), ORIGIN);

  const expectedPrefix = `${ORIGIN}/${HASH}/0`;
  assert.ok(
    result.stream?.url?.startsWith(expectedPrefix),
    `expected same-origin playback URL, got ${result.stream?.url}`
  );
  assert.equal(result.stream.engineFs.kind, "webos-enginefs");
  assert.equal(result.stream.engineFs.infoHash, HASH);
  assert.equal(result.stream.engineFs.fileIdx, 0);
  assert.equal(result.stream.engineFs.playbackUrl, result.stream.url);
  assert.equal(result.stream.mimeType, "video/mp4");

  assert.ok(createPayload, "expected a POST /create request through the dev-server proxy");
  assert.ok(Array.isArray(createPayload.peerSearch?.sources));
  assert.ok(createPayload.peerSearch.sources.includes(`dht:${HASH}`));
  assert.ok(
    createPayload.peerSearch.sources.includes("tracker:udp://tracker.example.test:80/announce")
  );

  const resolvedState = WebOsEngineFsResolver.getResolvedStreamState(result.stream);
  assert.equal(resolvedState?.playbackUrl, result.stream.url);
  assert.equal(resolvedState?.infoHash, HASH);

  const nonSettingsCalls = fetchCalls.filter((call) => new URL(call.href).pathname !== "/settings");
  assert.deepEqual(
    nonSettingsCalls.map((call) => `${call.method} ${new URL(call.href).pathname}`),
    [`POST /${HASH}/create`]
  );
});

test("browser resolver remove calls the same-origin EngineFS remove route", async () => {
  TorrentSettingsStore.setP2pEnabled(true);
  const result = await WebOsEngineFsResolver.resolve(
    {
      infoHash: HASH,
      fileIdx: 0,
      sources: ["tracker:udp://tracker.example.test:80/announce"]
    },
    {}
  );
  assert.equal(result.status, "success");

  const removed = await WebOsEngineFsResolver.remove(HASH);
  assert.equal(removed.status, "success");
  assert.ok(
    fetchCalls.some((call) => call.method === "GET" && call.href === `${ORIGIN}/${HASH}/remove`)
  );
});

test("browser resolver reports disabled when P2P is turned off", async () => {
  const result = await WebOsEngineFsResolver.resolve({ infoHash: HASH, fileIdx: 0 }, {});
  assert.equal(result.status, "disabled");
  assert.equal(fetchCalls.length, 0);
});
