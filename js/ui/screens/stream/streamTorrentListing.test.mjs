import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  }
};
globalThis.HTMLElement = class HTMLElement {};
globalThis.HTMLImageElement = class HTMLImageElement {};
globalThis.document = {
  documentElement: {
    dir: "ltr",
    lang: "en",
    dataset: {},
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  body: {
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {}
};
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  navigator: { language: "en-US", languages: ["en-US"] }
};
globalThis.webOS = {
  service: {
    request() {
      return { cancel() {} };
    }
  }
};
globalThis.webOSSystem = { deviceInfo: "webOS 22" };

const { Platform } = await import("../../../platform/index.js");
const { DirectDebridResolver } = await import("../../../core/debrid/directDebridResolver.js");
const { TorrentSettingsStore } = await import("../../../data/local/torrentSettingsStore.js");
const { flattenStreams } = await import("./streamScreenHelpers-02-flatten-streams.js");
const { createStreamScreenMethods10 } = await import("./streamScreenMethods-10-play-stream.js");

Platform.current = { name: "webos" };

const torrentStream = {
  id: "torrent-1",
  name: "Torrentio 1080p",
  title: "Chernobyl S01E01 1080p",
  infoHash: "1c0787265557649b8c160f3f1eb53be322139b0e",
  fileIdx: 0,
  sources: ["tracker:udp://tracker.example:1337/announce"],
  addonName: "Torrentio",
  url: null
};
const magnetStream = {
  id: "magnet-1",
  title: "Comet magnet",
  url: "magnet:?xt=urn:btih:2c0787265557649b8c160f3f1eb53be322139b0e",
  addonName: "Comet"
};

test("Torrentio and Comet torrent streams stay listed while P2P and Debrid are off", () => {
  TorrentSettingsStore.setP2pEnabled(false);
  assert.equal(TorrentSettingsStore.get().p2pEnabled, false);
  assert.equal(DirectDebridResolver.isTorrentStream(torrentStream), true);
  assert.equal(DirectDebridResolver.isTorrentStream(magnetStream), true);
  assert.equal(
    DirectDebridResolver.isTorrentStream({ url: "https://cdn.example.test/video.mkv" }),
    false
  );
  assert.equal(
    DirectDebridResolver.isTorrentStream({
      clientResolve: { type: "debrid", service: "torbox", isCached: true }
    }),
    false
  );

  const flattened = flattenStreams({
    status: "success",
    data: [
      { addonName: "Torrentio", streams: [torrentStream] },
      { addonName: "Comet", streams: [magnetStream] }
    ]
  });
  assert.deepEqual(
    flattened.map((stream) => stream.addonName),
    ["Torrentio", "Comet"]
  );
});

test("playing a torrent asks for P2P consent instead of opening an empty player", async () => {
  TorrentSettingsStore.setP2pEnabled(false);
  const methods = createStreamScreenMethods10();
  const consentCalls = [];
  const ctx = {
    ...methods,
    loadToken: 1,
    params: { itemId: "tt7366338", itemType: "series", videoId: "tt7366338:1:1" },
    cancelAutoPlayCountdown() {},
    cancelAutoPlaySelectionWait() {},
    getFilteredStreams: () => [torrentStream]
  };
  assert.equal(ctx.shouldAskP2pConsent(torrentStream), true);
  ctx.openP2pConsentDialog = (streamId, options) => {
    consentCalls.push({ streamId, options });
  };

  await ctx.playStream(torrentStream.id, { autoSelected: true });

  assert.equal(consentCalls.length, 1);
  assert.equal(consentCalls[0].streamId, torrentStream.id);
  assert.equal(consentCalls[0].options.autoSelected, true);
});

test("enabling P2P from the consent dialog persists the setting and continues playback", () => {
  TorrentSettingsStore.setP2pEnabled(false);
  const methods = createStreamScreenMethods10();
  const plays = [];
  let destroyed = 0;
  const ctx = {
    ...methods,
    pendingP2pPlay: { streamId: "torrent-1", options: { autoSelected: true } },
    p2pConsentDialog: {
      destroy() {
        destroyed += 1;
      }
    },
    playStream(streamId, options) {
      plays.push({ streamId, options });
      return Promise.resolve();
    }
  };

  ctx.finishP2pConsent(true);

  assert.equal(TorrentSettingsStore.get().p2pEnabled, true);
  assert.equal(destroyed, 1);
  assert.equal(ctx.p2pConsentDialog, null);
  assert.equal(ctx.pendingP2pPlay, null);
  assert.deepEqual(plays, [{ streamId: "torrent-1", options: { autoSelected: true } }]);
});

const { createStreamScreenMethods13 } = await import("./streamScreenMethods-13-qbittorrent-tab.js");
const { createStreamScreenMethods12, TORRENT_LONG_PRESS_MS } =
  await import("./streamScreenMethods-12-qbittorrent.js");
const { QbittorrentSettingsStore } =
  await import("../../../data/local/qbittorrentSettingsStore.js");
const { Router } = await import("../../navigation/routerState.js");
const { buildLibraryItemFromStreamParams } =
  await import("./streamScreenHelpers-04-library-item.js");
const { savedLibraryRepository } =
  await import("../../../data/repository/savedLibraryRepository.js");

test("downloaded torrent items are added to the local library once", async () => {
  const params = {
    itemId: "tt1234567",
    itemType: "series",
    itemTitle: "Library Test Series",
    imdbId: "tt1234567",
    year: "2024",
    poster: "https://example.test/poster.jpg",
    backdrop: "https://example.test/backdrop.jpg",
    genres: ["Action", "Drama"]
  };
  const built = buildLibraryItemFromStreamParams(params);
  assert.equal(built.itemId, "tt1234567");
  assert.equal(built.itemType, "series");
  assert.equal(built.title, "Library Test Series");
  assert.equal(built.year, 2024);
  assert.equal(built.releaseInfo, "2024");
  assert.equal(built.imdbId, "tt1234567");
  assert.equal(built.background, "https://example.test/backdrop.jpg");
  assert.deepEqual(built.genres, ["Action", "Drama"]);
  assert.equal(buildLibraryItemFromStreamParams({}), null);

  const methods = createStreamScreenMethods12();
  const ctx = { ...methods, params };
  assert.equal(await ctx.addDownloadedStreamToLibrary(), true);
  assert.equal(await savedLibraryRepository.isSaved("tt1234567"), true);
  const afterFirst = await savedLibraryRepository.getAll(1000);
  const matching = afterFirst.filter((item) => item.contentId === "tt1234567");
  assert.equal(matching.length, 1);
  assert.equal(matching[0].contentType, "series");
  assert.equal(matching[0].title, "Library Test Series");
  assert.equal(matching[0].poster, "https://example.test/poster.jpg");
  assert.equal(matching[0].year, 2024);

  assert.equal(await ctx.addDownloadedStreamToLibrary(), true);
  const afterSecond = await savedLibraryRepository.getAll(1000);
  assert.equal(afterSecond.filter((item) => item.contentId === "tt1234567").length, 1);
});

test("OK hold on a downloadable torrent opens the stream action dialog; short OK plays", () => {
  QbittorrentSettingsStore.set({ enabled: true, baseUrl: "http://qb.example.test:8080" });
  const card = {
    dataset: { action: "playStream", streamId: torrentStream.id }
  };
  const plays = [];
  const opened = [];
  const ctx = {
    ...createStreamScreenMethods12(),
    params: { itemId: "tt7366338", itemType: "series" },
    streams: [torrentStream],
    getFilteredStreams: () => [torrentStream],
    container: { querySelector: () => card, contains: () => true },
    playStream: (streamId) => plays.push(streamId),
    openTorrentActionDialog: (streamId, options) => opened.push({ streamId, options })
  };
  const down = { keyCode: 13, preventDefault() {} };

  assert.equal(ctx.handleTorrentLongPressKeyDown(down), true);
  assert.deepEqual(plays, []);
  assert.equal(
    ctx.handleTorrentLongPressKeyUp({
      keyCode: 13,
      keyDownDurationMs: 120,
      preventDefault() {}
    }),
    true
  );
  assert.deepEqual(plays, [torrentStream.id]);
  assert.equal(opened.length, 0);

  assert.equal(ctx.handleTorrentLongPressKeyDown(down), true);
  assert.equal(
    ctx.handleTorrentLongPressKeyUp({
      keyCode: 13,
      keyDownDurationMs: TORRENT_LONG_PRESS_MS + 50,
      preventDefault() {}
    }),
    true
  );
  assert.equal(plays.length, 1);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].streamId, torrentStream.id);
  QbittorrentSettingsStore.set({ enabled: true, baseUrl: "" });
});

test("Magic Remote pointer long hold on a torrent card opens the dialog instead of playing", async () => {
  QbittorrentSettingsStore.set({ enabled: true, baseUrl: "http://qb.example.test:8080" });
  const previousGetCurrent = Router.getCurrent;
  Router.getCurrent = () => "stream";
  const card = {
    dataset: { action: "playStream", streamId: torrentStream.id },
    contains: () => false,
    closest: () => card
  };
  const plays = [];
  const opened = [];
  const ctx = {
    ...createStreamScreenMethods10(),
    ...createStreamScreenMethods12(),
    params: { itemId: "tt7366338", itemType: "series" },
    streams: [torrentStream],
    getFilteredStreams: () => [torrentStream],
    container: { querySelector: () => card, contains: (node) => node === card },
    onPointerFocus() {},
    playStream: (streamId) => plays.push(streamId),
    openTorrentActionDialog: (streamId, options) => opened.push({ streamId, options })
  };

  // Short pointer click still plays.
  ctx.handleQbittorrentPointerDown({ button: 0, target: card, timeStamp: 1000 });
  ctx.handleQbittorrentPointerUp({ target: card, timeStamp: 1100 });
  assert.equal(ctx.onPointerActivate(card), true);
  assert.deepEqual(plays, [torrentStream.id]);
  assert.equal(opened.length, 0);

  // Timer-driven hold opens the dialog while the pointer is still down, and the
  // release click is swallowed instead of playing.
  ctx.handleQbittorrentPointerDown({ button: 0, target: card, timeStamp: 2000 });
  await new Promise((resolve) => setTimeout(resolve, TORRENT_LONG_PRESS_MS + 60));
  assert.equal(opened.length, 1);
  assert.deepEqual(opened[0], { streamId: torrentStream.id, options: { fromPointer: true } });
  ctx.handleQbittorrentPointerUp({ target: card, timeStamp: 2800 });
  assert.equal(ctx.onPointerActivate(card), true);
  assert.equal(plays.length, 1);

  // A release after a slow timer also opens the dialog instead of playing.
  ctx.handleQbittorrentPointerDown({ button: 0, target: card, timeStamp: 5000 });
  ctx.handleQbittorrentPointerUp({ target: card, timeStamp: 5800 });
  assert.equal(opened.length, 2);
  assert.equal(plays.length, 1);
  assert.equal(ctx.onPointerActivate(card), true);
  assert.equal(plays.length, 1);
  Router.getCurrent = previousGetCurrent;
  QbittorrentSettingsStore.set({ enabled: true, baseUrl: "" });
});

test("qBittorrent cards carry the episode metadata used by playback", () => {
  const methods = createStreamScreenMethods13();
  assert.deepEqual(
    methods.getSelectedPlaybackEpisode.call(
      {},
      {
        playbackSeason: "2",
        playbackEpisode: "5",
        playbackVideoId: "s2e5",
        playbackEpisodeTitle: "Episode title"
      }
    ),
    { season: 2, episode: 5, videoId: "s2e5", title: "Episode title" }
  );
  assert.equal(
    methods.getSelectedPlaybackEpisode.call({}, { playbackSeason: null, playbackEpisode: null }),
    null
  );

  const next = methods.getNextEpisodeForPlayback.call(
    {
      params: {
        episodes: [
          { id: "s2e4", season: 2, episode: 4 },
          { id: "s2e5", season: 2, episode: 5 }
        ]
      }
    },
    { season: 2, episode: 4 }
  );
  assert.equal(next?.id, "s2e5");
});
