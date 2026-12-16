import assert from "node:assert/strict";
import test from "node:test";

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

globalThis.fetch = async () => {
  throw new Error("Unexpected network request in synthetic addon test");
};

const { addonRepository: repo } = await import("../js/data/repository/addonRepository.js");
const { TorrentioSettingsStore, TORRENTIO_DEFAULT_BASE_URL } =
  await import("../js/data/local/torrentioSettingsStore.js");
const { QbittorrentSettingsStore, isQbittorrentConfigured, normalizeQbittorrentBaseUrl } =
  await import("../js/data/local/qbittorrentSettingsStore.js");
const { getProfileSettingsCloudSyncPendingVersion } =
  await import("../js/data/local/profileScopedStore.js");

test.beforeEach(() => {
  storage.clear();
  repo.manifestCache.clear();
  repo.manifestCacheTimestamps.clear();
  repo.invalidateInstalledAddonsCache();
});

test("Torrentio is exposed as a synthetic stream addon without being an installed URL", async () => {
  const addon = repo.buildTorrentioAddon();
  assert.ok(addon);
  assert.equal(addon.id, "toruvio.torrentio");
  assert.equal(addon.name, "Torrentio");
  assert.equal(addon.builtin, true);
  assert.equal(addon.baseUrl, TORRENTIO_DEFAULT_BASE_URL);
  assert.deepEqual(addon.types, ["movie", "series"]);
  assert.deepEqual(addon.catalogs, []);
  assert.deepEqual(addon.resources, [
    { name: "stream", types: ["movie", "series"], idPrefixes: ["tt"] }
  ]);

  const cached = repo.getCachedInstalledAddons();
  assert.ok(cached.some((item) => item.id === "toruvio.torrentio"));
  assert.equal(
    repo.getInstalledAddonUrls().some((url) => url.includes("torrentio")),
    false
  );
});

test("Torrentio configuration path is appended to the synthetic addon base URL", () => {
  TorrentioSettingsStore.set({
    baseUrl: "https://torrentio.example.test/",
    config: "/sort=seeders|qualityfilter=480p/",
    maxResults: 20
  });
  const addon = repo.buildTorrentioAddon();
  assert.equal(addon.baseUrl, "https://torrentio.example.test/sort=seeders|qualityfilter=480p");

  const settings = TorrentioSettingsStore.get();
  assert.equal(settings.baseUrl, "https://torrentio.example.test");
  assert.equal(settings.config, "sort=seeders|qualityfilter=480p");
  assert.equal(settings.maxResults, 20);
  assert.equal(
    TorrentioSettingsStore.getSignature(),
    "https://torrentio.example.test|sort=seeders|qualityfilter=480p|20"
  );
});

test("disabling Torrentio removes the synthetic addon and changes the cache signature", () => {
  const enabledSignature = TorrentioSettingsStore.getSignature();
  TorrentioSettingsStore.set({ enabled: false });
  assert.equal(repo.buildTorrentioAddon(), null);
  assert.equal(
    repo.getCachedInstalledAddons().some((item) => item.id === "toruvio.torrentio"),
    false
  );
  assert.equal(TorrentioSettingsStore.getSignature(), "disabled");
  assert.notEqual(enabledSignature, "disabled");

  TorrentioSettingsStore.set({ enabled: true, maxResults: 500 });
  assert.equal(TorrentioSettingsStore.get().maxResults, 50);
});

test("Torrentio base URL normalization falls back to the default for invalid values", () => {
  TorrentioSettingsStore.set({ baseUrl: "ftp://invalid.example.test" });
  assert.equal(TorrentioSettingsStore.get().baseUrl, TORRENTIO_DEFAULT_BASE_URL);
});

test("qBittorrent settings normalize values and stay local without cloud sync", () => {
  assert.equal(normalizeQbittorrentBaseUrl("192.168.1.10:8080/"), "http://192.168.1.10:8080");
  assert.equal(normalizeQbittorrentBaseUrl("javascript:alert(1)"), "");
  assert.equal(isQbittorrentConfigured({ enabled: true, baseUrl: "" }), false);
  assert.equal(
    isQbittorrentConfigured({ enabled: false, baseUrl: "http://192.168.1.10:8080" }),
    false
  );

  const saved = QbittorrentSettingsStore.set({
    baseUrl: "192.168.1.10:8080/",
    username: " admin ",
    password: " secret ",
    apiKey: " qbt_test_key ",
    category: "  films  ",
    showAllTransfers: true
  });
  assert.equal(saved.baseUrl, "http://192.168.1.10:8080");
  assert.equal(saved.username, "admin");
  assert.equal(saved.password, " secret ");
  assert.equal(saved.apiKey, "qbt_test_key");
  assert.equal(saved.category, "films");
  assert.equal(saved.showAllTransfers, true);
  assert.equal(isQbittorrentConfigured(saved), true);

  TorrentioSettingsStore.set({ config: "sort=seeders" });

  assert.equal(getProfileSettingsCloudSyncPendingVersion("1"), null);
});
