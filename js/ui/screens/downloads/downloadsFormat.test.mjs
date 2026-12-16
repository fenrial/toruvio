import assert from "node:assert/strict";
import test from "node:test";

import {
  filterTorrentsBySettings,
  formatBytes,
  formatEtaSeconds,
  formatProgressPercent,
  formatSpeedBytesPerSecond,
  getTorrentStateLabel,
  isTorrentErrorState,
  isTorrentPausedState,
  sortTorrentsForDisplay
} from "./downloadsFormat.js";

test("formatBytes formats sizes with sensible precision", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.50 KB");
  assert.equal(formatBytes(15 * 1024 * 1024), "15.0 MB");
  assert.equal(formatBytes(250 * 1024 * 1024 * 1024), "250 GB");
  assert.equal(formatBytes(-1), "—");
  assert.equal(formatBytes("nope"), "—");
});

test("speed, ETA and progress formatting handle missing values", () => {
  assert.equal(formatSpeedBytesPerSecond(0, { fallback: "" }), "");
  assert.equal(formatSpeedBytesPerSecond(2048), "2.00 KB/s");
  assert.equal(formatEtaSeconds(0), "0s");
  assert.equal(formatEtaSeconds(125), "2m 05s");
  assert.equal(formatEtaSeconds(3720), "1h 02m");
  assert.equal(formatEtaSeconds(8640000, { fallback: "" }), "");
  assert.equal(formatEtaSeconds(-5, { fallback: "" }), "");
  assert.equal(formatProgressPercent(0.4567), 45.7);
  assert.equal(formatProgressPercent(1.5), 100);
  assert.equal(formatProgressPercent(undefined), 0);
});

test("pause, error and state labels cover qBittorrent states", () => {
  assert.equal(isTorrentPausedState("pausedDL"), true);
  assert.equal(isTorrentPausedState("stoppedUP"), true);
  assert.equal(isTorrentPausedState("downloading"), false);
  assert.equal(isTorrentErrorState("missingFiles"), true);
  assert.equal(isTorrentErrorState("error"), true);
  assert.equal(isTorrentErrorState("downloading"), false);

  assert.equal(getTorrentStateLabel("downloading").key, "downloads_state_downloading");
  assert.equal(getTorrentStateLabel("stoppedDL").key, "downloads_state_paused");
  assert.equal(getTorrentStateLabel("stalledUP").key, "downloads_state_completed");
  assert.equal(getTorrentStateLabel("unknownState").key, "downloads_state_unknown");
  assert.equal(getTorrentStateLabel("").key, "downloads_state_unknown");
});

test("filterTorrentsBySettings filters by category unless all transfers are shown", () => {
  const torrents = [
    { name: "A", category: "toruvio" },
    { name: "B", category: "films" },
    { name: "C", category: " Toruvio " },
    { name: "D" }
  ];
  assert.deepEqual(
    filterTorrentsBySettings(torrents, { category: "toruvio" }).map((item) => item.name),
    ["A", "C"]
  );
  assert.deepEqual(
    filterTorrentsBySettings(torrents, { category: "toruvio", showAllTransfers: true }).map(
      (item) => item.name
    ),
    ["A", "B", "C", "D"]
  );
  assert.deepEqual(
    filterTorrentsBySettings(torrents, { category: "" }).map((item) => item.name),
    ["A", "B", "C", "D"]
  );
});

test("sortTorrentsForDisplay lists newest torrents first", () => {
  const sorted = sortTorrentsForDisplay([
    { name: "Old", added_on: 100 },
    { name: "New", added_on: 300 },
    { name: "Middle", added_on: 200 }
  ]);
  assert.deepEqual(
    sorted.map((item) => item.name),
    ["New", "Middle", "Old"]
  );
});
