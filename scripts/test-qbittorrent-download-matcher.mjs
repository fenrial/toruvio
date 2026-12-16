import assert from "node:assert/strict";
import test from "node:test";

import {
  buildQbittorrentPlaybackCandidate,
  extractQbittorrentTrackerUrls,
  isQbittorrentTorrentCompleted,
  listQbittorrentVideoFiles,
  matchQbittorrentCatalogTorrents,
  matchQbittorrentDownload,
  parseDownloadTorrentEpisode,
  resolveQbittorrentPlaybackFile,
  selectQbittorrentVideoFile
} from "../js/core/qbittorrent/qbittorrentDownloadMatcher.js";

const HASH = "0123456789abcdef0123456789abcdef01234567";
const OTHER_HASH = "89abcdef0123456789abcdef0123456789abcdef";

function torrent(overrides = {}) {
  return {
    hash: HASH,
    name: "The.Matrix.1999.1080p.BluRay.x264-GROUP",
    progress: 1,
    state: "uploading",
    ...overrides
  };
}

test("completed torrents require full progress and a finished state", () => {
  assert.equal(isQbittorrentTorrentCompleted(torrent()), true);
  assert.equal(isQbittorrentTorrentCompleted(torrent({ state: "pausedUP", progress: 1 })), true);
  assert.equal(isQbittorrentTorrentCompleted(torrent({ progress: 0.99 })), false);
  assert.equal(isQbittorrentTorrentCompleted(torrent({ state: "missingFiles" })), false);
  assert.equal(isQbittorrentTorrentCompleted(torrent({ state: "checkingUP" })), false);
  assert.equal(isQbittorrentTorrentCompleted(torrent({ state: "moving" })), false);
});

test("parses episode, season-pack and whole-series names", () => {
  assert.deepEqual(parseDownloadTorrentEpisode("Severance.S02E03.1080p.WEB-DL"), {
    hasEpisode: true,
    hasSeason: true,
    season: 2,
    episode: 3,
    episodeEnd: 3,
    seasonPack: false
  });
  assert.equal(parseDownloadTorrentEpisode("Severance.S02.1080p.WEB-DL").seasonPack, true);
  assert.equal(parseDownloadTorrentEpisode("Severance.Season 2 Complete").seasonPack, true);
  assert.equal(parseDownloadTorrentEpisode("Severance.Complete.Series.1080p"), null);
  assert.deepEqual(parseDownloadTorrentEpisode("The.Matrix.1999.1080p"), null);
});

test("matches a completed movie by title and release year", () => {
  const match = matchQbittorrentDownload({
    meta: { name: "The Matrix", releaseInfo: "1999-03-31" },
    params: { itemId: "tt0133093", itemType: "movie" },
    torrents: [torrent()],
    isSeries: false
  });
  assert.ok(match);
  assert.equal(match.hash, HASH);
  assert.equal(match.source, "title");
  assert.equal(match.season, null);
  assert.equal(match.episode, null);
});

test("matches an original-language torrent when the detail title is localized", () => {
  const match = matchQbittorrentDownload({
    meta: { name: "Матрица", originalTitle: "The Matrix", releaseInfo: "1999" },
    params: { itemId: "tt0133093", itemType: "movie" },
    torrents: [torrent()],
    isSeries: false
  });
  assert.ok(match);
  assert.equal(match.hash, HASH);
});

test("does not match in-progress, wrong-year or episodic torrents for a movie", () => {
  const base = { meta: { name: "The Matrix", releaseInfo: "1999" }, params: {}, isSeries: false };
  assert.equal(matchQbittorrentDownload({ ...base, torrents: [torrent({ progress: 0.5 })] }), null);
  assert.equal(
    matchQbittorrentDownload({
      ...base,
      torrents: [torrent({ name: "The.Matrix.2021.1080p.BluRay" })]
    }),
    null
  );
  assert.equal(
    matchQbittorrentDownload({
      ...base,
      torrents: [torrent({ name: "The.Matrix.S01E02.1080p.WEB-DL" })]
    }),
    null
  );
});

test("matches a series episode and a season pack for the next episode", () => {
  const base = {
    meta: { name: "Severance", releaseInfo: "2022–" },
    params: { itemId: "tt11280740", itemType: "series" },
    targetEpisode: { season: 2, episode: 3 },
    isSeries: true
  };
  const exact = matchQbittorrentDownload({
    ...base,
    torrents: [torrent({ name: "Severance.S02E03.1080p.WEB-DL" })]
  });
  assert.ok(exact);
  assert.equal(exact.season, 2);
  assert.equal(exact.episode, 3);
  assert.equal(exact.isSeasonPack, false);

  const pack = matchQbittorrentDownload({
    ...base,
    torrents: [torrent({ name: "Severance.S02.1080p.WEB-DL" })]
  });
  assert.ok(pack);
  assert.equal(pack.isSeasonPack, true);
});

test("rejects a series torrent from a different season or episode", () => {
  const base = {
    meta: { name: "Severance", releaseInfo: "2022" },
    params: {},
    targetEpisode: { season: 2, episode: 3 },
    isSeries: true
  };
  assert.equal(
    matchQbittorrentDownload({ ...base, torrents: [torrent({ name: "Severance.S02E04.1080p" })] }),
    null
  );
  assert.equal(
    matchQbittorrentDownload({ ...base, torrents: [torrent({ name: "Severance.S01.1080p" })] }),
    null
  );
});

test("prefers a Toruvio-linked torrent over title matching", () => {
  const linked = {
    hash: HASH,
    itemId: "tt11280740",
    itemType: "series",
    title: "Severance",
    season: 2,
    episode: 3,
    fileIdx: 7,
    displayName: "Severance S02E03",
    trackers: ["udp://tracker.example:80/announce"],
    addedAt: 10
  };
  const match = matchQbittorrentDownload({
    meta: { name: "Severance", releaseInfo: "2022" },
    params: { itemId: "tt11280740", itemType: "series" },
    torrents: [torrent({ name: "Completely.Different.Release.Name.1080p" })],
    links: [linked],
    targetEpisode: { season: 2, episode: 3 },
    isSeries: true
  });
  assert.ok(match);
  assert.equal(match.source, "linked");
  assert.equal(match.fileIdx, 7);
  assert.equal(match.displayName, "Severance S02E03");

  const notCompleted = matchQbittorrentDownload({
    meta: { name: "Severance", releaseInfo: "2022" },
    params: { itemId: "tt11280740", itemType: "series" },
    torrents: [torrent({ name: "Completely.Different.Release.Name.1080p", progress: 0.4 })],
    links: [linked],
    targetEpisode: { season: 2, episode: 3 },
    isSeries: true
  });
  assert.equal(notCompleted, null);
});

test("selects the largest movie video and skips samples, subtitles and unfinished files", () => {
  const files = [
    { index: 0, name: "Movie.sample.mkv", size: 50_000_000, progress: 1 },
    { index: 1, name: "Movie.2024.1080p.mkv", size: 2_000_000_000, progress: 1 },
    { index: 2, name: "Movie.2024.720p.mp4", size: 1_000_000_000, progress: 1 },
    { index: 3, name: "Movie.2024.srt", size: 10_000, progress: 1 },
    { index: 4, name: "Extras.mkv", size: 5_000_000_000, progress: 0.1 }
  ];
  assert.deepEqual(selectQbittorrentVideoFile(files, { isSeries: false }), {
    raw: files[1],
    index: 1,
    name: files[1].name,
    size: files[1].size
  });
});

test("selects the matching episode file inside a season pack", () => {
  const files = [
    { index: 0, name: "Severance.S02E01.mkv", size: 1_000_000_000, progress: 1 },
    { index: 1, name: "Severance.S02E03.mkv", size: 1_200_000_000, progress: 1 },
    { index: 2, name: "Severance.S02E04.mkv", size: 1_100_000_000, progress: 1 }
  ];
  const selected = selectQbittorrentVideoFile(files, {
    isSeries: true,
    season: 2,
    episode: 3
  });
  assert.equal(selected?.index, 1);
  assert.equal(selected?.name, "Severance.S02E03.mkv");

  assert.equal(
    selectQbittorrentVideoFile(files.slice(0, 1).concat(files[2]), {
      isSeries: true,
      season: 2,
      episode: 3
    }),
    null
  );
});

test("uses the only video file for a single-file episode torrent", () => {
  const files = [
    { index: 0, name: "Severance.S02E03.1080p.WEB-DL.mkv", size: 2_000_000_000, progress: 1 }
  ];
  assert.equal(
    selectQbittorrentVideoFile(files, { isSeries: true, season: 2, episode: 3 })?.index,
    0
  );
});

test("extracts only usable qBittorrent tracker URLs", () => {
  assert.deepEqual(
    extractQbittorrentTrackerUrls([
      { url: "** [DHT] **" },
      { url: "** [PeX] **" },
      { url: "udp://tracker.example:1337/announce" },
      { url: "https://tracker.example/announce" },
      { url: "udp://tracker.example:1337/announce" }
    ]),
    ["udp://tracker.example:1337/announce", "https://tracker.example/announce"]
  );
});

test("builds a synthetic P2P candidate with infoHash, fileIdx and magnet", () => {
  const match = {
    hash: HASH,
    displayName: "The Matrix 1999",
    season: null,
    episode: null,
    fileIdx: 2,
    trackers: ["udp://tracker.example:80/announce"]
  };
  const candidate = buildQbittorrentPlaybackCandidate(match, {
    trackers: ["https://tracker.example/announce"]
  });
  assert.ok(candidate);
  assert.equal(candidate.infoHash, HASH);
  assert.equal(candidate.fileIdx, 2);
  assert.equal(candidate.isSynthetic, true);
  assert.equal(candidate.addonName, "qBittorrent");
  assert.ok(candidate.url.startsWith(`magnet:?xt=urn:btih:${HASH}`));
  assert.ok(candidate.sources.includes("tracker:udp://tracker.example:80/announce"));
  assert.ok(candidate.sources.includes("tracker:https://tracker.example/announce"));
  assert.deepEqual(candidate.streamOrigin.sourceIds, [HASH]);

  const auto = buildQbittorrentPlaybackCandidate({ hash: OTHER_HASH, displayName: "Auto" });
  assert.equal(auto.fileIdx, null);
  assert.ok(auto.id.endsWith(":auto"));
});

test("parses season-less anime file names without losing episodes to folder season tokens", () => {
  const release = "[SubsPlease] One Piece - 1085 (1080p) [ABCD1234].mkv";
  assert.equal(parseDownloadTorrentEpisode(release)?.episode, 1085);
  assert.equal(parseDownloadTorrentEpisode(release)?.season, null);
  assert.equal(parseDownloadTorrentEpisode("[Group] Show [05] [1080p].mkv")?.episode, 5);
  assert.equal(parseDownloadTorrentEpisode("Show/Season 2/05.mkv")?.episode, 5);
  assert.equal(parseDownloadTorrentEpisode("Show - 05v2.mkv")?.episode, 5);
  assert.equal(parseDownloadTorrentEpisode("[Group] Show - 1080 (1080p).mkv")?.episode, 1080);
  assert.equal(parseDownloadTorrentEpisode("Severance.S02.E05.1080p.WEB-DL")?.season, 2);
  assert.equal(parseDownloadTorrentEpisode("Severance.S02.E05.1080p.WEB-DL")?.episode, 5);
  assert.equal(parseDownloadTorrentEpisode("Severance.S02.EP05.1080p.WEB-DL")?.season, 2);
  assert.equal(parseDownloadTorrentEpisode("Severance.S02.EP05.1080p.WEB-DL")?.episode, 5);
  assert.equal(parseDownloadTorrentEpisode("Show - 2019.mkv"), null);
  assert.equal(parseDownloadTorrentEpisode("Show - 1080p.mkv"), null);
});

test("matches absolute anime episode releases and whole-series packs", () => {
  const episodes = [
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((episode) => ({
      id: `s1e${episode}`,
      season: 1,
      episode
    })),
    ...[1, 2, 3, 4, 5].map((episode) => ({ id: `s2e${episode}`, season: 2, episode }))
  ];
  const base = {
    meta: { name: "Long Show", releaseInfo: "2020" },
    params: { itemId: "tt123", itemType: "series" },
    targetEpisode: { season: 2, episode: 3 },
    episodes,
    isSeries: true
  };

  const absolute = matchQbittorrentDownload({
    ...base,
    torrents: [torrent({ name: "[Group] Long Show - 13 (1080p) [ABCD].mkv" })]
  });
  assert.ok(absolute);
  assert.equal(absolute.season, 2);
  assert.equal(absolute.episode, 3);

  const complete = matchQbittorrentDownload({
    ...base,
    torrents: [torrent({ name: "Long.Show.Complete.Series.1080p.WEB-DL" })]
  });
  assert.ok(complete);
  assert.equal(complete.isSeasonPack, true);
  assert.equal(complete.season, 2);
  assert.equal(complete.episode, 3);
});

test("selects a season-less anime video file for the selected season", () => {
  const files = [{ index: 0, name: "Long Show - 15 (1080p).mkv", size: 1000, progress: 1 }];
  assert.equal(
    selectQbittorrentVideoFile(files, { isSeries: true, season: 2, episode: 15 })?.index,
    0
  );
});

test("anchor mapping uses video ordinal so subtitles do not shift the episode", () => {
  const episodes = [
    { id: "s1e1", season: 1, episode: 1 },
    { id: "s1e2", season: 1, episode: 2 },
    { id: "s1e3", season: 1, episode: 3 }
  ];
  const files = [
    { index: 0, name: "Long Show - 11.mkv", size: 1000, progress: 1 },
    { index: 1, name: "Long Show - 11.srt", size: 10, progress: 1 },
    { index: 2, name: "Long Show - 12.mkv", size: 1000, progress: 1 },
    { index: 3, name: "Long Show - 12.srt", size: 10, progress: 1 },
    { index: 4, name: "Long Show - 13.mkv", size: 1000, progress: 1 }
  ];
  const selected = resolveQbittorrentPlaybackFile(files, {
    match: {
      source: "title",
      link: { fileIdx: 0, season: 1, episode: 1 }
    },
    targetEpisode: { season: 1, episode: 3 },
    episodes,
    isSeries: true
  });
  assert.equal(selected?.index, 4);
  assert.equal(selected?.name, "Long Show - 13.mkv");
});

test("falls back to season and full-series order when no anchor exists", () => {
  const episodes = [
    { id: "s1e1", season: 1, episode: 1 },
    { id: "s1e2", season: 1, episode: 2 },
    { id: "s1e3", season: 1, episode: 3 },
    { id: "s2e1", season: 2, episode: 1 },
    { id: "s2e2", season: 2, episode: 2 }
  ];
  const files = ["01", "02", "03", "04", "05"].map((number, index) => ({
    index,
    name: `Long Show - ${number}.mkv`,
    size: 1000,
    progress: 1
  }));

  const seasonPick = resolveQbittorrentPlaybackFile(files.slice(0, 3), {
    match: { source: "title" },
    targetEpisode: { season: 1, episode: 2 },
    episodes,
    isSeries: true
  });
  assert.equal(seasonPick?.index, 1);

  const fullSeriesPick = resolveQbittorrentPlaybackFile(files, {
    match: { source: "title" },
    targetEpisode: { season: 2, episode: 2 },
    episodes,
    isSeries: true
  });
  assert.equal(fullSeriesPick?.index, 4);
});

test("an explicit null fileIdx asks EngineFS to guess instead of reusing the match index", () => {
  const candidate = buildQbittorrentPlaybackCandidate(
    { hash: HASH, fileIdx: 2, displayName: "Release" },
    { fileIdx: null }
  );
  assert.ok(candidate);
  assert.equal(candidate.fileIdx, null);
  assert.ok(candidate.id.endsWith(":auto"));
});

test("parses season-less anime episode ranges for batch releases", () => {
  const bracket = parseDownloadTorrentEpisode("[Group] Show [01-12] [1080p].mkv");
  assert.equal(bracket?.episode, 1);
  assert.equal(bracket?.episodeEnd, 12);

  const dash = parseDownloadTorrentEpisode("[Group] Show - 1071-1085 (1080p).mkv");
  assert.equal(dash?.episode, 1071);
  assert.equal(dash?.episodeEnd, 1085);
});

test("treats a multi-season range pack as covering every season", () => {
  const episodes = [
    { id: "s1e1", season: 1, episode: 1 },
    { id: "s2e4", season: 2, episode: 4 }
  ];
  for (const name of ["Demo.Show.Season.1-3.1080p.WEB-DL", "Demo.Show.S01-S03.1080p.WEB-DL"]) {
    const match = matchQbittorrentDownload({
      meta: { name: "Demo Show", releaseInfo: "2020" },
      params: { itemId: "tt1", itemType: "series" },
      torrents: [torrent({ name })],
      targetEpisode: { season: 2, episode: 4 },
      episodes,
      isSeries: true
    });
    assert.ok(match, name);
    assert.equal(match.season, 2);
    assert.equal(match.episode, 4);
  }
});

test("recognizes an anime batch pack as a series pack", () => {
  const match = matchQbittorrentDownload({
    meta: { name: "Demo Show", releaseInfo: "2020" },
    params: { itemId: "tt1", itemType: "series" },
    torrents: [torrent({ name: "Demo.Show.Batch.1080p.WEB-DL" })],
    targetEpisode: { season: 2, episode: 4 },
    episodes: [{ id: "s2e4", season: 2, episode: 4 }],
    isSeries: true
  });
  assert.ok(match);
  assert.equal(match.season, 2);
  assert.equal(match.episode, 4);
});

test("catalog matching returns every completed torrent for the title", () => {
  const seriesCatalog = matchQbittorrentCatalogTorrents({
    meta: { name: "Demo Show", releaseInfo: "2020" },
    params: { itemId: "tt1", itemType: "series" },
    torrents: [
      torrent({ hash: HASH, name: "Demo.Show.S02.1080p.WEB-DL" }),
      torrent({ hash: OTHER_HASH, name: "Unrelated.Show.S02.1080p.WEB-DL" }),
      torrent({
        hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        name: "Demo.Show.S02.720p",
        progress: 0.4
      })
    ],
    isSeries: true
  });
  assert.equal(seriesCatalog.length, 1);
  assert.equal(seriesCatalog[0].hash, HASH);
  assert.equal(seriesCatalog[0].torrentEpisode?.season, 2);

  const movieCatalog = matchQbittorrentCatalogTorrents({
    meta: { name: "The Matrix", releaseInfo: "1999" },
    params: { itemId: "tt0133093", itemType: "movie" },
    torrents: [torrent(), torrent({ hash: OTHER_HASH, name: "The.Matrix.S01E02.1080p.WEB-DL" })],
    isSeries: false
  });
  assert.equal(movieCatalog.length, 1);
  assert.equal(movieCatalog[0].hash, HASH);
});

test("ignores extras folders and sample files when listing qBittorrent videos", () => {
  const files = [
    { index: 0, name: "Show.S02E01.mkv", size: 1000, progress: 1 },
    { index: 1, name: "Extras/Behind The Scenes.mkv", size: 2000, progress: 1 },
    { index: 2, name: "Show.sample.mkv", size: 3000, progress: 1 }
  ];
  assert.deepEqual(
    listQbittorrentVideoFiles(files).map((file) => file.name),
    ["Show.S02E01.mkv"]
  );
});
