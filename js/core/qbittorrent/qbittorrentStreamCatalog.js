import {
  buildQbittorrentPlaybackCandidate,
  getQbittorrentAbsoluteEpisodePosition,
  listQbittorrentVideoFiles,
  resolveQbittorrentPlaybackFile
} from "./qbittorrentDownloadMatcher.js";

function formatCatalogSize(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "";
  }
  const gigabytes = bytes / 1e9;
  if (gigabytes >= 1) {
    return `${gigabytes.toFixed(2)} GB`;
  }
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

function episodeCoveredByTorrent(torrentEpisode, episode, episodes) {
  if (!torrentEpisode) {
    return true;
  }
  const season = Number(episode?.season);
  const episodeNumber = Number(episode?.episode);
  if (!Number.isFinite(season) || !Number.isFinite(episodeNumber) || episodeNumber <= 0) {
    return false;
  }
  if (torrentEpisode.hasEpisode) {
    const start = Number(torrentEpisode.episode);
    const end = Number.isFinite(Number(torrentEpisode.episodeEnd))
      ? Number(torrentEpisode.episodeEnd)
      : start;
    if (torrentEpisode.season != null && Number(torrentEpisode.season) !== season) {
      return false;
    }
    if (episodeNumber >= start && episodeNumber <= end) {
      return true;
    }
    if (torrentEpisode.season == null) {
      const absolute = getQbittorrentAbsoluteEpisodePosition(episodes, season, episodeNumber);
      return absolute != null && absolute >= start && absolute <= end;
    }
    return false;
  }
  if (torrentEpisode.hasSeason) {
    return Number(torrentEpisode.season) === season;
  }
  return true;
}

function buildCatalogEntry({
  hash,
  torrent,
  file,
  trackers,
  linkMatched,
  season,
  episode,
  orderIndex,
  isSeries
}) {
  const seasonNumber = season == null ? null : Number(season);
  const episodeNumber = episode == null ? null : Number(episode?.episode);
  const episodeTitle = String(episode?.title || "").trim();
  const labelParts = [];
  if (seasonNumber != null && episodeNumber != null) {
    labelParts.push(`S${seasonNumber}E${episodeNumber}`);
  }
  if (episodeTitle) {
    labelParts.push(episodeTitle);
  }
  const displayName = String(file?.name || torrent?.name || "").trim();
  const name = labelParts.join(" · ") || displayName || "qBittorrent";
  const sizeLabel = formatCatalogSize(file?.size);
  const qbittorrentLine = `qBittorrent${sizeLabel ? ` · ${sizeLabel}` : ""}`;
  const candidate = buildQbittorrentPlaybackCandidate(
    {
      hash,
      displayName,
      season: seasonNumber,
      episode: episodeNumber,
      trackers
    },
    { fileIdx: file.index, trackers, displayName }
  );
  if (!candidate) {
    return null;
  }
  return {
    ...candidate,
    name,
    title: displayName,
    description: isSeries
      ? [displayName, qbittorrentLine].filter(Boolean).join("\n")
      : qbittorrentLine,
    addonOrderIndex: Number.isFinite(Number(orderIndex)) ? Number(orderIndex) : 100000,
    catalogLinkMatched: Boolean(linkMatched),
    catalogAddedOn: Number(torrent?.added_on || 0),
    playbackSeason: seasonNumber,
    playbackEpisode: episodeNumber,
    playbackVideoId: String(episode?.id || ""),
    playbackEpisodeTitle: episodeTitle,
    playbackEpisodeLabel:
      seasonNumber != null && episodeNumber != null ? `S${seasonNumber}E${episodeNumber}` : "",
    playbackSizeBytes: Number(file?.size) || 0,
    quality: null,
    qualityValue: -1,
    streamOrigin: {
      ...(candidate.streamOrigin || {}),
      kind: "addon",
      addonId: candidate.addonId,
      addonName: candidate.addonName,
      addonOrderIndex: Number.isFinite(Number(orderIndex)) ? Number(orderIndex) : 100000,
      sourceProviderId: candidate.sourceProviderId,
      selectedStreamId: candidate.id
    }
  };
}

function preferCatalogEntry(next, current) {
  if (!current) {
    return true;
  }
  if (next.catalogLinkMatched !== current.catalogLinkMatched) {
    return next.catalogLinkMatched;
  }
  if (next.playbackSizeBytes !== current.playbackSizeBytes) {
    return next.playbackSizeBytes > current.playbackSizeBytes;
  }
  return next.catalogAddedOn > current.catalogAddedOn;
}

/**
 * Turns qBittorrent torrent/file details into one synthetic stream per
 * playable episode (or movie). The stream screen lists these under its
 * dedicated qBittorrent source tab; each entry carries the episode metadata the
 * player must use for progress and next-up.
 */
export function buildQbittorrentCatalogStreams({
  torrentDetails = [],
  episodes = [],
  isSeries = false,
  links = [],
  orderIndex = 100000
} = {}) {
  const linkByHash = new Map();
  (Array.isArray(links) ? links : []).forEach((link) => {
    const hash = String(link?.hash || "").toLowerCase();
    if (hash) {
      linkByHash.set(hash, link);
    }
  });
  const episodeList = (Array.isArray(episodes) ? episodes : [])
    .map((entry) => ({
      ...entry,
      season: Number(entry?.season),
      episode: Number(entry?.episode)
    }))
    .filter(
      (entry) =>
        Number.isFinite(entry.season) && Number.isFinite(entry.episode) && entry.episode > 0
    );

  const byEpisode = new Map();
  const movieEntries = [];
  for (const detail of Array.isArray(torrentDetails) ? torrentDetails : []) {
    const files = Array.isArray(detail?.files) ? detail.files : [];
    const videoFiles = listQbittorrentVideoFiles(files);
    if (!videoFiles.length) {
      continue;
    }
    const trackers = Array.isArray(detail?.trackers) ? detail.trackers : [];
    const link = linkByHash.get(String(detail?.hash || "").toLowerCase()) || null;
    if (!isSeries) {
      const match = {
        hash: detail.hash,
        source: link ? "linked" : "title",
        fileIdx: link?.fileIdx ?? null,
        link
      };
      const file = resolveQbittorrentPlaybackFile(files, {
        match,
        isSeries: false,
        videoFiles
      });
      if (!file) {
        continue;
      }
      const entry = buildCatalogEntry({
        hash: detail.hash,
        torrent: detail.torrent,
        file,
        trackers,
        linkMatched: Boolean(link),
        season: null,
        episode: null,
        orderIndex,
        isSeries: false
      });
      if (entry) {
        movieEntries.push(entry);
      }
      continue;
    }

    const targetEpisodes = episodeList.filter((episode) =>
      episodeCoveredByTorrent(detail?.torrentEpisode, episode, episodeList)
    );
    for (const episode of targetEpisodes) {
      const linkMatched = Boolean(
        link &&
          Number(link.season) === episode.season &&
          Number(link.episode) === episode.episode
      );
      const match = {
        hash: detail.hash,
        source: linkMatched ? "linked" : "title",
        fileIdx: linkMatched ? link.fileIdx : null,
        link,
        season: episode.season,
        episode: episode.episode
      };
      const file = resolveQbittorrentPlaybackFile(files, {
        match,
        targetEpisode: episode,
        episodes: episodeList,
        isSeries: true,
        videoFiles
      });
      if (!file) {
        continue;
      }
      const entry = buildCatalogEntry({
        hash: detail.hash,
        torrent: detail.torrent,
        file,
        trackers,
        linkMatched,
        season: episode.season,
        episode,
        orderIndex,
        isSeries: true
      });
      if (!entry) {
        continue;
      }
      const key = `${episode.season}:${episode.episode}`;
      if (preferCatalogEntry(entry, byEpisode.get(key))) {
        byEpisode.set(key, entry);
      }
    }
  }

  const entries = isSeries ? [...byEpisode.values()] : movieEntries;
  return entries.sort((left, right) => {
    if (isSeries) {
      return (
        Number(left.playbackSeason) - Number(right.playbackSeason) ||
        Number(left.playbackEpisode) - Number(right.playbackEpisode)
      );
    }
    return Number(right.playbackSizeBytes) - Number(left.playbackSizeBytes);
  });
}
