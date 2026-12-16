import { createProfileScopedStore } from "./profileScopedStore.js";

const KEY = "qbittorrentSettings";

export const QBITTORRENT_SETTINGS_DEFAULTS = {
  enabled: true,
  baseUrl: "",
  username: "",
  password: "",
  apiKey: "",
  category: "toruvio",
  savePath: "",
  addPaused: false,
  sequential: false,
  allowSelfSigned: false,
  showAllTransfers: false,
  organizeDownloads: true
};

export function normalizeQbittorrentBaseUrl(value = "") {
  const raw = String(value || "").trim();
  if (!raw) {
    return "";
  }
  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `http://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "";
    }
    if (!parsed.hostname) {
      return "";
    }
    return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch (_) {
    return "";
  }
}

export function isQbittorrentConfigured(settings = {}) {
  const source = settings && typeof settings === "object" ? settings : {};
  return Boolean(source.enabled !== false && normalizeQbittorrentBaseUrl(source.baseUrl));
}

function normalizeQbittorrentSettings(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const defaults = QBITTORRENT_SETTINGS_DEFAULTS;
  return {
    enabled: source.enabled !== false,
    baseUrl: normalizeQbittorrentBaseUrl(source.baseUrl),
    username: String(source.username || "").trim(),
    password: String(source.password || ""),
    apiKey: String(source.apiKey || "")
      .trim()
      .slice(0, 256),
    category: String(source.category ?? defaults.category)
      .trim()
      .slice(0, 128),
    savePath: String(source.savePath ?? "")
      .trim()
      .slice(0, 1024),
    addPaused: Boolean(source.addPaused),
    sequential: Boolean(source.sequential),
    allowSelfSigned: Boolean(source.allowSelfSigned),
    showAllTransfers: Boolean(source.showAllTransfers),
    organizeDownloads: source.organizeDownloads !== false
  };
}

const store = createProfileScopedStore({
  key: KEY,
  normalize: normalizeQbittorrentSettings
});

// qBittorrent credentials stay on this TV and are never queued for cloud sync.
function localOptions(options = {}) {
  return { ...(options || {}), silentSync: true };
}

export const QbittorrentSettingsStore = {
  getForProfile(profileId) {
    return store.getForProfile(profileId);
  },

  get() {
    return store.get();
  },

  replaceForProfile(profileId, nextValue, options = {}) {
    return store.replaceForProfile(profileId, nextValue, localOptions(options));
  },

  setForProfile(profileId, partial, options = {}) {
    return store.setForProfile(profileId, partial, localOptions(options));
  },

  set(partial, options = {}) {
    return store.set(partial, localOptions(options));
  },

  clearProfile(profileId) {
    store.clearProfile(profileId, { silentSync: true });
  }
};
