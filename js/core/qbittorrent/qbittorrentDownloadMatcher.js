import { buildMagnetUriFromInfoHash, normalizeInfoHash } from "./qbittorrentMagnet.js";

const COMPLETED_BLOCKED_STATES = new Set([
  "error",
  "missingFiles",
  "checkingDL",
  "checkingUP",
  "checkingResumeData",
  "moving",
  "allocating",
  "metaDL",
  "unknown"
]);

const VIDEO_EXTENSIONS = new Set([
  "3gp",
  "avi",
  "divx",
  "flv",
  "iso",
  "m2ts",
  "m4v",
  "mkv",
  "mov",
  "mp4",
  "mpeg",
  "mpg",
  "mts",
  "ogm",
  "ogv",
  "ts",
  "vob",
  "webm",
  "wmv"
]);

const tokenPattern =
  /[^0-9a-z\u00c0-\u024f\u0370-\u03ff\u0400-\u04ff\u0590-\u05ff\u0600-\u06ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/i;

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizedTokenText(value = "") {
  let source = String(value || "");
  try {
    source = source.normalize("NFKD");
  } catch (_) {
    // Older engines may not expose String#normalize; the raw text still works.
  }
  return source
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/['\u2018\u2019`]/g, "")
    .toLowerCase();
}

const TITLE_TOKEN_CACHE = new Map();
const TITLE_TOKEN_CACHE_LIMIT = 500;

export function tokenizeDownloadTitle(value = "") {
  const key = String(value || "");
  const cached = TITLE_TOKEN_CACHE.get(key);
  if (cached) {
    // Refresh LRU position; episode focus re-tokenizes the same torrent names.
    TITLE_TOKEN_CACHE.delete(key);
    TITLE_TOKEN_CACHE.set(key, cached);
    return cached;
  }
  const tokens = normalizedTokenText(value)
    .split(tokenPattern)
    .map((token) => token.trim())
    .filter(Boolean);
  TITLE_TOKEN_CACHE.set(key, tokens);
  if (TITLE_TOKEN_CACHE.size > TITLE_TOKEN_CACHE_LIMIT) {
    TITLE_TOKEN_CACHE.delete(TITLE_TOKEN_CACHE.keys().next().value);
  }
  return tokens;
}

function tokenSequenceIndex(haystack = [], needle = []) {
  if (!needle.length || needle.length > haystack.length) {
    return -1;
  }
  for (let index = 0; index <= haystack.length - needle.length; index += 1) {
    let matched = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return index;
    }
  }
  return -1;
}

function orderedTokenMatchCount(haystack = [], needle = []) {
  let matched = 0;
  let cursor = 0;
  needle.forEach((token) => {
    for (let index = cursor; index < haystack.length; index += 1) {
      if (haystack[index] === token) {
        matched += 1;
        cursor = index + 1;
        break;
      }
    }
  });
  return matched;
}

function firstYear(value = "") {
  const match = String(value || "").match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : null;
}

function uniqueTextList(values = []) {
  const seen = new Set();
  const result = [];
  (Array.isArray(values) ? values : []).forEach((value) => {
    const normalized = text(value);
    const key = normalized.toLowerCase();
    if (normalized && !seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  });
  return result;
}

const EPISODE_PARSE_CACHE = new Map();
const EPISODE_PARSE_CACHE_LIMIT = 500;

export function parseDownloadTorrentEpisode(value = "") {
  const source = String(value || "");
  if (EPISODE_PARSE_CACHE.has(source)) {
    return EPISODE_PARSE_CACHE.get(source);
  }
  const result = parseDownloadTorrentEpisodeUncached(source);
  EPISODE_PARSE_CACHE.set(source, result);
  if (EPISODE_PARSE_CACHE.size > EPISODE_PARSE_CACHE_LIMIT) {
    EPISODE_PARSE_CACHE.delete(EPISODE_PARSE_CACHE.keys().next().value);
  }
  return result;
}

function parseDownloadTorrentEpisodeUncached(source) {
  const sxe =
    /(?:^|[^a-z0-9])s(\d{1,2})[\s._-]*e(\d{1,4})(?:[\s._-]*(?:-|\u2013|to)[\s._-]*e?(\d{1,4}))?/i.exec(
      source
    );
  if (sxe) {
    const episode = Number(sxe[2]);
    const end = Number(sxe[3]);
    return {
      hasEpisode: true,
      hasSeason: true,
      season: Number(sxe[1]),
      episode,
      episodeEnd: Number.isFinite(end) && end >= episode ? end : episode,
      seasonPack: false
    };
  }
  const cross = /(?:^|[^0-9])(\d{1,2})[xX](\d{1,4})(?:[^0-9]|$)/.exec(source);
  if (cross) {
    return {
      hasEpisode: true,
      hasSeason: true,
      season: Number(cross[1]),
      episode: Number(cross[2]),
      episodeEnd: Number(cross[2]),
      seasonPack: false
    };
  }
  // Anime releases frequently drop the season and use "Show - 15", "[15]" or
  // a bare "15.mkv" inside the pack folder. These numbers are season-less; the
  // matcher treats them as episodes of whatever season the UI selected.
  // These file-level patterns run before folder-level season tokens so a path
  // like "Season 2/05.mkv" is read as episode 5, not the season pack's folder.
  const bracketEpisode = /\[(\d{1,4})(?:v\d+)?(?:[-\u2013](\d{1,4})(?:v\d+)?)?\]/.exec(source);
  if (
    bracketEpisode &&
    isPlausibleEpisodeNumber(bracketEpisode[1]) &&
    (!bracketEpisode[2] || isPlausibleEpisodeNumber(bracketEpisode[2]))
  ) {
    return buildSeasonlessEpisodeMatch(bracketEpisode[1], bracketEpisode[2]);
  }
  const dashEpisode =
    /(?:^|[\s._])[-\u2013\u2014][\s._]*(\d{1,4})(?:v\d+)?(?:[-\u2013](\d{1,4})(?:v\d+)?)?(?=[\s._-]|\]|\)|\[|$)/i.exec(
      source
    );
  if (
    dashEpisode &&
    isPlausibleEpisodeNumber(dashEpisode[1], { allowTechnical: true }) &&
    (!dashEpisode[2] || isPlausibleEpisodeNumber(dashEpisode[2], { allowTechnical: true }))
  ) {
    return buildSeasonlessEpisodeMatch(dashEpisode[1], dashEpisode[2]);
  }
  const episodeOnly =
    /(?:^|[^a-z0-9])(?:e|ep|episode|\u044d\u043f)[\s._-]*(\d{1,4})(?:[^0-9]|$)/i.exec(source);
  if (episodeOnly) {
    // "Show.S02.EP05" carries its season before the EP token; keep it so the
    // matcher does not accept this release for every season.
    const seasonContext = /(?:^|[^a-z0-9])s(\d{1,2})(?:[^0-9]|$)/i.exec(source);
    return {
      hasEpisode: true,
      hasSeason: Boolean(seasonContext),
      season: seasonContext ? Number(seasonContext[1]) : null,
      episode: Number(episodeOnly[1]),
      episodeEnd: Number(episodeOnly[1]),
      seasonPack: false
    };
  }
  const filenameEpisode = /(?:^|[/\\])(\d{1,4})(?:v\d+)?\.[a-z0-9]{2,5}$/i.exec(source);
  if (filenameEpisode && isPlausibleEpisodeNumber(filenameEpisode[1])) {
    return buildSeasonlessEpisodeMatch(filenameEpisode[1]);
  }
  const season = /(?:^|[^a-z0-9])s(\d{1,2})(?:[^0-9]|$)/i.exec(source);
  if (season) {
    if (hasMultiSeasonRange(source)) {
      return buildSeriesPackMatch();
    }
    return {
      hasEpisode: false,
      hasSeason: true,
      season: Number(season[1]),
      episode: null,
      episodeEnd: null,
      seasonPack: true
    };
  }
  const spokenSeason =
    /(?:^|[^a-z0-9])(?:seasons?|series|\u0441\u0435\u0437\u043e\u043d)[\s._-]*(\d{1,2})(?:[^0-9]|$)/i.exec(
      source
    );
  if (spokenSeason) {
    if (hasMultiSeasonRange(source)) {
      return buildSeriesPackMatch();
    }
    return {
      hasEpisode: false,
      hasSeason: true,
      season: Number(spokenSeason[1]),
      episode: null,
      episodeEnd: null,
      seasonPack: true
    };
  }
  return null;
}

function buildSeriesPackMatch() {
  return {
    hasEpisode: false,
    hasSeason: false,
    season: null,
    episode: null,
    episodeEnd: null,
    seasonPack: true
  };
}

function hasMultiSeasonRange(name = "") {
  const source = String(name || "");
  return (
    /(?:^|[^a-z0-9])seasons?[\s._-]*\d{1,2}[\s._-]*(?:-|\u2013|to)[\s._-]*\d{1,2}(?:[^0-9]|$)/i.test(
      source
    ) || /(?:^|[^a-z0-9])s\d{1,2}[\s._-]*(?:-|\u2013|to)[\s._-]*s?\d{1,2}(?:[^0-9]|$)/i.test(source)
  );
}

const TECHNICAL_EPISODE_NUMBERS = new Set([
  144, 240, 264, 265, 266, 360, 480, 540, 576, 720, 1080, 1440, 2160, 4320
]);

function isPlausibleEpisodeNumber(value, { allowTechnical = false } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 9999) {
    return false;
  }
  if (number >= 1900 && number <= 2099) {
    return false;
  }
  // "Show - 1080" is a valid long-running anime episode; "1080p" is already
  // excluded by the dash pattern's right-hand boundary. Bracketed or bare
  // numbers are more likely resolution tags, so keep the technical guard there.
  return allowTechnical || !TECHNICAL_EPISODE_NUMBERS.has(number);
}

function buildSeasonlessEpisodeMatch(value, endValue = null) {
  const episode = Number(value);
  const end = Number(endValue);
  return {
    hasEpisode: true,
    hasSeason: false,
    season: null,
    episode,
    episodeEnd: Number.isFinite(end) && end >= episode ? end : episode,
    seasonPack: false
  };
}

function looksLikeSeriesPack(name = "") {
  const normalized = String(name || "").toLowerCase();
  return (
    /(?:^|[^a-z0-9])(?:complete|full)[\s._-]*(?:series|season|collection)(?:[^a-z0-9]|$)/i.test(
      normalized
    ) ||
    /(?:^|[^a-z0-9])complete[\s._-]*$/i.test(normalized) ||
    /(?:^|[^a-z0-9])batch(?:[^a-z0-9]|$)/i.test(normalized) ||
    /(?:^|[^a-z0-9])all[\s._-]*seasons(?:[^a-z0-9]|$)/i.test(normalized) ||
    /(?:^|[^a-z0-9])season[\s._-]*\d{1,2}(?:[^0-9]|$)/i.test(normalized) ||
    /(?:^|[^a-z0-9])s\d{1,2}(?:[^0-9]|$)/i.test(normalized)
  );
}

export function isQbittorrentTorrentCompleted(torrent = {}) {
  const state = text(torrent?.state);
  if (COMPLETED_BLOCKED_STATES.has(state)) {
    return false;
  }
  const progress = Number(torrent?.progress);
  return Number.isFinite(progress) && progress >= 1 - 1e-6;
}

export function buildQbittorrentTitleCandidates(meta = {}, params = {}) {
  return uniqueTextList([
    meta?.name,
    meta?.title,
    meta?.originalTitle,
    meta?.original_title,
    meta?.originalName,
    meta?.original_name,
    meta?.englishTitle,
    meta?.english_title,
    params?.fallbackTitle,
    params?.itemTitle
  ]);
}

function qbittorrentYearForMeta(meta = {}, params = {}) {
  return (
    firstYear(meta?.releaseInfo) ||
    firstYear(meta?.release_info) ||
    firstYear(meta?.releaseDate) ||
    firstYear(meta?.release_date) ||
    firstYear(meta?.firstAirDate) ||
    firstYear(meta?.first_air_date) ||
    firstYear(meta?.released) ||
    firstYear(meta?.year) ||
    firstYear(params?.year) ||
    null
  );
}

function qbittorrentYearForName(name = "") {
  return firstYear(name);
}

function titleMatchScore(nameTokens, metaTitles, metaYear, torrentYear) {
  let titleScore = 0;
  let matchedTitle = "";
  (Array.isArray(metaTitles) ? metaTitles : []).forEach((candidate) => {
    const candidateTokens = tokenizeDownloadTitle(candidate);
    if (!candidateTokens.length) {
      return;
    }
    let score = 0;
    if (tokenSequenceIndex(nameTokens, candidateTokens) >= 0) {
      score = 100 + Math.min(20, candidateTokens.length * 2);
    } else if (candidateTokens.length >= 3) {
      const matchedTokens = orderedTokenMatchCount(nameTokens, candidateTokens);
      const fraction = matchedTokens / candidateTokens.length;
      if (fraction >= 0.8) {
        score = 55 + Math.round(fraction * 15);
      }
    }
    if (score < titleScore) {
      return;
    }
    let yearBonus = 0;
    if (metaYear && torrentYear) {
      const diff = Math.abs(metaYear - torrentYear);
      if (diff === 0) {
        yearBonus = 30;
      } else if (diff === 1) {
        yearBonus = 10;
      } else {
        yearBonus = -35;
      }
    }
    const total = score + yearBonus;
    if (total > titleScore) {
      titleScore = total;
      matchedTitle = candidate;
    }
  });
  return {
    score: titleScore,
    title: matchedTitle,
    yearConflict: Boolean(metaYear && torrentYear && Math.abs(metaYear - torrentYear) >= 2)
  };
}

function itemIdAliases(meta = {}, params = {}) {
  const ids = [];
  const add = (value) => {
    const normalized = text(value).toLowerCase();
    if (normalized) {
      ids.push(normalized);
    }
  };
  add(params?.itemId);
  add(meta?.id);
  add(meta?.imdbId);
  add(meta?.imdb_id);
  add(meta?.ids?.imdb);
  add(meta?.tmdbId);
  add(meta?.ids?.tmdb);
  add(meta?.traktId);
  add(meta?.ids?.trakt);
  return new Set(ids);
}

function linkMatchesItem(link = {}, meta = {}, params = {}) {
  const linkItemId = text(link?.itemId).toLowerCase();
  if (!linkItemId) {
    return false;
  }
  const aliases = itemIdAliases(meta, params);
  if (aliases.has(linkItemId)) {
    return true;
  }
  // A canonically-resolved detail route can switch between tt/tmdb ids. The
  // record is still a useful exact match when its title matches the active
  // title and the media type agrees.
  const linkTitleTokens = tokenizeDownloadTitle(link?.title);
  const metaTitles = buildQbittorrentTitleCandidates(meta, params);
  if (!linkTitleTokens.length) {
    return false;
  }
  return metaTitles.some((candidate) => {
    const candidateTokens = tokenizeDownloadTitle(candidate);
    return candidateTokens.length > 0 && tokenSequenceIndex(candidateTokens, linkTitleTokens) >= 0;
  });
}

function linkMatchesEpisode(link = {}, isSeries = false, targetEpisode = null) {
  if (!isSeries) {
    return true;
  }
  const targetSeason = Number(targetEpisode?.season);
  const targetEpisodeNumber = Number(targetEpisode?.episode);
  const linkSeason = Number(link?.season);
  const linkEpisode = Number(link?.episode);
  if (
    !Number.isFinite(targetSeason) ||
    !Number.isFinite(targetEpisodeNumber) ||
    targetEpisodeNumber <= 0
  ) {
    return false;
  }
  return linkSeason === targetSeason && linkEpisode === targetEpisodeNumber;
}

function indexLinksByHash(links) {
  const values = Array.isArray(links) ? links : Object.values(links || {});
  const result = new Map();
  values.forEach((link) => {
    const hash = normalizeInfoHash(link?.hash);
    if (!hash) {
      return;
    }
    if (!result.has(hash)) {
      result.set(hash, link);
    }
  });
  return result;
}

function findCompletedTorrents(torrents = []) {
  const byHash = new Map();
  (Array.isArray(torrents) ? torrents : []).forEach((torrent) => {
    const hash = normalizeInfoHash(torrent?.hash);
    if (!hash || !isQbittorrentTorrentCompleted(torrent)) {
      return;
    }
    if (!byHash.has(hash)) {
      byHash.set(hash, { hash, torrent });
    }
  });
  return byHash;
}

function buildMatch({
  hash,
  torrent,
  source,
  score,
  link = null,
  season = null,
  episode = null,
  isSeasonPack = false
}) {
  const linkedTrackers = Array.isArray(link?.trackers) ? link.trackers : [];
  return {
    hash,
    torrent,
    source,
    score,
    link,
    season,
    episode,
    isSeasonPack,
    fileIdx:
      link && Number.isFinite(Number(link.fileIdx)) && Number(link.fileIdx) >= 0
        ? Number(link.fileIdx)
        : null,
    displayName: text(link?.displayName) || text(torrent?.name) || hash,
    magnet: text(link?.magnet),
    trackers: uniqueTextList(linkedTrackers)
  };
}

export function matchQbittorrentDownload({
  meta = {},
  params = {},
  torrents = [],
  links = null,
  targetEpisode = null,
  episodes = [],
  isSeries = false
} = {}) {
  const completedByHash = findCompletedTorrents(torrents);
  if (!completedByHash.size) {
    return null;
  }
  const linksByHash = indexLinksByHash(links);

  // A torrent Toruvio sent itself carries the exact item/episode/file mapping,
  // so it wins over title guessing even when the release name is ambiguous.
  let bestLinked = null;
  linksByHash.forEach((link, hash) => {
    const completed = completedByHash.get(hash);
    if (!completed) {
      return;
    }
    if (
      !linkMatchesItem(link, meta, params) ||
      !linkMatchesEpisode(link, isSeries, targetEpisode)
    ) {
      return;
    }
    const match = buildMatch({
      hash,
      torrent: completed.torrent,
      source: "linked",
      score: 1000 + Number(link?.addedAt || 0) / 1e13,
      link,
      season: isSeries ? Number(targetEpisode?.season) : null,
      episode: isSeries ? Number(targetEpisode?.episode) : null,
      isSeasonPack: false
    });
    if (!bestLinked || match.score > bestLinked.score) {
      bestLinked = match;
    }
  });
  if (bestLinked) {
    return bestLinked;
  }

  const metaTitles = buildQbittorrentTitleCandidates(meta, params);
  if (!metaTitles.length) {
    return null;
  }
  const metaYear = qbittorrentYearForMeta(meta, params);
  const targetSeason = Number(targetEpisode?.season);
  const targetEpisodeNumber = Number(targetEpisode?.episode);
  if (
    isSeries &&
    (!Number.isFinite(targetSeason) ||
      !Number.isFinite(targetEpisodeNumber) ||
      targetEpisodeNumber <= 0)
  ) {
    return null;
  }
  // Long-running anime releases use absolute numbering ("One Piece - 1085")
  // while the detail page shows a season-relative episode. Compare both so the
  // same torrent matches S21E15 and its absolute episode 1085.
  const targetAbsoluteEpisode = isSeries
    ? absoluteEpisodePosition(episodes, targetSeason, targetEpisodeNumber)
    : null;

  let best = null;
  completedByHash.forEach(({ hash, torrent }, hashKey) => {
    const name = text(torrent?.name);
    if (!name) {
      return;
    }
    const nameTokens = tokenizeDownloadTitle(name);
    if (!nameTokens.length) {
      return;
    }
    const torrentEpisode = parseDownloadTorrentEpisode(name);
    if (!isSeries && (torrentEpisode || looksLikeSeriesPack(name))) {
      return;
    }
    const fullSeriesPack = !torrentEpisode && looksLikeSeriesPack(name);
    if (isSeries) {
      if (!torrentEpisode && !fullSeriesPack) {
        return;
      }
      if (torrentEpisode?.hasEpisode) {
        if (torrentEpisode.season != null && torrentEpisode.season !== targetSeason) {
          return;
        }
        // Season-less anime numbering ("Show - 15") is matched against the
        // season selected in the UI; the file resolver maps the actual index.
        const episodeEnd = Number.isFinite(Number(torrentEpisode.episodeEnd))
          ? Number(torrentEpisode.episodeEnd)
          : Number(torrentEpisode.episode);
        const matchesRelative =
          targetEpisodeNumber >= Number(torrentEpisode.episode) &&
          targetEpisodeNumber <= episodeEnd;
        const matchesAbsolute =
          torrentEpisode.season == null &&
          targetAbsoluteEpisode != null &&
          targetAbsoluteEpisode >= Number(torrentEpisode.episode) &&
          targetAbsoluteEpisode <= episodeEnd;
        if (!matchesRelative && !matchesAbsolute) {
          return;
        }
      } else if (torrentEpisode?.hasSeason) {
        if (torrentEpisode.season !== targetSeason) {
          return;
        }
      }
    }

    const torrentYear = qbittorrentYearForName(name);
    const titleScore = titleMatchScore(nameTokens, metaTitles, metaYear, torrentYear);
    if (!titleScore.title) {
      return;
    }
    if (!isSeries && titleScore.yearConflict) {
      return;
    }
    const episodeScore = isSeries
      ? torrentEpisode?.hasEpisode
        ? 120
        : fullSeriesPack
          ? 60
          : 75
      : 0;
    const totalScore = titleScore.score + episodeScore;
    const minimumScore = isSeries ? 120 : 100;
    if (totalScore < minimumScore) {
      return;
    }
    const isSeasonPack = Boolean(isSeries && !torrentEpisode?.hasEpisode);
    const link = linksByHash.get(hashKey) || null;
    const match = buildMatch({
      hash,
      torrent,
      source: "title",
      score: totalScore,
      link,
      season: isSeries ? targetSeason : null,
      episode: isSeries ? targetEpisodeNumber : null,
      isSeasonPack
    });
    if (
      !best ||
      match.score > best.score ||
      (match.score === best.score &&
        Number(torrent?.added_on || 0) > Number(best.torrent?.added_on || 0))
    ) {
      best = match;
    }
  });
  return best;
}

/**
 * Title-level catalog used by the stream screen's qBittorrent tab: returns
 * every completed torrent that belongs to this movie/series, without picking a
 * target episode.
 */
export function matchQbittorrentCatalogTorrents({
  meta = {},
  params = {},
  torrents = [],
  isSeries = false
} = {}) {
  const metaTitles = buildQbittorrentTitleCandidates(meta, params);
  if (!metaTitles.length) {
    return [];
  }
  const metaYear = qbittorrentYearForMeta(meta, params);
  const results = [];
  findCompletedTorrents(torrents).forEach(({ hash, torrent }) => {
    const name = text(torrent?.name);
    const nameTokens = tokenizeDownloadTitle(name);
    if (!nameTokens.length) {
      return;
    }
    const torrentEpisode = parseDownloadTorrentEpisode(name);
    const fullSeriesPack = !torrentEpisode && looksLikeSeriesPack(name);
    if (!isSeries) {
      if (torrentEpisode || looksLikeSeriesPack(name)) {
        return;
      }
    } else if (!torrentEpisode && !fullSeriesPack) {
      return;
    }
    const torrentYear = qbittorrentYearForName(name);
    const titleScore = titleMatchScore(nameTokens, metaTitles, metaYear, torrentYear);
    if (!titleScore.title || titleScore.score < 100) {
      return;
    }
    if (!isSeries && titleScore.yearConflict) {
      return;
    }
    results.push({
      hash,
      torrent,
      torrentEpisode,
      fullSeriesPack,
      isSeasonPack: Boolean(isSeries && !torrentEpisode?.hasEpisode),
      score: titleScore.score
    });
  });
  return results.sort(
    (left, right) =>
      right.score - left.score ||
      Number(right.torrent?.added_on || 0) - Number(left.torrent?.added_on || 0)
  );
}

export function getQbittorrentAbsoluteEpisodePosition(
  episodes = [],
  season = null,
  episode = null
) {
  return absoluteEpisodePosition(episodes, season, episode);
}

export function isDownloadVideoFile(name = "") {
  const match = String(name || "")
    .trim()
    .toLowerCase()
    .match(/\.([a-z0-9]{2,5})$/);
  return Boolean(match && VIDEO_EXTENSIONS.has(match[1]));
}

function isSampleVideo(name = "") {
  const normalized = ` ${String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")} `;
  return normalized.includes(" sample ");
}

function isExtraVideo(name = "") {
  if (isSampleVideo(name)) {
    return true;
  }
  const normalized = String(name || "")
    .toLowerCase()
    .replace(/\\/g, "/");
  return (
    /(?:^|\/)(?:extras?|featurettes?|bonus|behind[ ._-]*the[ ._-]*scenes|deleted[ ._-]*scenes?)\//.test(
      normalized
    ) ||
    /(?:^|[/._ -])(?:featurette|behind[ ._-]*the[ ._-]*scenes|deleted[ ._-]*scenes?)(?:[/._ -]|$)/.test(
      normalized
    )
  );
}

function fileIndexValue(file, fallbackIndex) {
  const explicit = Number(file?.index);
  if (Number.isFinite(explicit) && explicit >= 0) {
    return explicit;
  }
  return fallbackIndex;
}

function fileIsAvailable(file = {}) {
  const progress = Number(file?.progress);
  if (Number.isFinite(progress) && progress < 0.99) {
    return false;
  }
  const priority = Number(file?.priority);
  const amountLeft = Number(file?.amount_left);
  if (priority === 0 && Number.isFinite(amountLeft) && amountLeft > 0) {
    return false;
  }
  return true;
}

export function listQbittorrentVideoFiles(files = []) {
  return (Array.isArray(files) ? files : [])
    .map((file, index) => ({
      raw: file,
      index: fileIndexValue(file, index),
      name: text(file?.name),
      size: Number(file?.size) || 0
    }))
    .filter((file) => file.name && isDownloadVideoFile(file.name) && fileIsAvailable(file.raw))
    .filter((file) => !isExtraVideo(file.name))
    .sort((left, right) => left.index - right.index)
    .map((file, ordinal) => ({ ...file, ordinal }));
}

function publicVideoFile(file) {
  return file ? { raw: file.raw, index: file.index, name: file.name, size: file.size } : null;
}

function episodeMatchesTarget(info, targetSeason, targetEpisode, targetAbsoluteEpisode = null) {
  if (!info?.hasEpisode) {
    return false;
  }
  if (info.season != null && info.season !== targetSeason) {
    return false;
  }
  const start = Number(info.episode);
  const end = Number.isFinite(Number(info.episodeEnd)) ? Number(info.episodeEnd) : start;
  if (targetEpisode >= start && targetEpisode <= end) {
    return true;
  }
  return (
    info.season == null &&
    targetAbsoluteEpisode != null &&
    targetAbsoluteEpisode >= start &&
    targetAbsoluteEpisode <= end
  );
}

function candidateMatchesTarget(file, targetSeason, targetEpisode, targetAbsoluteEpisode = null) {
  const info = parseDownloadTorrentEpisode(file?.name);
  if (!info?.hasEpisode) {
    return true;
  }
  // Anime packs often use season-less absolute numbering; the anchor/order
  // mapping is the only way to relate those numbers to TMDB seasons.
  if (info.season == null) {
    return true;
  }
  return episodeMatchesTarget(info, targetSeason, targetEpisode, targetAbsoluteEpisode);
}

function absoluteEpisodePosition(episodes = [], season = null, episode = null) {
  const targetSeason = Number(season);
  const targetEpisode = Number(episode);
  if (!Number.isFinite(targetSeason) || !Number.isFinite(targetEpisode)) {
    return null;
  }
  const sorted = (Array.isArray(episodes) ? episodes : [])
    .filter((entry) => Number(entry?.season) > 0 && Number(entry?.episode) > 0)
    .sort(
      (left, right) =>
        Number(left.season) - Number(right.season) || Number(left.episode) - Number(right.episode)
    );
  const index = sorted.findIndex(
    (entry) => Number(entry.season) === targetSeason && Number(entry.episode) === targetEpisode
  );
  return index >= 0 ? index + 1 : null;
}

export function selectQbittorrentVideoFile(
  files = [],
  { isSeries = false, season = null, episode = null } = {}
) {
  const videos = listQbittorrentVideoFiles(files);
  if (!videos.length) {
    return null;
  }
  if (!isSeries) {
    return publicVideoFile(videos.slice().sort((left, right) => right.size - left.size)[0]);
  }
  const targetSeason = Number(season);
  const targetEpisode = Number(episode);
  if (!Number.isFinite(targetSeason) || !Number.isFinite(targetEpisode) || targetEpisode <= 0) {
    return null;
  }
  const exact = videos.find((file) =>
    episodeMatchesTarget(parseDownloadTorrentEpisode(file.name), targetSeason, targetEpisode)
  );
  if (exact) {
    return publicVideoFile(exact);
  }
  if (videos.length === 1) {
    return publicVideoFile(videos[0]);
  }
  return null;
}

export function resolveQbittorrentPlaybackFile(
  files = [],
  { match = null, targetEpisode = null, episodes = [], isSeries = false, videoFiles = null } = {}
) {
  const videos = Array.isArray(videoFiles) ? videoFiles : listQbittorrentVideoFiles(files);
  if (!videos.length) {
    return null;
  }
  if (!isSeries) {
    const linkedIndex = match?.source === "linked" ? Number(match?.fileIdx) : NaN;
    if (Number.isFinite(linkedIndex) && linkedIndex >= 0) {
      const linked = videos.find((file) => file.index === linkedIndex);
      if (linked) {
        return publicVideoFile(linked);
      }
    }
    return publicVideoFile(videos.slice().sort((left, right) => right.size - left.size)[0]);
  }

  const targetSeason = Number(targetEpisode?.season);
  const targetEpisodeNumber = Number(targetEpisode?.episode);
  if (
    !Number.isFinite(targetSeason) ||
    !Number.isFinite(targetEpisodeNumber) ||
    targetEpisodeNumber <= 0
  ) {
    return videos.length === 1 ? publicVideoFile(videos[0]) : null;
  }
  const targetAbsoluteEpisode = absoluteEpisodePosition(
    episodes,
    targetSeason,
    targetEpisodeNumber
  );

  // A file index recorded when Toruvio sent this torrent is authoritative.
  const linkedIndex = match?.source === "linked" ? Number(match?.fileIdx) : NaN;
  if (Number.isFinite(linkedIndex) && linkedIndex >= 0) {
    const linked = videos.find((file) => file.index === linkedIndex);
    if (linked) {
      return publicVideoFile(linked);
    }
  }

  const seasonRelativeMatches = videos.filter((file) => {
    const info = parseDownloadTorrentEpisode(file.name);
    return (
      Boolean(info?.hasEpisode && info.season != null) &&
      episodeMatchesTarget(info, targetSeason, targetEpisodeNumber, targetAbsoluteEpisode)
    );
  });
  if (seasonRelativeMatches.length) {
    // Prefer the main episode over same-numbered featurettes/extras.
    return publicVideoFile(
      seasonRelativeMatches.slice().sort((left, right) => right.size - left.size)[0]
    );
  }

  // Anchor: the same torrent was sent from Toruvio for another episode. Video
  // ordinals ignore interleaved subtitles/extras, so the episode delta maps to
  // the next video file even when the pack uses absolute anime numbering.
  const anchor = match?.link || null;
  const anchorFileIdx = Number(anchor?.fileIdx);
  const anchorEpisode = Number(anchor?.episode);
  const anchorSeason = Number(anchor?.season);
  if (
    Number.isFinite(anchorFileIdx) &&
    anchorFileIdx >= 0 &&
    Number.isFinite(anchorEpisode) &&
    anchorEpisode > 0 &&
    Number.isFinite(anchorSeason)
  ) {
    const anchorFile = videos.find((file) => file.index === anchorFileIdx);
    if (anchorFile) {
      let delta = null;
      if (anchorSeason === targetSeason) {
        delta = targetEpisodeNumber - anchorEpisode;
      } else {
        const anchorAbsolute = absoluteEpisodePosition(episodes, anchorSeason, anchorEpisode);
        const targetAbsolute = absoluteEpisodePosition(episodes, targetSeason, targetEpisodeNumber);
        if (anchorAbsolute != null && targetAbsolute != null) {
          delta = targetAbsolute - anchorAbsolute;
        }
      }
      if (delta != null) {
        const candidate = videos[anchorFile.ordinal + delta];
        if (
          candidate &&
          candidateMatchesTarget(
            candidate,
            targetSeason,
            targetEpisodeNumber,
            targetAbsoluteEpisode
          )
        ) {
          return publicVideoFile(candidate);
        }
      }
    }
  }

  // A complete season pack has one video per episode; torrent order follows
  // the episode order. This handles anime packs without usable episode names.
  const seasonEpisodes = (Array.isArray(episodes) ? episodes : [])
    .filter((entry) => Number(entry?.season) === targetSeason)
    .sort((left, right) => Number(left.episode) - Number(right.episode));
  const seasonIndex = seasonEpisodes.findIndex(
    (entry) => Number(entry?.episode) === targetEpisodeNumber
  );
  if (seasonIndex >= 0 && videos.length === seasonEpisodes.length) {
    return publicVideoFile(videos[seasonIndex]);
  }

  const allEpisodes = (Array.isArray(episodes) ? episodes : [])
    .filter((entry) => Number(entry?.season) > 0 && Number(entry?.episode) > 0)
    .sort(
      (left, right) =>
        Number(left.season) - Number(right.season) || Number(left.episode) - Number(right.episode)
    );
  const absoluteIndex = allEpisodes.findIndex(
    (entry) =>
      Number(entry?.season) === targetSeason && Number(entry?.episode) === targetEpisodeNumber
  );
  if (absoluteIndex >= 0 && videos.length === allEpisodes.length) {
    return publicVideoFile(videos[absoluteIndex]);
  }

  // Season-less file names are ambiguous: in a full-series pack "03" can mean
  // S1E3 or absolute episode 3. Try absolute numbering first, then relative,
  // so a full-series pack still maps S2E3 to absolute 13.
  if (targetAbsoluteEpisode != null) {
    const seasonlessAbsoluteMatches = videos.filter((file) => {
      const info = parseDownloadTorrentEpisode(file.name);
      if (!info?.hasEpisode || info.season != null) {
        return false;
      }
      const start = Number(info.episode);
      const end = Number.isFinite(Number(info.episodeEnd)) ? Number(info.episodeEnd) : start;
      return targetAbsoluteEpisode >= start && targetAbsoluteEpisode <= end;
    });
    if (seasonlessAbsoluteMatches.length) {
      return publicVideoFile(
        seasonlessAbsoluteMatches.slice().sort((left, right) => right.size - left.size)[0]
      );
    }
  }
  const seasonlessRelativeMatches = videos.filter((file) => {
    const info = parseDownloadTorrentEpisode(file.name);
    if (!info?.hasEpisode || info.season != null) {
      return false;
    }
    const start = Number(info.episode);
    const end = Number.isFinite(Number(info.episodeEnd)) ? Number(info.episodeEnd) : start;
    return targetEpisodeNumber >= start && targetEpisodeNumber <= end;
  });
  if (seasonlessRelativeMatches.length) {
    return publicVideoFile(
      seasonlessRelativeMatches.slice().sort((left, right) => right.size - left.size)[0]
    );
  }

  if (videos.length === 1) {
    const info = parseDownloadTorrentEpisode(videos[0].name);
    if (!info?.hasEpisode) {
      return publicVideoFile(videos[0]);
    }
  }
  return null;
}

export function extractQbittorrentTrackerUrls(trackers = []) {
  const urls = [];
  const add = (value) => {
    const url = text(value);
    if (!/^(?:udp|http|https|ws|wss):\/\//i.test(url)) {
      return;
    }
    if (!urls.some((entry) => entry.toLowerCase() === url.toLowerCase())) {
      urls.push(url);
    }
  };
  (Array.isArray(trackers) ? trackers : []).forEach((tracker) => {
    add(typeof tracker === "string" ? tracker : tracker?.url);
  });
  return urls;
}

export function buildQbittorrentPlaybackCandidate(
  match = {},
  { fileIdx, trackers = [], displayName = "" } = {}
) {
  const hash = normalizeInfoHash(match?.hash || match?.torrent?.hash);
  if (!hash) {
    return null;
  }
  const name = text(displayName) || text(match?.displayName) || text(match?.torrent?.name) || hash;
  const mergedTrackers = uniqueTextList([
    ...(Array.isArray(match?.trackers) ? match.trackers : []),
    ...(Array.isArray(trackers) ? trackers : [])
  ]);
  // `undefined` means "use the match's linked index"; an explicit null asks
  // EngineFS to guess the file from season/episode instead.
  const rawFileIdx = fileIdx === undefined ? match?.fileIdx : fileIdx;
  const explicitFileIdx =
    rawFileIdx === null || rawFileIdx === "" ? Number.NaN : Number(rawFileIdx);
  const normalizedFileIdx =
    Number.isFinite(explicitFileIdx) && explicitFileIdx >= 0 ? explicitFileIdx : null;
  const storedMagnet = text(match?.magnet);
  const magnet = storedMagnet.toLowerCase().startsWith("magnet:")
    ? storedMagnet
    : buildMagnetUriFromInfoHash(hash, {
        displayName: name,
        trackers: mergedTrackers,
        includeDefaultTrackers: true
      });
  const id = `qbittorrent:${hash}:${normalizedFileIdx == null ? "auto" : normalizedFileIdx}`;
  return {
    id,
    isSynthetic: true,
    name,
    title: name,
    label: name,
    description: "qBittorrent",
    url: magnet,
    externalUrl: null,
    infoHash: hash,
    fileIdx: normalizedFileIdx,
    sources: mergedTrackers.map((tracker) => `tracker:${tracker}`),
    behaviorHints: { filename: name },
    addonId: "toruvio.qbittorrent",
    addonName: "qBittorrent",
    addonLogo: null,
    sourceProviderId: "qbittorrent",
    streamOrigin: {
      addonId: "toruvio.qbittorrent",
      addonName: "qBittorrent",
      sourceProviderId: "qbittorrent",
      sourceIds: [hash],
      selectedStreamId: id
    },
    quality: null,
    qualityValue: -1,
    clientResolve: null,
    debridCacheStatus: null,
    subtitles: [],
    season: match?.season == null ? null : Number(match.season),
    episode: match?.episode == null ? null : Number(match.episode)
  };
}
