/* eslint-disable no-unused-vars */
import * as internals from "./streamScreen.js";
import { QbittorrentSettingsStore, isQbittorrentConfigured } from "../../../data/local/qbittorrentSettingsStore.js";
import { QbittorrentDownloadsStore } from "../../../data/local/qbittorrentDownloadsStore.js";
import {
  getQbittorrentTorrentFiles,
  getQbittorrentTorrentTrackers,
  getQbittorrentTorrents
} from "../../../core/qbittorrent/qbittorrentClient.js";
import {
  extractQbittorrentTrackerUrls,
  matchQbittorrentCatalogTorrents
} from "../../../core/qbittorrent/qbittorrentDownloadMatcher.js";
import { buildQbittorrentCatalogStreams } from "../../../core/qbittorrent/qbittorrentStreamCatalog.js";
import { organizeQbittorrentDownloads } from "../../../core/qbittorrent/qbittorrentOrganizer.js";

const QBITTORRENT_SOURCE_NAME = "qBittorrent";
const QBITTORRENT_SOURCE_ORDER_INDEX = 100000;
const QBITTORRENT_CATALOG_TORRENT_LIMIT = 40;
const QBITTORRENT_CATALOG_FETCH_CONCURRENCY = 6;

async function mapWithConcurrency(items = [], limit = 1, mapper) {
  const list = Array.isArray(items) ? items : [];
  const results = new Array(list.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(Number(limit) || 1, list.length || 1));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < list.length) {
        const index = cursor;
        cursor += 1;
        results[index] = await mapper(list[index], index);
      }
    })
  );
  return results;
}

export function createStreamScreenMethods13() {
  const { Router, normalizeType } = internals;

  return {
    getQbittorrentCatalogEpisodes() {
      const episodes = Array.isArray(this.params?.episodes)
        ? this.params.episodes
            .map((entry) => ({
              ...entry,
              season: Number(entry?.season),
              episode: Number(entry?.episode)
            }))
            .filter(
              (entry) =>
                Number.isFinite(entry.season) &&
                Number.isFinite(entry.episode) &&
                entry.episode > 0
            )
        : [];
      if (episodes.length) {
        return episodes;
      }
      const season = Number(this.params?.season);
      const episode = Number(this.params?.episode);
      if (Number.isFinite(season) && Number.isFinite(episode) && episode > 0) {
        return [
          {
            id: String(this.params?.videoId || ""),
            season,
            episode,
            title: String(this.params?.episodeTitle || "")
          }
        ];
      }
      return [];
    },

    buildQbittorrentCatalogMeta(isSeries = false) {
      return {
        id: String(this.params?.itemId || ""),
        type: isSeries ? "series" : "movie",
        name: String(this.params?.itemTitle || this.params?.playerTitle || ""),
        originalTitle:
          this.params?.originalTitle ||
          this.params?.originalItemTitle ||
          this.params?.original_title ||
          null,
        releaseInfo: String(this.params?.year || this.params?.releaseYear || "")
      };
    },

    removeQbittorrentStreams() {
      const streamList = Array.isArray(this.streams) ? this.streams : [];
      const chipList = Array.isArray(this.sourceChips) ? this.sourceChips : [];
      const hadStreams = streamList.some(
        (stream) => stream?.addonName === QBITTORRENT_SOURCE_NAME
      );
      const hadEntries =
        hadStreams ||
        (Array.isArray(this.qbittorrentStreams) && this.qbittorrentStreams.length > 0);
      this.qbittorrentStreams = [];
      if (hadStreams) {
        this.streams = streamList.filter(
          (stream) => stream?.addonName !== QBITTORRENT_SOURCE_NAME
        );
      }
      const chipIndex = chipList.findIndex(
        (chip) => chip?.name === QBITTORRENT_SOURCE_NAME
      );
      if (chipIndex >= 0) {
        this.sourceChips = this.sourceChips.filter(
          (chip) => chip?.name !== QBITTORRENT_SOURCE_NAME
        );
      }
      if (hadEntries || chipIndex >= 0) {
        this._filteredStreamsCache = null;
        this.renderedMarkup = null;
        if (this.addonFilter === QBITTORRENT_SOURCE_NAME) {
          this.addonFilter = "all";
          this.focusState = { zone: "filter", index: 1 };
          this.listScrollTop = 0;
        }
        if (Router.getCurrent?.() === "stream") {
          this.requestRender({ delayMs: 0 });
        }
      }
    },

    async refreshQbittorrentStreams() {
      const token = Number(this.qbittorrentLoadToken || 0) + 1;
      this.qbittorrentLoadToken = token;
      const settings = QbittorrentSettingsStore.get();
      const itemId = String(this.params?.itemId || "");
      if (
        !itemId ||
        Router.getCurrent?.() !== "stream" ||
        !isQbittorrentConfigured(settings)
      ) {
        this.removeQbittorrentStreams();
        return [];
      }
      const itemType = normalizeType(this.params?.itemType);
      const isSeries = itemType === "series" || itemType === "tv";
      const episodes = isSeries ? this.getQbittorrentCatalogEpisodes() : [];
      if (isSeries && !episodes.length) {
        this.removeQbittorrentStreams();
        return [];
      }
      const stale = () =>
        token !== this.qbittorrentLoadToken ||
        Router.getCurrent?.() !== "stream" ||
        itemId !== String(this.params?.itemId || "");

      let torrents = [];
      try {
        torrents = await getQbittorrentTorrents(settings);
      } catch (error) {
        if (stale()) {
          return [];
        }
        console.warn("qBittorrent source tab refresh failed", error);
        this.removeQbittorrentStreams();
        return [];
      }
      if (stale()) {
        return [];
      }
      try {
        await organizeQbittorrentDownloads(settings, torrents);
      } catch (error) {
        console.warn("qBittorrent organizer failed", error);
      }
      if (stale()) {
        return [];
      }
      const catalog = matchQbittorrentCatalogTorrents({
        meta: this.buildQbittorrentCatalogMeta(isSeries),
        params: this.params,
        torrents,
        isSeries
      }).slice(0, QBITTORRENT_CATALOG_TORRENT_LIMIT);
      if (!catalog.length) {
        this.removeQbittorrentStreams();
        return [];
      }
      const details = await mapWithConcurrency(
        catalog,
        QBITTORRENT_CATALOG_FETCH_CONCURRENCY,
        async (entry) => {
          const [files, trackers] = await Promise.all([
            getQbittorrentTorrentFiles(settings, entry.hash).catch(() => null),
            getQbittorrentTorrentTrackers(settings, entry.hash)
              .then((value) => extractQbittorrentTrackerUrls(value))
              .catch(() => [])
          ]);
          return { ...entry, files, trackers };
        }
      );
      if (stale()) {
        return [];
      }
      let links = [];
      try {
        links = QbittorrentDownloadsStore.getLinks();
      } catch (error) {
        console.warn("qBittorrent catalog links read failed", error);
      }
      const entries = buildQbittorrentCatalogStreams({
        torrentDetails: details,
        episodes,
        isSeries,
        links,
        orderIndex: QBITTORRENT_SOURCE_ORDER_INDEX
      });
      if (stale()) {
        return [];
      }
      this.qbittorrentStreams = entries;
      this.streams = [
        ...(Array.isArray(this.streams) ? this.streams : []).filter(
          (stream) => stream?.addonName !== QBITTORRENT_SOURCE_NAME
        ),
        ...entries
      ];
      this.sourceChips = (Array.isArray(this.sourceChips) ? this.sourceChips : []).filter(
        (chip) => chip?.name !== QBITTORRENT_SOURCE_NAME
      );
      if (entries.length) {
        this.sourceChips.push({
          name: QBITTORRENT_SOURCE_NAME,
          status: "success",
          orderIndex: QBITTORRENT_SOURCE_ORDER_INDEX
        });
      }
      this._filteredStreamsCache = null;
      this.renderedMarkup = null;
      if (!entries.length && this.addonFilter === QBITTORRENT_SOURCE_NAME) {
        this.addonFilter = "all";
        this.focusState = { zone: "filter", index: 1 };
        this.listScrollTop = 0;
      }
      this.requestRender({ delayMs: 0 });
      return entries;
    },

    getSelectedPlaybackEpisode(selected = null) {
      const season = Number(selected?.playbackSeason);
      const episode = Number(selected?.playbackEpisode);
      if (!Number.isFinite(season) || !Number.isFinite(episode) || episode <= 0) {
        return null;
      }
      return {
        season,
        episode,
        videoId: String(selected?.playbackVideoId || ""),
        title: String(selected?.playbackEpisodeTitle || "")
      };
    },

    getNextEpisodeForPlayback(episode = null) {
      const list = Array.isArray(this.params?.episodes) ? this.params.episodes : [];
      if (!episode || !list.length) {
        return null;
      }
      const index = list.findIndex(
        (entry) =>
          Number(entry?.season) === Number(episode.season) &&
          Number(entry?.episode) === Number(episode.episode)
      );
      return index >= 0 ? list[index + 1] || null : null;
    }
  };
}
