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

const {
  buildQbittorrentOrganizationPlan,
  formatQbittorrentEpisodeFileName,
  sanitizeQbittorrentPathSegment
} = await import("./qbittorrentOrganizer.js");

const HASH = "0123456789abcdef0123456789abcdef01234567";

function video(index, name, overrides = {}) {
  return { index, name, size: 1_000_000_000, progress: 1, priority: 1, ...overrides };
}

test("formats SxxEyy names and sanitizes path segments", () => {
  assert.equal(formatQbittorrentEpisodeFileName(2, 1, ".MKV"), "S02E01.mkv");
  assert.equal(formatQbittorrentEpisodeFileName(12, 105, "mp4"), "S12E105.mp4");
  assert.equal(formatQbittorrentEpisodeFileName(1, 2, ".mkv", 3), "S01E02-E03.mkv");
  assert.equal(sanitizeQbittorrentPathSegment("Re:Zero / Season? "), "Re Zero Season");
  assert.equal(sanitizeQbittorrentPathSegment(".."), "");
});

test("organizes a single downloaded anime episode into Series/Season/SxxEyy", () => {
  const plan = buildQbittorrentOrganizationPlan({
    link: {
      hash: HASH,
      itemType: "series",
      title: "Jujutsu Kaisen",
      season: 2,
      episode: 1,
      fileIdx: 0
    },
    files: [video(0, "[SubsPlease] Jujutsu Kaisen - 25 (1080p).mkv")]
  });
  assert.deepEqual(plan, [
    {
      oldPath: "[SubsPlease] Jujutsu Kaisen - 25 (1080p).mkv",
      newPath: "Jujutsu Kaisen/Season 2/S02E01.mkv"
    }
  ]);
});

test("renames a season pack and moves sidecar subtitles with the episodes", () => {
  const plan = buildQbittorrentOrganizationPlan({
    link: {
      hash: HASH,
      itemType: "series",
      title: "Jujutsu Kaisen",
      season: 2,
      episode: 1,
      fileIdx: 0
    },
    files: [
      video(0, "Release/Show.S02E01.1080p.mkv"),
      video(1, "Release/Show.S02E02.1080p.mkv"),
      { index: 2, name: "Release/Show.S02E01.1080p.en.srt", size: 10_000, progress: 1 },
      { index: 3, name: "Release/Show.S02E02.1080p.ass", size: 10_000, progress: 1 },
      { index: 4, name: "Release/readme.nfo", size: 1_000, progress: 1 }
    ]
  });
  assert.deepEqual(
    plan.map((entry) => entry.newPath),
    [
      "Jujutsu Kaisen/Season 2/S02E01.mkv",
      "Jujutsu Kaisen/Season 2/S02E02.mkv",
      "Jujutsu Kaisen/Season 2/S02E01.en.srt",
      "Jujutsu Kaisen/Season 2/S02E02.ass"
    ]
  );
  assert.ok(plan.every((entry) => entry.oldPath.startsWith("Release/Show.")));
});

test("maps season-less anime pack files by the stored episode list", () => {
  const episodes = [
    { season: 2, episode: 1 },
    { season: 2, episode: 2 },
    { season: 2, episode: 3 }
  ];
  const plan = buildQbittorrentOrganizationPlan({
    link: {
      hash: HASH,
      itemType: "series",
      title: "Jujutsu Kaisen",
      season: 2,
      episode: 1,
      fileIdx: 0,
      episodes
    },
    files: [
      video(0, "JJK - 25.mkv"),
      video(1, "JJK - 26.mkv"),
      video(2, "JJK - 27.mkv")
    ]
  });
  assert.deepEqual(
    plan.map((entry) => entry.newPath),
    [
      "Jujutsu Kaisen/Season 2/S02E01.mkv",
      "Jujutsu Kaisen/Season 2/S02E02.mkv",
      "Jujutsu Kaisen/Season 2/S02E03.mkv"
    ]
  );
});

test("keeps a duplicate episode target on the largest file and is idempotent after organizing", () => {
  const link = {
    hash: HASH,
    itemType: "series",
    title: "Jujutsu Kaisen",
    season: 2,
    episode: 1,
    fileIdx: 0
  };
  const duplicatePlan = buildQbittorrentOrganizationPlan({
    link,
    files: [
      video(0, "Release/Show.S02E01.720p.mkv", { size: 500_000_000 }),
      video(1, "Release/Show.S02E01.1080p.mkv", { size: 1_500_000_000 })
    ]
  });
  assert.deepEqual(duplicatePlan, [
    {
      oldPath: "Release/Show.S02E01.1080p.mkv",
      newPath: "Jujutsu Kaisen/Season 2/S02E01.mkv"
    }
  ]);

  const alreadyOrganized = buildQbittorrentOrganizationPlan({
    link,
    files: [video(0, "Jujutsu Kaisen/Season 2/S02E01.mkv")]
  });
  assert.deepEqual(alreadyOrganized, []);
});

test("organizes a plain numbered Death Note pack even when one episode is missing from the map", () => {
  const episodes = Array.from({ length: 37 }, (_, index) => ({
    season: 1,
    episode: index + 1
  })).filter((episode) => episode.episode !== 17);
  const files = Array.from({ length: 37 }, (_, index) =>
    video(index, `Death Note ${String(index + 1).padStart(2, "0")}.mkv`)
  );
  const plan = buildQbittorrentOrganizationPlan({
    link: {
      hash: HASH,
      itemType: "series",
      title: "Death Note",
      season: 1,
      episode: 1,
      fileIdx: 0,
      episodes
    },
    files
  });
  assert.equal(plan.length, 37);
  assert.deepEqual(
    plan.find((entry) => entry.oldPath === "Death Note 17.mkv"),
    {
      oldPath: "Death Note 17.mkv",
      newPath: "Death Note/Season 1/S01E17.mkv"
    }
  );
  assert.equal(
    plan.find((entry) => entry.oldPath === "Death Note 37.mkv")?.newPath,
    "Death Note/Season 1/S01E37.mkv"
  );
});

test("finishes organizing a partially renamed plain-numbered pack from its filename", () => {
  const files = Array.from({ length: 37 }, (_, index) => {
    const episode = index + 1;
    return video(
      index,
      episode === 17
        ? "Death Note 17.mkv"
        : `Death Note/Season 1/S01E${String(episode).padStart(2, "0")}.mkv`
    );
  });
  const plan = buildQbittorrentOrganizationPlan({
    link: {
      hash: HASH,
      itemType: "series",
      title: "Death Note",
      season: 1,
      episode: 1,
      fileIdx: 0,
      episodes: Array.from({ length: 37 }, (_, index) => ({
        season: 1,
        episode: index + 1
      }))
    },
    files
  });
  assert.deepEqual(plan, [
    {
      oldPath: "Death Note 17.mkv",
      newPath: "Death Note/Season 1/S01E17.mkv"
    }
  ]);
});

test("maps seasonless multi-season packs by absolute numbering", () => {
  const episodes = [
    { season: 1, episode: 1 },
    { season: 1, episode: 2 },
    { season: 1, episode: 3 },
    { season: 2, episode: 1 },
    { season: 2, episode: 2 },
    { season: 2, episode: 3 }
  ];
  const files = ["01", "02", "03", "04", "05", "06"].map((number, index) =>
    video(index, `Long Show - ${number}.mkv`)
  );
  const plan = buildQbittorrentOrganizationPlan({
    link: {
      hash: HASH,
      itemType: "series",
      title: "Long Show",
      season: 2,
      episode: 1,
      fileIdx: 3,
      episodes
    },
    files
  });
  assert.deepEqual(
    plan.map((entry) => entry.newPath),
    [
      "Long Show/Season 1/S01E01.mkv",
      "Long Show/Season 1/S01E02.mkv",
      "Long Show/Season 1/S01E03.mkv",
      "Long Show/Season 2/S02E01.mkv",
      "Long Show/Season 2/S02E02.mkv",
      "Long Show/Season 2/S02E03.mkv"
    ]
  );
});

test("does not organize movie downloads", () => {
  const plan = buildQbittorrentOrganizationPlan({
    link: {
      hash: HASH,
      itemType: "movie",
      title: "The Matrix",
      fileIdx: 0
    },
    files: [video(0, "The.Matrix.1999.1080p.mkv")]
  });
  assert.deepEqual(plan, []);
});
