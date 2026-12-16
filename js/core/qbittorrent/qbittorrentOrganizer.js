import { QbittorrentDownloadsStore } from "../../data/local/qbittorrentDownloadsStore.js";
import {
  getQbittorrentAbsoluteEpisodePosition,
  isQbittorrentTorrentCompleted,
  listQbittorrentVideoFiles,
  parseDownloadTorrentEpisode,
  resolveQbittorrentPlaybackFile
} from "./qbittorrentDownloadMatcher.js";
import {
  getQbittorrentTorrentFiles,
  renameQbittorrentTorrentFile
} from "./qbittorrentClient.js";
import { normalizeInfoHash } from "./qbittorrentMagnet.js";

const SUBTITLE_EXTENSIONS = new Set(["srt", "ass", "ssa", "sub", "vtt", "idx", "sup"]);
const INVALID_SEGMENT_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
const MAX_SEGMENT_LENGTH = 120;
const ORGANIZE_RETRY_DELAY_MS = 60_000;
export const QBITTORRENT_ORGANIZER_VERSION = 2;

// Episode-like titles such as "Death Note 17.mkv" do not include an SxxEyy
// marker, so the trailing number is used as a fallback after the shared parser.
// Reject obvious technical/year tokens to avoid reading the show title as an episode.
const TECHNICAL_EPISODE_NUMBERS = new Set([
  144, 240, 264, 265, 266, 360, 480, 540, 576, 720, 1080, 1440, 2160, 4320
]);

const organizingHashes = new Set();
const retryAfterByHash = new Map();

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizePath(value) {
  return text(value).replace(/\\/g, "/");
}

function fileExtension(name = "") {
  const match = /\.([a-zA-Z0-9]{2,5})$/.exec(normalizePath(name));
  return match ? match[1].toLowerCase() : "";
}

function stripExtension(name = "") {
  return normalizePath(name).replace(/\.[^./]+$/, "");
}

function isSubtitleFile(name = "") {
  return SUBTITLE_EXTENSIONS.has(fileExtension(name));
}

function padNumber(value) {
  return String(Math.max(0, Math.trunc(Number(value) || 0))).padStart(2, "0");
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : null;
}

export function sanitizeQbittorrentPathSegment(value = "") {
  let segment = String(value ?? "")
    .replace(INVALID_SEGMENT_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  if (segment === "." || segment === "..") {
    return "";
  }
  if (segment.length > MAX_SEGMENT_LENGTH) {
    segment = segment.slice(0, MAX_SEGMENT_LENGTH).trim().replace(/[. ]+$/g, "");
  }
  return segment;
}

export function formatQbittorrentEpisodeFileName(season, episode, extension = "", episodeEnd = null) {
  const seasonNumber = Number(season);
  const episodeNumber = positiveInteger(episode);
  if (!Number.isFinite(seasonNumber) || seasonNumber < 0 || episodeNumber == null) {
    return "";
  }
  const end = positiveInteger(episodeEnd);
  const range = end != null && end > episodeNumber ? `-E${padNumber(end)}` : "";
  const code = `S${padNumber(seasonNumber)}E${padNumber(episodeNumber)}${range}`;
  const ext = text(extension).replace(/^\./, "").toLowerCase();
  return ext ? `${code}.${ext}` : code;
}

function buildEpisodeTarget(title, season, episode, extension, episodeEnd = null) {
  const safeTitle = sanitizeQbittorrentPathSegment(title);
  const seasonNumber = Number(season);
  const fileName = formatQbittorrentEpisodeFileName(season, episode, extension, episodeEnd);
  if (!safeTitle || !Number.isFinite(seasonNumber) || seasonNumber < 0 || !fileName) {
    return "";
  }
  return `${safeTitle}/Season ${Math.trunc(seasonNumber)}/${fileName}`;
}

function normalizeEpisodes(episodes = []) {
  const seen = new Set();
  const result = [];
  (Array.isArray(episodes) ? episodes : []).forEach((entry) => {
    const seasonNumber = Number(entry?.season);
    const episodeNumber = positiveInteger(entry?.episode);
    if (!Number.isFinite(seasonNumber) || seasonNumber < 0 || episodeNumber == null) {
      return;
    }
    const key = `${seasonNumber}:${episodeNumber}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    result.push({ season: Math.trunc(seasonNumber), episode: episodeNumber });
  });
  return result;
}

function isPlausibleTrailingEpisodeNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 9999) {
    return false;
  }
  if (number >= 1900 && number <= 2099) {
    return false;
  }
  return !TECHNICAL_EPISODE_NUMBERS.has(number);
}

function stripTrailingFilenameTags(value = "") {
  let result = String(value || "").trim();
  for (let index = 0; index < 8; index += 1) {
    const next = result
      .replace(/\s*(?:\[[^\[\]]*\]|\([^()]*\)|【[^】]*】)\s*$/, "")
      .trim();
    if (next === result) {
      break;
    }
    result = next;
  }
  return result;
}

export function extractQbittorrentFilenameEpisodeNumber(name = "") {
  const normalized = normalizePath(name);
  const baseName = normalized.slice(normalized.lastIndexOf("/") + 1);
  const stem = stripTrailingFilenameTags(stripExtension(baseName));
  if (!stem) {
    return null;
  }
  const match =
    /(?:^|[\s._\-\u2013\u2014])(\d{1,4})(?:v\d+)?(?:[\s._-]*(?:-|\u2013|\u2014)[\s._-]*e?(\d{1,4}))?\s*$/i.exec(
      stem
    );
  if (!match || !isPlausibleTrailingEpisodeNumber(match[1])) {
    return null;
  }
  const episode = Number(match[1]);
  const end = Number(match[2]);
  if (match[2] && (!isPlausibleTrailingEpisodeNumber(match[2]) || end < episode)) {
    return null;
  }
  return {
    episode,
    episodeEnd: Number.isFinite(end) && end >= episode ? end : episode
  };
}

function organizerFileEpisodeInfo(name = "") {
  const parsed = parseDownloadTorrentEpisode(name);
  if (parsed?.hasEpisode) {
    const episode = positiveInteger(parsed.episode);
    if (episode == null) {
      return null;
    }
    const parsedEnd = positiveInteger(parsed.episodeEnd);
    return {
      season:
        parsed.season == null || !Number.isFinite(Number(parsed.season))
          ? null
          : Math.trunc(Number(parsed.season)),
      episode,
      episodeEnd: parsedEnd != null && parsedEnd >= episode ? parsedEnd : episode
    };
  }
  const trailing = extractQbittorrentFilenameEpisodeNumber(name);
  return trailing ? { season: null, ...trailing } : null;
}

function resolveSeasonlessNumberingMode({
  link,
  candidates,
  videos,
  assignments,
  seasonEpisodes,
  allEpisodes,
  anchorSeason,
  anchorEpisode
}) {
  if (!candidates.length) {
    return null;
  }
  const numbers = candidates.map((entry) => Number(entry.info.episode));
  const distinctNumbers = new Set(numbers);
  if (candidates.length >= 2) {
    if (distinctNumbers.size < 2) {
      return null;
    }
    if (candidates.length >= 4 && distinctNumbers.size / candidates.length < 0.5) {
      return null;
    }
  }

  const positiveEpisodes = allEpisodes
    .filter((entry) => Number(entry?.season) > 0 && Number(entry?.episode) > 0)
    .sort(
      (left, right) =>
        Number(left.season) - Number(right.season) || Number(left.episode) - Number(right.episode)
    );
  const multipleSeasons = new Set(
    positiveEpisodes.map((entry) => Number(entry.season))
  ).size > 1;
  const minCandidate = Math.min(...numbers);
  const maxCandidate = Math.max(...numbers);
  const targetNumbers = seasonEpisodes.map((entry) => Number(entry.episode));
  const targetMax = targetNumbers.length ? Math.max(...targetNumbers) : 0;
  const anchorVideo = videos.find(
    (video) => Number.isFinite(Number(link?.fileIdx)) && video.index === Number(link.fileIdx)
  );
  const anchorInfo = anchorVideo ? organizerFileEpisodeInfo(anchorVideo.name) : null;
  const anchorNumber =
    anchorInfo && anchorInfo.season == null ? Number(anchorInfo.episode) : null;
  const anchorAbsolute =
    multipleSeasons && anchorEpisode != null
      ? getQbittorrentAbsoluteEpisodePosition(positiveEpisodes, anchorSeason, anchorEpisode)
      : null;

  if (multipleSeasons && positiveEpisodes.length) {
    const anchorMatchesAbsolute = Boolean(
      anchorNumber != null &&
        anchorAbsolute != null &&
        anchorNumber === anchorAbsolute &&
        anchorNumber !== anchorEpisode
    );
    const looksLikeAbsoluteRange =
      maxCandidate > targetMax || videos.length === positiveEpisodes.length;
    if (
      (anchorMatchesAbsolute || looksLikeAbsoluteRange) &&
      minCandidate >= 1 &&
      maxCandidate <= positiveEpisodes.length
    ) {
      return "absolute";
    }
  }

  const assignedNumbers = new Set();
  assignments.forEach((assignment) => {
    if (Number(assignment.season) === Math.trunc(anchorSeason)) {
      assignedNumbers.add(Number(assignment.episode));
    }
  });
  const referenceNumbers = targetNumbers.length
    ? targetNumbers
    : Array.from(assignedNumbers);
  if (referenceNumbers.length) {
    const referenceSet = new Set(referenceNumbers);
    const referenceMax = Math.max(...referenceNumbers);
    const withinRange = minCandidate >= 1 && maxCandidate <= referenceMax;
    const overlap = numbers.filter((number) => referenceSet.has(number)).length;
    const ratio = overlap / numbers.length;
    if (
      withinRange &&
      (candidates.length === 1 ||
        ratio >= 0.5 ||
        distinctNumbers.size >= Math.min(2, referenceSet.size))
    ) {
      return "relative";
    }
  } else if (
    anchorNumber != null &&
    anchorEpisode != null &&
    anchorNumber === anchorEpisode
  ) {
    return "relative";
  }
  return null;
}

function resolveEpisodeFile(files, link, episode, episodes) {
  const anchorEpisode = positiveInteger(link?.episode);
  const anchorSeason = Number(link?.season);
  const linkMatched = Boolean(
    anchorEpisode != null &&
      Number.isFinite(anchorSeason) &&
      Number(episode?.season) === anchorSeason &&
      Number(episode?.episode) === anchorEpisode
  );
  const match = {
    hash: link?.hash,
    source: linkMatched ? "linked" : "title",
    fileIdx: linkMatched ? link?.fileIdx : null,
    link: {
      ...(link || {}),
      season: anchorSeason,
      episode: anchorEpisode
    },
    season: Number(episode?.season),
    episode: Number(episode?.episode)
  };
  return resolveQbittorrentPlaybackFile(files, {
    match,
    targetEpisode: episode,
    episodes,
    isSeries: true
  });
}

function buildFileEpisodeAssignments(link, files, videos) {
  const assignments = new Map();
  const assignmentTargets = new Set();
  if (!videos.length) {
    return assignments;
  }
  const addAssignment = (video, season, episode, episodeEnd = episode) => {
    if (!video || assignments.has(video.index)) {
      return false;
    }
    const seasonNumber = Number(season);
    const episodeNumber = positiveInteger(episode);
    if (!Number.isFinite(seasonNumber) || seasonNumber < 0 || episodeNumber == null) {
      return false;
    }
    const end = positiveInteger(episodeEnd);
    const normalizedSeason = Math.trunc(seasonNumber);
    assignments.set(video.index, {
      season: normalizedSeason,
      episode: episodeNumber,
      episodeEnd: end != null && end >= episodeNumber ? end : episodeNumber
    });
    assignmentTargets.add(`${normalizedSeason}:${episodeNumber}`);
    return true;
  };

  const anchorSeason = Number(link?.season);
  const anchorEpisode = positiveInteger(link?.episode);
  if (videos.length === 1) {
    if (
      addAssignment(
        videos[0],
        Number.isFinite(anchorSeason) ? anchorSeason : NaN,
        anchorEpisode,
        anchorEpisode
      )
    ) {
      return assignments;
    }
    const info = organizerFileEpisodeInfo(videos[0].name);
    if (info?.season != null) {
      addAssignment(videos[0], info.season, info.episode, info.episodeEnd);
    }
    return assignments;
  }

  const parsedByVideo = new Map();
  videos.forEach((video) => {
    parsedByVideo.set(video.index, organizerFileEpisodeInfo(video.name));
  });

  // Explicit season + episode file names are authoritative, including in
  // already-organized packs (Series/Season N/SxxEyy.ext).
  videos.forEach((video) => {
    const info = parsedByVideo.get(video.index);
    if (info?.season != null) {
      addAssignment(video, info.season, info.episode, info.episodeEnd);
    }
  });

  const episodes = normalizeEpisodes(link?.episodes);
  const sortedEpisodes = episodes.slice().sort(
    (left, right) => left.season - right.season || left.episode - right.episode
  );
  const seasonEpisodes = sortedEpisodes.filter(
    (episode) => episode.season === Math.trunc(anchorSeason)
  );

  // Files like "Death Note 17.mkv" or "Show - 05.mkv" only carry the episode
  // number. Map them directly when the pack numbering matches the episode list
  // instead of relying on file order (a missing metadata episode must not leave
  // one file behind in the torrent root).
  const seasonlessCandidates = videos
    .filter((video) => !assignments.has(video.index))
    .map((video) => ({ video, info: parsedByVideo.get(video.index) }))
    .filter((entry) => entry.info?.season == null && entry.info?.episode > 0);
  if (
    seasonlessCandidates.length &&
    Number.isFinite(anchorSeason) &&
    anchorSeason >= 0
  ) {
    const mode = resolveSeasonlessNumberingMode({
      link,
      candidates: seasonlessCandidates,
      videos,
      assignments,
      seasonEpisodes,
      allEpisodes: sortedEpisodes,
      anchorSeason,
      anchorEpisode
    });
    if (mode === "absolute") {
      const positiveEpisodes = sortedEpisodes.filter(
        (entry) => entry.season > 0 && entry.episode > 0
      );
      seasonlessCandidates.forEach(({ video, info }) => {
        const startEntry = positiveEpisodes[info.episode - 1];
        if (!startEntry) {
          return;
        }
        let episodeEnd = startEntry.episode;
        if (info.episodeEnd > info.episode) {
          const endEntry = positiveEpisodes[info.episodeEnd - 1];
          if (endEntry && endEntry.season === startEntry.season) {
            episodeEnd = endEntry.episode;
          }
        }
        addAssignment(video, startEntry.season, startEntry.episode, episodeEnd);
      });
    } else if (mode === "relative") {
      seasonlessCandidates.forEach(({ video, info }) => {
        addAssignment(video, anchorSeason, info.episode, info.episodeEnd);
      });
    }
  }

  if (episodes.length) {
    const sameSeasonEpisodes = seasonEpisodes;
    const candidateGroups =
      sameSeasonEpisodes.length > 0 && sameSeasonEpisodes.length < sortedEpisodes.length
        ? [sameSeasonEpisodes, sortedEpisodes]
        : [sortedEpisodes];

    candidateGroups.forEach((group) => {
      group.forEach((episode) => {
        if (assignments.size >= videos.length) {
          return;
        }
        if (assignmentTargets.has(`${episode.season}:${episode.episode}`)) {
          return;
        }
        const file = resolveEpisodeFile(files, link, episode, sortedEpisodes);
        if (!file || assignments.has(file.index)) {
          return;
        }
        const info = parseDownloadTorrentEpisode(file.name);
        if (
          info?.hasEpisode &&
          info.season != null &&
          info.episode > 0 &&
          (Number(info.season) !== episode.season || Number(info.episode) !== episode.episode)
        ) {
          return;
        }
        addAssignment(file, episode.season, episode.episode, episode.episode);
      });
    });
  }

  // Season-less anime packs often have no matching episode marker in file
  // names. The torrent that Toruvio sent carries an anchor (fileIdx + episode);
  // torrent order then maps the remaining files to adjacent episodes.
  const anchorVideo = videos.find(
    (video) => Number.isFinite(Number(link?.fileIdx)) && video.index === Number(link.fileIdx)
  );
  if (anchorVideo && Number.isFinite(anchorSeason) && anchorEpisode != null) {
    videos.forEach((video) => {
      if (assignments.has(video.index)) {
        return;
      }
      const delta = video.ordinal - anchorVideo.ordinal;
      const episode = anchorEpisode + delta;
      if (episode <= 0) {
        return;
      }
      addAssignment(video, anchorSeason, episode, episode);
    });
  }

  return assignments;
}

function targetPathInfo(targetPath, sourcePath) {
  return {
    sourceBase: stripExtension(sourcePath).toLowerCase(),
    targetBase: stripExtension(targetPath),
    targetExtension: fileExtension(targetPath)
  };
}

export function analyzeQbittorrentOrganization({ link = null, files = [] } = {}) {
  if (!link || typeof link !== "object") {
    return { plan: [], unassignedVideoPaths: [] };
  }
  if (String(link.itemType || "").toLowerCase() !== "series") {
    return { plan: [], unassignedVideoPaths: [] };
  }
  const title = text(link.title);
  if (!title) {
    return { plan: [], unassignedVideoPaths: [] };
  }
  const fileList = Array.isArray(files) ? files : [];
  const videos = listQbittorrentVideoFiles(fileList);
  if (!videos.length) {
    return { plan: [], unassignedVideoPaths: [] };
  }
  const assignments = buildFileEpisodeAssignments(link, fileList, videos);

  const candidateVideosByTarget = new Map();
  const mappedVideoIndexes = new Set();
  videos.forEach((video) => {
    const assignment = assignments.get(video.index);
    if (!assignment) {
      return;
    }
    const extension = fileExtension(video.name);
    if (!extension) {
      return;
    }
    const targetPath = buildEpisodeTarget(
      title,
      assignment.season,
      assignment.episode,
      extension,
      assignment.episodeEnd
    );
    if (!targetPath) {
      return;
    }
    mappedVideoIndexes.add(video.index);
    const existing = candidateVideosByTarget.get(targetPath);
    if (!existing || Number(video.size || 0) > Number(existing.video.size || 0)) {
      candidateVideosByTarget.set(targetPath, { video, targetPath });
    }
  });
  const unassignedVideoPaths = videos
    .filter((video) => !mappedVideoIndexes.has(video.index))
    .map((video) => video.name);

  const ops = [];
  const pushedOldPaths = new Set();
  const pushedNewPaths = new Set();
  const pushOp = (oldPath, newPath) => {
    const from = normalizePath(oldPath);
    const to = normalizePath(newPath);
    if (!from || !to || from === to) {
      return;
    }
    if (pushedOldPaths.has(from) || pushedNewPaths.has(to)) {
      return;
    }
    pushedOldPaths.add(from);
    pushedNewPaths.add(to);
    ops.push({ oldPath: text(oldPath), newPath: to });
  };

  const videoTargetBySourceBase = new Map();
  candidateVideosByTarget.forEach(({ video, targetPath }) => {
    pushOp(video.name, targetPath);
    const info = targetPathInfo(targetPath, video.name);
    videoTargetBySourceBase.set(info.sourceBase, info);
  });

  fileList.forEach((file) => {
    const name = normalizePath(file?.name);
    if (!name || !isSubtitleFile(name)) {
      return;
    }
    const subtitleBase = stripExtension(name).toLowerCase();
    let match = videoTargetBySourceBase.get(subtitleBase);
    let suffix = "";
    if (!match) {
      for (const [videoBase, info] of videoTargetBySourceBase) {
        if (subtitleBase.startsWith(`${videoBase}.`)) {
          match = info;
          suffix = subtitleBase.slice(videoBase.length);
          break;
        }
      }
    }
    if (!match) {
      return;
    }
    const extension = fileExtension(name);
    if (!extension) {
      return;
    }
    pushOp(file.name, `${match.targetBase}${suffix}.${extension}`);
  });

  return { plan: ops, unassignedVideoPaths };
}

export function buildQbittorrentOrganizationPlan(options = {}) {
  return analyzeQbittorrentOrganization(options).plan;
}

export async function organizeQbittorrentDownloads(settings = {}, torrents = []) {
  if (settings?.organizeDownloads === false) {
    return [];
  }
  const list = Array.isArray(torrents) ? torrents : [];
  if (!list.length) {
    return [];
  }
  let links = [];
  try {
    links = QbittorrentDownloadsStore.getLinks();
  } catch (error) {
    console.warn("qBittorrent organizer links read failed", error);
    return [];
  }
  const linkByHash = new Map();
  links.forEach((link) => {
    const hash = normalizeInfoHash(link?.hash);
    if (hash) {
      linkByHash.set(hash, link);
    }
  });
  if (!linkByHash.size) {
    return [];
  }

  const results = [];
  for (const torrent of list) {
    const hash = normalizeInfoHash(torrent?.hash);
    if (!hash) {
      continue;
    }
    const link = linkByHash.get(hash);
    const organizedWithCurrentVersion =
      Number(link?.organizedAt || 0) > 0 &&
      Number(link?.organizationVersion || 0) >= QBITTORRENT_ORGANIZER_VERSION;
    if (
      !link ||
      String(link.itemType || "").toLowerCase() !== "series" ||
      organizedWithCurrentVersion ||
      !isQbittorrentTorrentCompleted(torrent)
    ) {
      continue;
    }
    if (organizingHashes.has(hash)) {
      continue;
    }
    const retryAt = Number(retryAfterByHash.get(hash) || 0);
    if (retryAt > Date.now()) {
      continue;
    }
    organizingHashes.add(hash);
    try {
      const files = await getQbittorrentTorrentFiles(settings, hash);
      const { plan, unassignedVideoPaths } = analyzeQbittorrentOrganization({ link, files });
      for (const op of plan) {
        await renameQbittorrentTorrentFile(settings, hash, op.oldPath, op.newPath);
      }
      if (unassignedVideoPaths.length) {
        // Leave the link retryable when one or more video files could not be
        // mapped; otherwise the unorganized file would stay in the root forever.
        retryAfterByHash.set(hash, Date.now() + ORGANIZE_RETRY_DELAY_MS);
        console.warn("qBittorrent organize left unassigned video files", hash, unassignedVideoPaths);
        results.push({
          hash,
          renamed: plan.length,
          incomplete: true,
          unassignedVideoPaths
        });
        continue;
      }
      const updated = QbittorrentDownloadsStore.markOrganized(hash, {
        profileId: settings?.profileId,
        organizationVersion: QBITTORRENT_ORGANIZER_VERSION
      });
      if (updated) {
        retryAfterByHash.delete(hash);
      }
      results.push({ hash, renamed: plan.length });
    } catch (error) {
      retryAfterByHash.set(hash, Date.now() + ORGANIZE_RETRY_DELAY_MS);
      console.warn("qBittorrent organize failed", hash, error);
    } finally {
      organizingHashes.delete(hash);
    }
  }
  return results;
}
