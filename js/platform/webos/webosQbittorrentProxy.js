import { Environment } from "../environment.js";
import {
  isWebOsCompanionServiceAvailable,
  requestWebOsCompanionService
} from "./webosCompanionService.js";

const WEBOS_QBITTORRENT_PROXY_PATH = "/qbittorrent";
const WEBOS_QBITTORRENT_PROXY_STATUS_TIMEOUT_MS = 5000;
const WEBOS_QBITTORRENT_PROXY_REQUEST_TIMEOUT_MS = 20000;

let cachedCompanionBaseUrl = "";
let pendingCompanionBaseUrlPromise = null;

function normalizeLocalBaseUrl(value = "") {
  try {
    const parsed = new URL(String(value || "").trim());
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost")
    ) {
      return "";
    }
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
  } catch (_) {
    return "";
  }
}

export function isWebOsQbittorrentProxyAvailable() {
  return Environment.isWebOS() && isWebOsCompanionServiceAvailable();
}

export function resetWebOsQbittorrentProxyBaseUrlCache() {
  cachedCompanionBaseUrl = "";
  pendingCompanionBaseUrlPromise = null;
}

async function resolveCompanionBaseUrl({ force = false } = {}) {
  if (cachedCompanionBaseUrl && !force) {
    return cachedCompanionBaseUrl;
  }
  if (pendingCompanionBaseUrlPromise && !force) {
    return pendingCompanionBaseUrlPromise;
  }
  const timeoutPromise = new Promise((resolve) => {
    setTimeout(() => resolve(null), WEBOS_QBITTORRENT_PROXY_STATUS_TIMEOUT_MS);
  });
  const requestPromise = requestWebOsCompanionService({ method: "status", parameters: {} })
    .then((result) => normalizeLocalBaseUrl(result?.payload?.url))
    .catch(() => "");
  pendingCompanionBaseUrlPromise = Promise.race([requestPromise, timeoutPromise])
    .then((baseUrl) => {
      if (baseUrl) {
        cachedCompanionBaseUrl = baseUrl;
      }
      pendingCompanionBaseUrlPromise = null;
      return baseUrl || "";
    })
    .catch(() => {
      pendingCompanionBaseUrlPromise = null;
      return "";
    });
  return pendingCompanionBaseUrlPromise;
}

function createTimeoutError() {
  const error = new Error("qBittorrent proxy request timed out");
  error.code = "timeout";
  return error;
}

async function postToProxy(baseUrl, payload, timeoutMs) {
  if (typeof fetch !== "function") {
    throw new Error("fetch is unavailable");
  }
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timeoutId = setTimeout(() => {
    if (controller) {
      controller.abort();
    }
  }, timeoutMs);
  try {
    const response = await fetch(`${baseUrl}${WEBOS_QBITTORRENT_PROXY_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
      signal: controller ? controller.signal : undefined
    });
    let parsed = null;
    try {
      parsed = await response.json();
    } catch (_) {
      parsed = null;
    }
    if (!parsed && (response.status === 404 || response.status === 405)) {
      const error = new Error("qBittorrent proxy is unavailable on this device");
      error.code = "proxy_unavailable";
      error.status = response.status;
      throw error;
    }
    if (!response.ok || !parsed || parsed.ok === false) {
      const error = new Error(
        (parsed && parsed.error) || `qBittorrent proxy failed (${response.status})`
      );
      error.code = "proxy_error";
      error.status = Number((parsed && parsed.status) || response.status || 0);
      throw error;
    }
    return parsed;
  } catch (error) {
    if (controller && controller.signal.aborted) {
      throw createTimeoutError();
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function requestQbittorrentViaProxy(payload, options = {}) {
  const timeoutMs = Number(options.timeoutMs || WEBOS_QBITTORRENT_PROXY_REQUEST_TIMEOUT_MS);
  // Desktop browsers have no companion service; the dev server (scripts/serve.mjs)
  // exposes the same loopback-only /qbittorrent proxy on the app's own origin.
  if (Environment.isBrowser()) {
    return postToProxy("", payload, timeoutMs);
  }
  if (!isWebOsQbittorrentProxyAvailable()) {
    const error = new Error("qBittorrent proxy is unavailable on this device");
    error.code = "proxy_unavailable";
    throw error;
  }
  let baseUrl = await resolveCompanionBaseUrl();
  if (!baseUrl) {
    const error = new Error("webOS companion service is unavailable");
    error.code = "proxy_unavailable";
    throw error;
  }
  try {
    return await postToProxy(baseUrl, payload, timeoutMs);
  } catch (error) {
    if (error?.code === "proxy_error" || error?.code === "timeout") {
      throw error;
    }
    // The companion runtime may have restarted on another loopback port.
    const refreshedBaseUrl = await resolveCompanionBaseUrl({ force: true });
    if (!refreshedBaseUrl || refreshedBaseUrl === baseUrl) {
      const wrapped = new Error(error?.message || "qBittorrent proxy request failed");
      wrapped.code = "proxy_unreachable";
      throw wrapped;
    }
    return postToProxy(refreshedBaseUrl, payload, timeoutMs);
  }
}
