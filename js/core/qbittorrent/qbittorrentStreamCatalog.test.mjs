import assert from "node:assert/strict";
import test from "node:test";

import { buildQbittorrentCatalogStreams } from "./qbittorrentStreamCatalog.js";

const HASH = "0123456789abcdef0123456789abcdef01234567";
const OTHER_HASH = "89abcdef0123456789abcdef0123456789abcdef";

function videoFile(index, name, size = 1_000_000_000) {
  return { index, name, size, progress: 1 };
}

test("builds one qBittorrent card per episode in a season pack", () => {
  const episodes = [
    { id: "s1e1", season: 1, episode: 1, title: "Pilot" },
    { id: "s1e2", season: 1, episode: 2, title: "Second" },
    { id: "s1e3", season: 1, episode: 3, title: "Third" }
  ];
  const entries = buildQbittorrentCatalogStreams({
    torrentDetails: [
      {
        hash: HASH,
        torrent: { name: "Demo.Show.S01.1080p.WEB-DL", added_on: 1 },
        torrentEpisode: { hasEpisode: false, hasSeason: true, season: 1 },
        files: [
          videoFile(0, "Demo.Show.S01E01.1080p.mkv"),
          videoFile(1, "Demo.Show.S01E02.1080p.mkv"),
          videoFile(2, "Demo.Show.S01E03.1080p.mkv")
        ],
        trackers: ["udp://tracker.example:80/announce"]
      }
    ],
    episodes,
    isSeries: true,
    orderIndex: 100000
  });

  assert.equal(entries.length, 3);
  assert.deepEqual(
    entries.map((entry) => entry.playbackEpisode),
    [1, 2, 3]
  );
  assert.deepEqual(
    entries.map((entry) => entry.fileIdx),
    [0, 1, 2]
  );
  assert.equal(entries[0].name, "S1E1 · Pilot");
  assert.equal(entries[0].addonName, "qBittorrent");
  assert.equal(entries[0].addonOrderIndex, 100000);
  assert.equal(entries[0].isSynthetic, true);
  assert.ok(entries[0].url.startsWith(`magnet:?xt=urn:btih:${HASH}`));
  assert.ok(entries[0].sources.includes("tracker:udp://tracker.example:80/announce"));
  assert.match(entries[0].description, /qBittorrent/);
  assert.equal(entries[0].playbackVideoId, "s1e1");
});

test("uses the Toruvio file anchor to map anime episodes without season markers", () => {
  const episodes = [
    { id: "s2e1", season: 2, episode: 1, title: "One" },
    { id: "s2e2", season: 2, episode: 2, title: "Two" },
    { id: "s2e3", season: 2, episode: 3, title: "Three" }
  ];
  const entries = buildQbittorrentCatalogStreams({
    torrentDetails: [
      {
        hash: HASH,
        torrent: { name: "Demo.Show.S02.1080p", added_on: 1 },
        torrentEpisode: { hasEpisode: false, hasSeason: true, season: 2 },
        files: [
          videoFile(0, "Demo Show - 11.mkv"),
          videoFile(1, "Demo Show - 12.mkv"),
          videoFile(2, "Demo Show - 13.mkv")
        ],
        trackers: []
      }
    ],
    episodes,
    isSeries: true,
    links: [
      {
        hash: HASH,
        itemId: "tt1",
        itemType: "series",
        season: 2,
        episode: 1,
        fileIdx: 0,
        title: "Demo Show"
      }
    ]
  });

  assert.equal(entries.length, 3);
  assert.deepEqual(
    entries.map((entry) => entry.fileIdx),
    [0, 1, 2]
  );
  assert.deepEqual(
    entries.map((entry) => entry.name),
    ["S2E1 · One", "S2E2 · Two", "S2E3 · Three"]
  );
});

test("maps a full-series anime pack by absolute episode order", () => {
  const episodes = [
    { id: "s1e1", season: 1, episode: 1 },
    { id: "s1e2", season: 1, episode: 2 },
    { id: "s1e3", season: 1, episode: 3 },
    { id: "s2e1", season: 2, episode: 1 },
    { id: "s2e2", season: 2, episode: 2 }
  ];
  const entries = buildQbittorrentCatalogStreams({
    torrentDetails: [
      {
        hash: HASH,
        torrent: { name: "Demo.Show.Complete.Series.1080p", added_on: 1 },
        torrentEpisode: { hasEpisode: false, hasSeason: false, season: null },
        files: ["01", "02", "03", "04", "05"].map((number, index) =>
          videoFile(index, `Demo Show - ${number}.mkv`)
        ),
        trackers: []
      }
    ],
    episodes,
    isSeries: true
  });

  assert.equal(entries.length, 5);
  assert.deepEqual(
    entries.map((entry) => entry.fileIdx),
    [0, 1, 2, 3, 4]
  );
  assert.equal(entries[4].playbackSeason, 2);
  assert.equal(entries[4].playbackEpisode, 2);
});

test("builds a single movie card and prefers a linked file index", () => {
  const entries = buildQbittorrentCatalogStreams({
    torrentDetails: [
      {
        hash: HASH,
        torrent: { name: "The.Matrix.1999.1080p.BluRay", added_on: 1 },
        torrentEpisode: null,
        files: [
          videoFile(0, "The.Matrix.1999.1080p.mkv", 2_000_000_000),
          videoFile(1, "The.Matrix.1999.720p.mkv", 1_000_000_000)
        ],
        trackers: []
      }
    ],
    episodes: [],
    isSeries: false,
    links: [{ hash: HASH, itemId: "tt0133093", itemType: "movie", fileIdx: 1 }]
  });

  assert.equal(entries.length, 1);
  assert.equal(entries[0].fileIdx, 1);
  assert.equal(entries[0].playbackSeason, null);
  assert.equal(entries[0].playbackEpisode, null);
  assert.equal(entries[0].name, "The.Matrix.1999.720p.mkv");
  assert.match(entries[0].description, /qBittorrent/);
});

test("deduplicates episodes across torrents and prefers the linked/larger file", () => {
  const episodes = [{ id: "s1e1", season: 1, episode: 1, title: "Pilot" }];
  const entries = buildQbittorrentCatalogStreams({
    torrentDetails: [
      {
        hash: HASH,
        torrent: { name: "Demo.Show.S01.1080p", added_on: 2 },
        torrentEpisode: { hasEpisode: false, hasSeason: true, season: 1 },
        files: [videoFile(0, "Demo.Show.S01E01.1080p.mkv", 3_000_000_000)],
        trackers: []
      },
      {
        hash: OTHER_HASH,
        torrent: { name: "Demo.Show.S01E01.720p", added_on: 1 },
        torrentEpisode: { hasEpisode: true, hasSeason: true, season: 1, episode: 1 },
        files: [videoFile(0, "Demo.Show.S01E01.720p.mkv", 1_000_000_000)],
        trackers: []
      }
    ],
    episodes,
    isSeries: true,
    links: [
      {
        hash: OTHER_HASH,
        itemId: "tt1",
        itemType: "series",
        season: 1,
        episode: 1,
        fileIdx: 0,
        title: "Demo Show"
      }
    ]
  });

  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, `qbittorrent:${OTHER_HASH}:0`);
  assert.equal(entries[0].catalogLinkMatched, true);
});
