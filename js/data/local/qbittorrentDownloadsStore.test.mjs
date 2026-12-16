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

const { QbittorrentDownloadsStore } = await import("./qbittorrentDownloadsStore.js");

const HASH = "0123456789abcdef0123456789abcdef01234567";
const OTHER_HASH = "89abcdef0123456789abcdef0123456789abcdef";

test.beforeEach(() => {
  storage.clear();
});

test("records a downloadable torrent and keeps it local to the profile", () => {
  const recorded = QbittorrentDownloadsStore.record({
    hash: HASH,
    itemId: "tt0133093",
    itemType: "movie",
    title: "The Matrix",
    year: "1999",
    fileIdx: 1,
    displayName: "The.Matrix.1999.1080p.mkv",
    magnet: `magnet:?xt=urn:btih:${HASH}`,
    trackers: ["udp://tracker.example:80/announce"]
  });
  assert.equal(recorded?.hash, HASH);
  assert.equal(recorded?.fileIdx, 1);
  assert.equal(recorded?.itemType, "movie");
  assert.equal(QbittorrentDownloadsStore.getLink(HASH)?.title, "The Matrix");
  assert.equal(QbittorrentDownloadsStore.getLinks().length, 1);
  assert.equal(
    storage.has("profileSettingsSyncPendingProfiles"),
    false,
    "qBittorrent linkage must not queue cloud settings sync"
  );

  QbittorrentDownloadsStore.record(
    {
      hash: OTHER_HASH,
      itemId: "tt11280740",
      itemType: "series",
      title: "Severance",
      season: 2,
      episode: 3,
      fileIdx: 4
    },
    { profileId: "2" }
  );
  assert.equal(QbittorrentDownloadsStore.getLinksForProfile("1").length, 1);
  assert.equal(QbittorrentDownloadsStore.getLinksForProfile("2").length, 1);
  assert.equal(QbittorrentDownloadsStore.getLink(OTHER_HASH, { profileId: "2" })?.season, 2);
  assert.equal(QbittorrentDownloadsStore.getLink(OTHER_HASH), null);
});

test("updates and removes an existing link by info hash", () => {
  QbittorrentDownloadsStore.record({
    hash: HASH,
    itemId: "tt0133093",
    itemType: "movie",
    title: "The Matrix",
    fileIdx: 0
  });
  QbittorrentDownloadsStore.record({
    hash: HASH,
    itemId: "tt0133093",
    itemType: "movie",
    title: "The Matrix",
    fileIdx: 2
  });
  assert.equal(QbittorrentDownloadsStore.getLinks().length, 1);
  assert.equal(QbittorrentDownloadsStore.getLink(HASH)?.fileIdx, 2);

  assert.equal(QbittorrentDownloadsStore.remove(HASH), true);
  assert.equal(QbittorrentDownloadsStore.getLink(HASH), null);
  assert.equal(QbittorrentDownloadsStore.remove(HASH), false);
});

test("stores series episode map and marks links organized", () => {
  const recorded = QbittorrentDownloadsStore.record({
    hash: HASH,
    itemId: "tt1",
    itemType: "series",
    title: "Jujutsu Kaisen",
    season: 2,
    episode: 1,
    fileIdx: 0,
    episodes: [
      { season: 2, episode: 1 },
      { season: 2, episode: 1 },
      { season: 2, episode: 2 },
      { season: "bad", episode: 3 }
    ]
  });
  assert.deepEqual(recorded?.episodes, [
    { season: 2, episode: 1 },
    { season: 2, episode: 2 }
  ]);
  assert.equal(recorded?.organizedAt, 0);
  assert.equal(recorded?.organizationVersion, 0);

  const organized = QbittorrentDownloadsStore.markOrganized(HASH, { organizationVersion: 2 });
  assert.ok(Number(organized?.organizedAt) > 0);
  assert.equal(organized?.organizationVersion, 2);
  assert.deepEqual(organized?.episodes, recorded?.episodes);
  assert.equal(QbittorrentDownloadsStore.getLink(HASH)?.organizedAt, organized?.organizedAt);
  assert.equal(QbittorrentDownloadsStore.getLink(HASH)?.organizationVersion, 2);
});

test("ignores malformed hashes", () => {
  assert.equal(QbittorrentDownloadsStore.record({ hash: "not-a-hash", title: "Nope" }), null);
  assert.equal(QbittorrentDownloadsStore.getLinks().length, 0);
  assert.equal(QbittorrentDownloadsStore.remove("not-a-hash"), false);
});
