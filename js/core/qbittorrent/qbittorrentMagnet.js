import { DEFAULT_TORRENT_TRACKERS } from "../p2p/defaultTorrentTrackers.js";

export function normalizeInfoHash(value = "") {
  const raw = String(value || "")
    .trim()
    .toLowerCase();
  if (!raw) {
    return "";
  }
  if (/^[a-f0-9]{40}$/.test(raw)) {
    return raw;
  }
  if (/^[a-z2-7]{32}$/.test(raw)) {
    return raw;
  }
  return "";
}

export function extractInfoHashFromMagnet(value = "") {
  const text = String(value || "");
  const hex = text.match(/xt=urn:btih:([a-f0-9]{40})/i);
  if (hex) {
    return hex[1].toLowerCase();
  }
  const base32 = text.match(/xt=urn:btih:([a-z2-7]{32})/i);
  if (base32) {
    return base32[1].toLowerCase();
  }
  return "";
}

function isMagnetLink(value = "") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .startsWith("magnet:");
}

export function getStreamInfoHash(stream = {}) {
  const candidates = [
    stream?.infoHash,
    stream?.raw?.infoHash,
    stream?.clientResolve?.infoHash,
    stream?.raw?.clientResolve?.infoHash
  ];
  for (const candidate of candidates) {
    const normalized = normalizeInfoHash(candidate);
    if (normalized) {
      return normalized;
    }
  }
  const magnet = getExistingMagnetUri(stream);
  return magnet ? extractInfoHashFromMagnet(magnet) : "";
}

export function getExistingMagnetUri(stream = {}) {
  const candidates = [
    stream?.torrentMagnetUri,
    stream?.magnetUri,
    stream?.url,
    stream?.externalUrl,
    stream?.clientResolve?.magnetUri,
    stream?.raw?.torrentMagnetUri,
    stream?.raw?.magnetUri,
    stream?.raw?.url,
    stream?.raw?.externalUrl,
    stream?.raw?.clientResolve?.magnetUri
  ];
  for (const value of candidates) {
    if (isMagnetLink(value)) {
      return String(value).trim();
    }
  }
  return "";
}

function normalizeTracker(value = "") {
  let tracker = String(value || "").trim();
  if (!tracker || tracker.toLowerCase().startsWith("dht:")) {
    return "";
  }
  tracker = tracker.replace(/^tracker:/i, "").trim();
  if (
    !tracker.startsWith("udp://") &&
    !tracker.startsWith("http://") &&
    !tracker.startsWith("https://") &&
    !tracker.startsWith("ws://") &&
    !tracker.startsWith("wss://")
  ) {
    return "";
  }
  return tracker;
}

export function getStreamTrackerSources(stream = {}, magnetUri = "") {
  const lists = [
    stream?.sources,
    stream?.announce,
    stream?.trackers,
    stream?.clientResolve?.sources,
    stream?.clientResolve?.announce,
    stream?.raw?.sources,
    stream?.raw?.announce,
    stream?.raw?.trackers,
    stream?.raw?.clientResolve?.sources,
    stream?.raw?.clientResolve?.announce
  ];
  const magnet = String(magnetUri || "").trim();
  if (magnet) {
    const trMatches = magnet.match(/[?&]tr=([^&]+)/g) || [];
    trMatches.forEach((entry) => {
      try {
        lists.push([decodeURIComponent(entry.slice(entry.indexOf("=") + 1))]);
      } catch (_) {
        // Ignore malformed tracker entries.
      }
    });
  }
  const seen = new Set();
  const result = [];
  lists.forEach((list) => {
    (Array.isArray(list) ? list : []).forEach((entry) => {
      const tracker = normalizeTracker(entry);
      const key = tracker.toLowerCase();
      if (tracker && !seen.has(key)) {
        seen.add(key);
        result.push(tracker);
      }
    });
  });
  return result;
}

export function isTorrentioStream(stream = {}) {
  if (!stream || typeof stream !== "object") {
    return false;
  }
  const addonId = String(stream.addonId || stream.addonName || "").toLowerCase();
  if (addonId.includes("torrentio")) {
    return true;
  }
  return Boolean(getStreamInfoHash(stream) && !getStreamUrl(stream));
}

function getStreamUrl(stream = {}) {
  const value = String(stream?.url || stream?.raw?.url || "").trim();
  if (!value || isMagnetLink(value)) {
    return "";
  }
  return value;
}

function streamDisplayName(stream = {}) {
  const filename = String(stream?.behaviorHints?.filename || "").trim();
  if (filename) {
    return filename.slice(0, 120);
  }
  const title = String(stream?.title || stream?.name || "")
    .split(/\r?\n/)[0]
    .replace(/^\[[^\]]*\]\s*/, "")
    .trim();
  return title.slice(0, 120);
}

export function buildMagnetUriFromInfoHash(
  infoHash = "",
  { displayName = "", trackers = [], includeDefaultTrackers = true } = {}
) {
  const normalizedInfoHash = normalizeInfoHash(infoHash);
  if (!normalizedInfoHash) {
    return "";
  }
  const allTrackers = [];
  const addTracker = (value) => {
    const normalized = normalizeTracker(value);
    if (
      normalized &&
      !allTrackers.some((item) => item.toLowerCase() === normalized.toLowerCase())
    ) {
      allTrackers.push(normalized);
    }
  };
  (Array.isArray(trackers) ? trackers : []).forEach(addTracker);
  if (includeDefaultTrackers) {
    DEFAULT_TORRENT_TRACKERS.forEach(addTracker);
  }
  const queryParts = [`xt=urn:btih:${encodeURIComponent(normalizedInfoHash)}`];
  const safeDisplayName = String(displayName || "")
    .trim()
    .slice(0, 120);
  if (safeDisplayName) {
    queryParts.push(`dn=${encodeURIComponent(safeDisplayName)}`);
  }
  allTrackers.forEach((tracker) => {
    queryParts.push(`tr=${encodeURIComponent(tracker)}`);
  });
  return `magnet:?${queryParts.join("&")}`;
}

export function buildMagnetUriFromStream(stream = {}, { includeDefaultTrackers = true } = {}) {
  const existing = getExistingMagnetUri(stream);
  if (existing) {
    return existing;
  }
  const infoHash = getStreamInfoHash(stream);
  if (!infoHash) {
    return "";
  }
  return buildMagnetUriFromInfoHash(infoHash, {
    displayName: streamDisplayName(stream),
    trackers: getStreamTrackerSources(stream),
    includeDefaultTrackers
  });
}
