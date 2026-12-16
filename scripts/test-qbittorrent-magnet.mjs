import assert from "node:assert/strict";
import test from "node:test";

import {
  buildMagnetUriFromStream,
  getExistingMagnetUri,
  getStreamInfoHash,
  getStreamTrackerSources,
  isTorrentioStream
} from "../js/core/qbittorrent/qbittorrentMagnet.js";
import { DEFAULT_TORRENT_TRACKERS } from "../js/core/p2p/defaultTorrentTrackers.js";

const HASH = "0123456789abcdef0123456789abcdef01234567";

test("builds a magnet from an info hash and Torrentio sources", () => {
  const magnet = buildMagnetUriFromStream(
    {
      infoHash: HASH.toUpperCase(),
      behaviorHints: { filename: "Movie.2024.1080p.mkv" },
      sources: ["tracker:udp://tracker.example:1337/announce", "dht:abc"]
    },
    { includeDefaultTrackers: false }
  );
  assert.ok(magnet.startsWith(`magnet:?xt=urn:btih:${HASH}`));
  assert.ok(magnet.includes("dn=Movie.2024.1080p.mkv"));
  assert.ok(magnet.includes(`tr=${encodeURIComponent("udp://tracker.example:1337/announce")}`));
  assert.equal(magnet.includes("dht%3Aabc"), false);
});

test("includes default trackers without duplicating stream trackers", () => {
  const primary = DEFAULT_TORRENT_TRACKERS[0];
  const magnet = buildMagnetUriFromStream({
    infoHash: HASH,
    sources: [primary]
  });
  const matches = magnet
    .split("&tr=")
    .slice(1)
    .filter((entry) => decodeURIComponent(entry) === primary);
  assert.equal(matches.length, 1);
  for (const tracker of DEFAULT_TORRENT_TRACKERS) {
    assert.ok(magnet.includes(`tr=${encodeURIComponent(tracker)}`));
  }
});

test("keeps an existing magnet URI untouched", () => {
  const existing = `magnet:?xt=urn:btih:${HASH}&dn=Existing&tr=udp%3A%2F%2Ftracker.example%3A80`;
  assert.equal(getExistingMagnetUri({ url: existing }), existing);
  assert.equal(buildMagnetUriFromStream({ url: existing }), existing);
  assert.equal(getStreamInfoHash({ url: existing }), HASH);
});

test("supports base32 hashes and raw Torrentio streams", () => {
  const base32 = "abcdefghijklmnopqrstuvwxyz234567";
  assert.equal(getStreamInfoHash({ infoHash: base32 }), base32);
  assert.equal(getStreamInfoHash({ infoHash: "not-a-hash" }), "");
  assert.equal(buildMagnetUriFromStream({ infoHash: "not-a-hash" }), "");
  assert.equal(buildMagnetUriFromStream({}), "");
  assert.equal(isTorrentioStream({ addonName: "Torrentio", infoHash: HASH }), true);
  assert.equal(isTorrentioStream({ url: "https://cdn.example/video.mkv", infoHash: HASH }), false);
  assert.equal(isTorrentioStream({ url: "https://cdn.example/video.mkv" }), false);
});

test("collects trackers from sources and magnet tr parameters", () => {
  const sources = getStreamTrackerSources(
    { sources: ["udp://tracker.example:1337/announce", "udp://TRACKER.example:1337/announce"] },
    `magnet:?xt=urn:btih:${HASH}&tr=${encodeURIComponent("https://tracker.two.example/announce")}`
  );
  assert.deepEqual(sources, [
    "udp://tracker.example:1337/announce",
    "https://tracker.two.example/announce"
  ]);
});
