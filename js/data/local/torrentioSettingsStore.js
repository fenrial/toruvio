import { createProfileScopedStore } from "./profileScopedStore.js";

const KEY = "torrentioSettings";

export const TORRENTIO_DEFAULT_BASE_URL = "https://torrentio.strem.fun";

export const TORRENTIO_SETTINGS_DEFAULTS = {
  enabled: true,
  baseUrl: TORRENTIO_DEFAULT_BASE_URL,
  config: "",
  maxResults: 0
};

export function normalizeTorrentioBaseUrl(value = TORRENTIO_DEFAULT_BASE_URL) {
  const raw = String(value || "").trim();
  if (!raw) {
    return TORRENTIO_DEFAULT_BASE_URL;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return TORRENTIO_DEFAULT_BASE_URL;
    }
    return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch (_) {
    return TORRENTIO_DEFAULT_BASE_URL;
  }
}

export function normalizeTorrentioConfig(value = "") {
  return String(value || "")
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .replace(/[?#].*$/, "")
    .slice(0, 512);
}

function normalizeTorrentioMaxResults(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return 0;
  }
  return Math.min(50, Math.trunc(numeric));
}

function normalizeTorrentioSettings(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  return {
    enabled: source.enabled !== false,
    baseUrl: normalizeTorrentioBaseUrl(source.baseUrl),
    config: normalizeTorrentioConfig(source.config),
    maxResults: normalizeTorrentioMaxResults(source.maxResults)
  };
}

const store = createProfileScopedStore({
  key: KEY,
  normalize: normalizeTorrentioSettings
});

function localOptions(options = {}) {
  return { ...(options || {}), silentSync: true };
}

export const TorrentioSettingsStore = {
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

  getSignature(settings = null) {
    const current = settings && typeof settings === "object" ? settings : store.get();
    if (!current.enabled) {
      return "disabled";
    }
    return `${current.baseUrl}|${current.config}|${current.maxResults}`;
  }
};
