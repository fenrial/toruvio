import { createProfileScopedStore } from "./profileScopedStore.js";
import { normalizeInfoHash } from "../../core/qbittorrent/qbittorrentMagnet.js";

const KEY = "qbittorrentDownloads";
const MAX_LINKS = 500;

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeItemType(value) {
  const normalized = text(value).toLowerCase();
  if (normalized === "tv" || normalized === "series") {
    return "series";
  }
  return normalized || "movie";
}

function positiveInteger(value, fallback = null) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.trunc(number) : fallback;
}

function normalizeEpisodes(value) {
  const seen = new Set();
  const result = [];
  (Array.isArray(value) ? value : []).forEach((entry) => {
    const season = positiveInteger(entry?.season, null);
    const episode = positiveInteger(entry?.episode, null);
    if (season == null || episode == null || episode <= 0) {
      return;
    }
    const key = `${season}:${episode}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    if (result.length < 1000) {
      result.push({ season, episode });
    }
  });
  return result;
}

function normalizeLink(value = {}) {
  const hash = normalizeInfoHash(value?.hash);
  if (!hash) {
    return null;
  }
  const fileIdx = positiveInteger(value?.fileIdx, null);
  return {
    hash,
    itemId: text(value?.itemId),
    itemType: normalizeItemType(value?.itemType),
    title: text(value?.title).slice(0, 240),
    year: text(value?.year).slice(0, 16),
    season: positiveInteger(value?.season, null),
    episode: positiveInteger(value?.episode, null),
    episodeTitle: text(value?.episodeTitle).slice(0, 240),
    videoId: text(value?.videoId).slice(0, 240),
    fileIdx,
    displayName: text(value?.displayName).slice(0, 240),
    magnet: text(value?.magnet).slice(0, 8192),
    episodes: normalizeEpisodes(value?.episodes),
    organizedAt: Number(value?.organizedAt) > 0 ? Number(value.organizedAt) : 0,
    organizationVersion: positiveInteger(value?.organizationVersion, 0) || 0,
    trackers: Array.from(
      new Set(
        (Array.isArray(value?.trackers) ? value.trackers : [])
          .map((tracker) => text(tracker))
          .filter(Boolean)
          .slice(0, 100)
      )
    ),
    addedAt: Number(value?.addedAt) > 0 ? Number(value.addedAt) : Date.now()
  };
}

function normalizeDownloads(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const rawLinks = source.links && typeof source.links === "object" ? source.links : {};
  const capped = {};
  Object.values(rawLinks)
    .map(normalizeLink)
    .filter(Boolean)
    .sort((left, right) => Number(right.addedAt || 0) - Number(left.addedAt || 0))
    .slice(0, MAX_LINKS)
    .forEach((link) => {
      capped[link.hash] = link;
    });
  return { links: capped };
}

const store = createProfileScopedStore({
  key: KEY,
  normalize: normalizeDownloads,
  // Downloads belong to the profile that sent them. Never copy another
  // profile's linkage just because it is the first write on this profile.
  seedFromPrimary: false
});

function localOptions(options = {}) {
  return { ...(options || {}), silentSync: true };
}

export const QbittorrentDownloadsStore = {
  getForProfile(profileId) {
    return store.getForProfile(profileId);
  },

  get() {
    return store.get();
  },

  getLinksForProfile(profileId) {
    return Object.values(this.getForProfile(profileId)?.links || {});
  },

  getLinks() {
    return Object.values(this.get()?.links || {});
  },

  getLink(hash, options = {}) {
    const normalizedHash = normalizeInfoHash(hash);
    if (!normalizedHash) {
      return null;
    }
    const state = options?.profileId ? this.getForProfile(options.profileId) : this.get();
    return state?.links?.[normalizedHash] || null;
  },

  record(link, options = {}) {
    const normalized = normalizeLink(link);
    if (!normalized) {
      return null;
    }
    const profileId = options?.profileId;
    const state = profileId ? this.getForProfile(profileId) : this.get();
    const existing = state?.links?.[normalized.hash] || null;
    const nextLinks = {
      ...(state?.links || {}),
      [normalized.hash]: {
        ...(existing || {}),
        ...normalized,
        episodes: normalized.episodes.length ? normalized.episodes : existing?.episodes || [],
        organizedAt: normalized.organizedAt || existing?.organizedAt || 0,
        organizationVersion:
          normalized.organizationVersion || existing?.organizationVersion || 0
      }
    };
    const nextState = normalizeDownloads({ links: nextLinks });
    if (profileId) {
      store.replaceForProfile(profileId, nextState, localOptions(options));
    } else {
      store.replaceForProfile(undefined, nextState, localOptions(options));
    }
    return nextState.links[normalized.hash] || null;
  },

  markOrganized(hash, options = {}) {
    const normalizedHash = normalizeInfoHash(hash);
    if (!normalizedHash) {
      return null;
    }
    const profileId = options?.profileId;
    const state = profileId ? this.getForProfile(profileId) : this.get();
    const existing = state?.links?.[normalizedHash];
    if (!existing) {
      return null;
    }
    return this.record(
      {
        ...existing,
        organizedAt: Date.now(),
        organizationVersion:
          positiveInteger(options?.organizationVersion, 0) || existing.organizationVersion || 0
      },
      options
    );
  },

  remove(hash, options = {}) {
    const normalizedHash = normalizeInfoHash(hash);
    if (!normalizedHash) {
      return false;
    }
    const profileId = options?.profileId;
    const state = profileId ? this.getForProfile(profileId) : this.get();
    if (!state?.links?.[normalizedHash]) {
      return false;
    }
    const links = { ...(state.links || {}) };
    delete links[normalizedHash];
    if (profileId) {
      store.replaceForProfile(profileId, { links }, localOptions(options));
    } else {
      store.replaceForProfile(undefined, { links }, localOptions(options));
    }
    return true;
  },

  clear() {
    store.clearProfile(undefined, { silentSync: true });
  }
};
