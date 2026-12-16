import { isQbittorrentConfigured } from "../../data/local/qbittorrentSettingsStore.js";
import { requestQbittorrentViaProxy } from "../../platform/webos/webosQbittorrentProxy.js";

let session = { key: "", sid: "" };

function createQbittorrentError(message, code, status = 0) {
  const error = new Error(message || "qBittorrent request failed");
  error.code = code || "request_failed";
  error.status = Number(status || 0);
  return error;
}

function settingsKey(settings = {}) {
  return `${String(settings.baseUrl || "")}|${String(settings.username || "")}`;
}

function getApiKey(settings = {}) {
  return String(settings.apiKey || "").trim();
}

export function clearQbittorrentSession() {
  session = { key: "", sid: "" };
}

export function getQbittorrentSessionSid() {
  return session.sid || "";
}

function assertConfigured(settings) {
  if (!isQbittorrentConfigured(settings)) {
    throw createQbittorrentError("qBittorrent is not configured", "not_configured");
  }
}

function buildUrlEncodedBody(fields = {}) {
  return Object.keys(fields)
    .filter((key) => fields[key] != null && fields[key] !== "")
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(String(fields[key]))}`)
    .join("&");
}

function buildMultipartBody(fields = {}) {
  const boundary = `----Toruvio${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`;
  const parts = [];
  Object.keys(fields).forEach((key) => {
    if (fields[key] == null || fields[key] === "") {
      return;
    }
    parts.push(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="${key}"\r\n\r\n` +
        `${String(fields[key])}\r\n`
    );
  });
  parts.push(`--${boundary}--\r\n`);
  return {
    body: parts.join(""),
    contentType: `multipart/form-data; boundary=${boundary}`
  };
}

async function rawRequest(settings, options = {}) {
  const key = settingsKey(settings);
  const useSid = options.useSid !== false;
  const apiKey = getApiKey(settings);
  const payload = {
    baseUrl: String(settings.baseUrl || ""),
    allowSelfSigned: Boolean(settings.allowSelfSigned),
    method: String(options.method || "GET").toUpperCase(),
    path: String(options.path || ""),
    query: options.query || "",
    body: typeof options.body === "string" ? options.body : null,
    contentType: options.contentType || ""
  };
  if (apiKey) {
    payload.apiKey = apiKey;
  } else if (useSid && session.key === key && session.sid) {
    payload.sid = session.sid;
  }
  const response = await requestQbittorrentViaProxy(payload);
  if (!apiKey && response && response.sid) {
    session = { key, sid: String(response.sid) };
  }
  return {
    status: Number(response?.status || 0),
    body: typeof response?.body === "string" ? response.body : "",
    sid: String(response?.sid || "")
  };
}

export async function loginToQbittorrent(settings = {}) {
  assertConfigured(settings);
  session = { key: "", sid: "" };
  const body = buildUrlEncodedBody({
    username: String(settings.username || ""),
    password: String(settings.password || "")
  });
  const response = await rawRequest(settings, {
    method: "POST",
    path: "/api/v2/auth/login",
    body,
    contentType: "application/x-www-form-urlencoded",
    useSid: false
  });
  const responseText = String(response.body || "").trim();
  if (response.status === 403 || /fails/i.test(responseText)) {
    throw createQbittorrentError("Invalid qBittorrent username or password", "auth_failed", 403);
  }
  if (response.status < 200 || response.status >= 300) {
    throw createQbittorrentError(
      `qBittorrent login failed (${response.status})`,
      "request_failed",
      response.status
    );
  }
  if (!response.sid) {
    throw createQbittorrentError("qBittorrent did not return a session", "auth_failed", 403);
  }
  return response.sid;
}

async function requestWithAuth(settings, options = {}) {
  assertConfigured(settings);
  if (getApiKey(settings)) {
    const response = await rawRequest(settings, options);
    if (response.status === 401 || response.status === 403) {
      throw createQbittorrentError(
        "qBittorrent rejected the API key",
        "auth_failed",
        response.status
      );
    }
    return response;
  }
  const key = settingsKey(settings);
  if (session.key !== key || !session.sid) {
    await loginToQbittorrent(settings);
  }
  let response = await rawRequest(settings, options);
  if (response.status === 403) {
    await loginToQbittorrent(settings);
    response = await rawRequest(settings, options);
    if (response.status === 403) {
      throw createQbittorrentError("qBittorrent rejected the session", "auth_failed", 403);
    }
  }
  return response;
}

function isSuccessStatus(status) {
  return status >= 200 && status < 300;
}

function parseJsonBody(response, fallback) {
  const text = String(response.body || "").trim();
  if (!text) {
    return fallback;
  }
  try {
    return JSON.parse(text);
  } catch (_) {
    throw createQbittorrentError(
      "Unexpected qBittorrent response",
      "invalid_response",
      response.status
    );
  }
}

export async function testQbittorrentConnection(settings = {}) {
  assertConfigured(settings);
  let sid = "";
  if (!getApiKey(settings)) {
    sid = await loginToQbittorrent(settings);
  }
  const versionResponse = await requestWithAuth(settings, { path: "/api/v2/app/version" });
  if (!isSuccessStatus(versionResponse.status)) {
    throw createQbittorrentError(
      `qBittorrent version request failed (${versionResponse.status})`,
      "request_failed",
      versionResponse.status
    );
  }
  const apiResponse = await requestWithAuth(settings, { path: "/api/v2/app/webapiVersion" });
  if (!isSuccessStatus(apiResponse.status)) {
    throw createQbittorrentError(
      `qBittorrent Web API request failed (${apiResponse.status})`,
      "request_failed",
      apiResponse.status
    );
  }
  return {
    sid,
    version: String(versionResponse.body || "").trim(),
    webapiVersion: String(apiResponse.body || "").trim()
  };
}

export async function addMagnetToQbittorrent(settings = {}, magnetUri = "") {
  const magnet = String(magnetUri || "").trim();
  if (!magnet.toLowerCase().startsWith("magnet:")) {
    throw createQbittorrentError("Invalid magnet link", "invalid_magnet");
  }
  const addPaused = Boolean(settings.addPaused);
  const fields = {
    urls: magnet,
    savepath: String(settings.savePath || "").trim(),
    category: String(settings.category || "").trim(),
    sequentialDownload: settings.sequential ? "true" : "false",
    paused: addPaused ? "true" : "false",
    stopped: addPaused ? "true" : "false"
  };
  const multipart = buildMultipartBody(fields);
  const response = await requestWithAuth(settings, {
    method: "POST",
    path: "/api/v2/torrents/add",
    body: multipart.body,
    contentType: multipart.contentType
  });
  const text = String(response.body || "").trim();
  if (!isSuccessStatus(response.status) || /^fails/i.test(text)) {
    throw createQbittorrentError(
      `qBittorrent could not add the torrent (${response.status})`,
      "add_failed",
      response.status
    );
  }
  return true;
}

export async function getQbittorrentTorrents(settings = {}, options = {}) {
  const query = options.filter ? { filter: String(options.filter) } : "";
  const response = await requestWithAuth(settings, {
    method: "GET",
    path: "/api/v2/torrents/info",
    query
  });
  if (!isSuccessStatus(response.status)) {
    throw createQbittorrentError(
      `qBittorrent torrents request failed (${response.status})`,
      "request_failed",
      response.status
    );
  }
  const list = parseJsonBody(response, []);
  return Array.isArray(list) ? list : [];
}

export async function getQbittorrentTorrentFiles(settings = {}, hash = "") {
  const normalizedHash = String(hash || "").trim();
  if (!normalizedHash) {
    throw createQbittorrentError("Missing qBittorrent torrent hash", "invalid_hash");
  }
  const response = await requestWithAuth(settings, {
    method: "GET",
    path: "/api/v2/torrents/files",
    query: { hash: normalizedHash }
  });
  if (!isSuccessStatus(response.status)) {
    throw createQbittorrentError(
      `qBittorrent torrent files request failed (${response.status})`,
      "request_failed",
      response.status
    );
  }
  const files = parseJsonBody(response, []);
  return Array.isArray(files) ? files : [];
}

export async function renameQbittorrentTorrentFile(
  settings = {},
  hash = "",
  oldPath = "",
  newPath = ""
) {
  const normalizedHash = String(hash || "").trim();
  if (!normalizedHash) {
    throw createQbittorrentError("Missing qBittorrent torrent hash", "invalid_hash");
  }
  const fromPath = String(oldPath || "").trim();
  const toPath = String(newPath || "")
    .trim()
    .replace(/\\/g, "/");
  if (
    !fromPath ||
    !toPath ||
    toPath.startsWith("/") ||
    /^[a-zA-Z]:/.test(toPath) ||
    toPath.split("/").some((segment) => segment === ".." || segment === ".")
  ) {
    throw createQbittorrentError("Invalid qBittorrent file path", "invalid_path");
  }
  const response = await requestWithAuth(settings, {
    method: "POST",
    path: "/api/v2/torrents/renameFile",
    body: buildUrlEncodedBody({
      hash: normalizedHash,
      oldPath: fromPath,
      newPath: toPath
    }),
    contentType: "application/x-www-form-urlencoded"
  });
  if (!isSuccessStatus(response.status)) {
    throw createQbittorrentError(
      `qBittorrent rename failed (${response.status})`,
      "rename_failed",
      response.status
    );
  }
  return true;
}

export async function getQbittorrentTorrentTrackers(settings = {}, hash = "") {
  const normalizedHash = String(hash || "").trim();
  if (!normalizedHash) {
    throw createQbittorrentError("Missing qBittorrent torrent hash", "invalid_hash");
  }
  const response = await requestWithAuth(settings, {
    method: "GET",
    path: "/api/v2/torrents/trackers",
    query: { hash: normalizedHash }
  });
  if (!isSuccessStatus(response.status)) {
    throw createQbittorrentError(
      `qBittorrent torrent trackers request failed (${response.status})`,
      "request_failed",
      response.status
    );
  }
  const trackers = parseJsonBody(response, []);
  return Array.isArray(trackers) ? trackers : [];
}

export async function getQbittorrentTransferInfo(settings = {}) {
  const response = await requestWithAuth(settings, {
    method: "GET",
    path: "/api/v2/transfer/info"
  });
  if (!isSuccessStatus(response.status)) {
    throw createQbittorrentError(
      `qBittorrent transfer request failed (${response.status})`,
      "request_failed",
      response.status
    );
  }
  return parseJsonBody(response, {}) || {};
}

export async function getQbittorrentSyncMainData(settings = {}, rid = 0) {
  const response = await requestWithAuth(settings, {
    method: "GET",
    path: "/api/v2/sync/maindata",
    query: rid ? { rid: String(rid) } : ""
  });
  if (!isSuccessStatus(response.status)) {
    throw createQbittorrentError(
      `qBittorrent sync request failed (${response.status})`,
      "request_failed",
      response.status
    );
  }
  return parseJsonBody(response, {}) || {};
}

async function requestTorrentActionWithFallback(settings, hashes, primaryPath, fallbackPath) {
  const body = buildUrlEncodedBody({ hashes: String(hashes || "") });
  let response = await requestWithAuth(settings, {
    method: "POST",
    path: primaryPath,
    body,
    contentType: "application/x-www-form-urlencoded"
  });
  if (!isSuccessStatus(response.status) && fallbackPath) {
    response = await requestWithAuth(settings, {
      method: "POST",
      path: fallbackPath,
      body,
      contentType: "application/x-www-form-urlencoded"
    });
  }
  if (!isSuccessStatus(response.status)) {
    throw createQbittorrentError(
      `qBittorrent action failed (${response.status})`,
      "request_failed",
      response.status
    );
  }
  return true;
}

export async function pauseQbittorrentTorrent(settings = {}, hash = "") {
  return requestTorrentActionWithFallback(
    settings,
    hash,
    "/api/v2/torrents/pause",
    "/api/v2/torrents/stop"
  );
}

export async function resumeQbittorrentTorrent(settings = {}, hash = "") {
  return requestTorrentActionWithFallback(
    settings,
    hash,
    "/api/v2/torrents/resume",
    "/api/v2/torrents/start"
  );
}

export async function deleteQbittorrentTorrent(settings = {}, hash = "", deleteFiles = true) {
  const body = buildUrlEncodedBody({
    hashes: String(hash || ""),
    deleteFiles: deleteFiles ? "true" : "false"
  });
  const response = await requestWithAuth(settings, {
    method: "POST",
    path: "/api/v2/torrents/delete",
    body,
    contentType: "application/x-www-form-urlencoded"
  });
  if (!isSuccessStatus(response.status)) {
    throw createQbittorrentError(
      `qBittorrent delete failed (${response.status})`,
      "request_failed",
      response.status
    );
  }
  return true;
}
