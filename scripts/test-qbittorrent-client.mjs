import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem(key) {
    return storage.has(String(key)) ? storage.get(String(key)) : null;
  },
  setItem(key, value) {
    storage.set(String(key), String(value));
  },
  removeItem(key) {
    storage.delete(String(key));
  },
  key(index) {
    return Array.from(storage.keys())[index] ?? null;
  },
  get length() {
    return storage.size;
  }
};

// The client talks to the companion proxy through webOS Luna + fetch. Those
// two native entry points are stubbed here with a recording fake.
globalThis.webOS = {
  service: {
    request(_url, options) {
      setTimeout(() => {
        options.onSuccess({ returnValue: true, url: "http://127.0.0.1:2710" });
      }, 0);
      return { cancel() {} };
    }
  }
};
globalThis.PalmSystem = { deviceInfo: "webos 6.0" };

const proxyRequests = [];
let proxyResponder = () => ({ status: 200, body: "", sid: "", contentType: "text/plain" });
globalThis.fetch = async (_url, init) => {
  const payload = JSON.parse(String(init?.body || "{}"));
  proxyRequests.push(payload);
  const result = proxyResponder(payload) || {};
  return {
    ok: true,
    status: 200,
    async json() {
      return {
        ok: true,
        status: Number(result.status || 0),
        body: typeof result.body === "string" ? result.body : JSON.stringify(result.body ?? ""),
        sid: String(result.sid || ""),
        contentType: result.contentType || "text/plain"
      };
    }
  };
};

const {
  addMagnetToQbittorrent,
  clearQbittorrentSession,
  deleteQbittorrentTorrent,
  getQbittorrentSessionSid,
  getQbittorrentTorrentFiles,
  getQbittorrentTorrentTrackers,
  getQbittorrentTorrents,
  loginToQbittorrent,
  pauseQbittorrentTorrent,
  renameQbittorrentTorrentFile,
  resumeQbittorrentTorrent,
  testQbittorrentConnection
} = await import("../js/core/qbittorrent/qbittorrentClient.js");

const SETTINGS = {
  enabled: true,
  baseUrl: "http://192.168.1.10:8080",
  username: "admin",
  password: "secret",
  category: "toruvio",
  savePath: "/downloads",
  addPaused: true,
  sequential: true,
  allowSelfSigned: false,
  showAllTransfers: false
};

const MAGNET = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Test";
const API_KEY = `qbt_${"a".repeat(28)}`;

let defaultResponder;

test.beforeEach(() => {
  proxyRequests.length = 0;
  clearQbittorrentSession();
  defaultResponder = (payload) => {
    if (payload.path === "/api/v2/auth/login") {
      return { status: 200, body: "Ok.", sid: "sid-1" };
    }
    if (payload.path === "/api/v2/app/version") {
      return { status: 200, body: "v5.0.2" };
    }
    if (payload.path === "/api/v2/app/webapiVersion") {
      return { status: 200, body: "2.11.2" };
    }
    if (payload.path === "/api/v2/torrents/info") {
      return { status: 200, body: JSON.stringify([{ hash: "abc", name: "Test" }]) };
    }
    if (payload.path === "/api/v2/torrents/files") {
      return {
        status: 200,
        body: JSON.stringify([{ index: 0, name: "Movie.mkv", size: 100, progress: 1 }])
      };
    }
    if (payload.path === "/api/v2/torrents/trackers") {
      return {
        status: 200,
        body: JSON.stringify([{ url: "udp://tracker.example:80/announce" }])
      };
    }
    if (payload.path === "/api/v2/torrents/add") {
      return { status: 200, body: "Ok." };
    }
    if (
      payload.path === "/api/v2/torrents/pause" ||
      payload.path === "/api/v2/torrents/resume" ||
      payload.path === "/api/v2/torrents/delete" ||
      payload.path === "/api/v2/torrents/renameFile" ||
      payload.path === "/api/v2/torrents/stop" ||
      payload.path === "/api/v2/torrents/start"
    ) {
      return { status: 200, body: "" };
    }
    return { status: 404, body: "" };
  };
  proxyResponder = (payload) => defaultResponder(payload);
});

test("testQbittorrentConnection logs in with form credentials and reads version", async () => {
  const result = await testQbittorrentConnection(SETTINGS);
  assert.equal(result.version, "v5.0.2");
  assert.equal(result.webapiVersion, "2.11.2");
  assert.equal(getQbittorrentSessionSid(), "sid-1");

  const login = proxyRequests[0];
  assert.equal(login.method, "POST");
  assert.equal(login.path, "/api/v2/auth/login");
  assert.equal(login.contentType, "application/x-www-form-urlencoded");
  assert.equal(login.body, "username=admin&password=secret");
  assert.equal(login.allowSelfSigned, false);
  assert.equal(login.sid, undefined);

  // The SID returned by login is reused on the follow-up requests.
  const versionRequest = proxyRequests.find((entry) => entry.path === "/api/v2/app/version");
  assert.equal(versionRequest.sid, "sid-1");
  assert.equal(versionRequest.method, "GET");
});

test("login maps rejected credentials to auth_failed", async () => {
  proxyResponder = (payload) => {
    if (payload.path === "/api/v2/auth/login") {
      return { status: 200, body: "Fails." };
    }
    return defaultResponder(payload);
  };
  await assert.rejects(
    () => loginToQbittorrent(SETTINGS),
    (error) => {
      assert.equal(error.code, "auth_failed");
      return true;
    }
  );
});

test("API key authentication sends a Bearer key without login or SID", async () => {
  const settings = { ...SETTINGS, username: "", password: "", apiKey: ` ${API_KEY} ` };
  const result = await testQbittorrentConnection(settings);
  assert.equal(result.version, "v5.0.2");
  assert.equal(result.webapiVersion, "2.11.2");
  assert.equal(result.sid, "");
  assert.equal(
    proxyRequests.some((entry) => entry.path === "/api/v2/auth/login"),
    false,
    "API key auth must not call the login endpoint"
  );
  for (const request of proxyRequests) {
    assert.equal(request.apiKey, API_KEY);
    assert.equal(request.sid, undefined);
  }
  assert.equal(getQbittorrentSessionSid(), "");

  await getQbittorrentTorrents(settings);
  const info = proxyRequests.find((entry) => entry.path === "/api/v2/torrents/info");
  assert.equal(info.apiKey, API_KEY);
  assert.equal(info.sid, undefined);
});

test("API key rejection maps to auth_failed without falling back to password login", async () => {
  proxyResponder = (payload) => {
    if (payload.path === "/api/v2/app/version") {
      return { status: 401, body: "Unauthorized" };
    }
    return defaultResponder(payload);
  };
  await assert.rejects(
    () => testQbittorrentConnection({ ...SETTINGS, apiKey: API_KEY }),
    (error) => {
      assert.equal(error.code, "auth_failed");
      assert.equal(error.status, 401);
      return true;
    }
  );
  assert.equal(
    proxyRequests.some((entry) => entry.path === "/api/v2/auth/login"),
    false
  );
});

test("requests without qBittorrent configured fail with not_configured", async () => {
  await assert.rejects(
    () => testQbittorrentConnection({ ...SETTINGS, baseUrl: "" }),
    (error) => {
      assert.equal(error.code, "not_configured");
      return true;
    }
  );
  assert.equal(proxyRequests.length, 0);
});

test("torrent file and tracker lookups send the hash and parse arrays", async () => {
  const files = await getQbittorrentTorrentFiles(SETTINGS, "abc123");
  const trackers = await getQbittorrentTorrentTrackers(SETTINGS, "abc123");
  assert.deepEqual(files, [{ index: 0, name: "Movie.mkv", size: 100, progress: 1 }]);
  assert.deepEqual(trackers, [{ url: "udp://tracker.example:80/announce" }]);
  const fileCall = proxyRequests.find((entry) => entry.path === "/api/v2/torrents/files");
  const trackerCall = proxyRequests.find((entry) => entry.path === "/api/v2/torrents/trackers");
  assert.equal(fileCall.method, "GET");
  assert.deepEqual(fileCall.query, { hash: "abc123" });
  assert.equal(trackerCall.method, "GET");
  assert.deepEqual(trackerCall.query, { hash: "abc123" });
  await assert.rejects(
    () => getQbittorrentTorrentFiles(SETTINGS, ""),
    (error) => {
      assert.equal(error.code, "invalid_hash");
      return true;
    }
  );
});

test("addMagnetToQbittorrent sends multipart fields including paused and stopped", async () => {
  await addMagnetToQbittorrent(SETTINGS, MAGNET);
  const add = proxyRequests.find((entry) => entry.path === "/api/v2/torrents/add");
  assert.ok(add);
  assert.match(add.contentType, /^multipart\/form-data; boundary=/);
  assert.ok(add.body.includes('name="urls"\r\n\r\n' + MAGNET));
  assert.ok(add.body.includes('name="category"\r\n\r\ntoruvio'));
  assert.ok(add.body.includes('name="savepath"\r\n\r\n/downloads'));
  assert.ok(add.body.includes('name="sequentialDownload"\r\n\r\ntrue'));
  assert.ok(add.body.includes('name="paused"\r\n\r\ntrue'));
  assert.ok(add.body.includes('name="stopped"\r\n\r\ntrue'));
  assert.equal(add.sid, "sid-1");
});

test("addMagnetToQbittorrent rejects invalid magnets before any network call", async () => {
  await assert.rejects(
    () => addMagnetToQbittorrent(SETTINGS, "https://example.com"),
    (error) => {
      assert.equal(error.code, "invalid_magnet");
      return true;
    }
  );
  assert.equal(proxyRequests.length, 0);
});

test("addMagnetToQbittorrent maps a Fails response to add_failed", async () => {
  proxyResponder = (payload) => {
    if (payload.path === "/api/v2/torrents/add") {
      return { status: 200, body: "Fails." };
    }
    return defaultResponder(payload);
  };
  await assert.rejects(
    () => addMagnetToQbittorrent(SETTINGS, MAGNET),
    (error) => {
      assert.equal(error.code, "add_failed");
      return true;
    }
  );
});

test("a 403 on an authenticated request triggers a fresh login and retry", async () => {
  let torrentsCalls = 0;
  proxyResponder = (payload) => {
    if (payload.path === "/api/v2/torrents/info") {
      torrentsCalls += 1;
      if (torrentsCalls === 1) {
        return { status: 403, body: "Forbidden" };
      }
      return { status: 200, body: JSON.stringify([{ hash: "abc", name: "Retried" }]) };
    }
    if (payload.path === "/api/v2/auth/login") {
      const loginCount = proxyRequests.filter(
        (entry) => entry.path === "/api/v2/auth/login"
      ).length;
      return { status: 200, body: "Ok.", sid: `sid-${loginCount}` };
    }
    return defaultResponder(payload);
  };
  const torrents = await getQbittorrentTorrents(SETTINGS);
  assert.deepEqual(torrents, [{ hash: "abc", name: "Retried" }]);
  const logins = proxyRequests.filter((entry) => entry.path === "/api/v2/auth/login");
  assert.equal(logins.length, 2);
  const infoCalls = proxyRequests.filter((entry) => entry.path === "/api/v2/torrents/info");
  assert.equal(infoCalls.length, 2);
  assert.equal(infoCalls[0].sid, "sid-1");
  assert.equal(infoCalls[1].sid, "sid-2");
});

test("pause and resume fall back to the qBittorrent 5 stop/start endpoints", async () => {
  proxyResponder = (payload) => {
    if (payload.path === "/api/v2/torrents/pause" || payload.path === "/api/v2/torrents/resume") {
      return { status: 404, body: "Not Found" };
    }
    return defaultResponder(payload);
  };
  await pauseQbittorrentTorrent(SETTINGS, "abc123");
  await resumeQbittorrentTorrent(SETTINGS, "abc123");
  const pause = proxyRequests.find((entry) => entry.path === "/api/v2/torrents/pause");
  const stop = proxyRequests.find((entry) => entry.path === "/api/v2/torrents/stop");
  const resume = proxyRequests.find((entry) => entry.path === "/api/v2/torrents/resume");
  const start = proxyRequests.find((entry) => entry.path === "/api/v2/torrents/start");
  assert.ok(pause && stop && resume && start);
  assert.equal(stop.body, "hashes=abc123");
  assert.equal(stop.contentType, "application/x-www-form-urlencoded");
  assert.equal(start.body, "hashes=abc123");
});

test("renameQbittorrentTorrentFile posts oldPath and newPath and validates paths", async () => {
  await renameQbittorrentTorrentFile(
    SETTINGS,
    "abc123",
    "Release/Show.S02E01.mkv",
    "Jujutsu Kaisen/Season 2/S02E01.mkv"
  );
  const call = proxyRequests.find((entry) => entry.path === "/api/v2/torrents/renameFile");
  assert.ok(call);
  assert.equal(call.method, "POST");
  assert.equal(call.contentType, "application/x-www-form-urlencoded");
  assert.ok(call.body.includes("hash=abc123"));
  assert.ok(call.body.includes("oldPath=Release%2FShow.S02E01.mkv"));
  assert.ok(call.body.includes("newPath=Jujutsu%20Kaisen%2FSeason%202%2FS02E01.mkv"));

  await assert.rejects(
    () => renameQbittorrentTorrentFile(SETTINGS, "abc123", "a.mkv", "../escape.mkv"),
    (error) => {
      assert.equal(error.code, "invalid_path");
      return true;
    }
  );
  await assert.rejects(
    () => renameQbittorrentTorrentFile(SETTINGS, "abc123", "a.mkv", "/absolute.mkv"),
    (error) => {
      assert.equal(error.code, "invalid_path");
      return true;
    }
  );
});

test("deleteQbittorrentTorrent posts hashes and deleteFiles", async () => {
  await deleteQbittorrentTorrent(SETTINGS, "abc123", true);
  const call = proxyRequests.find((entry) => entry.path === "/api/v2/torrents/delete");
  assert.ok(call);
  assert.equal(call.method, "POST");
  assert.equal(call.body, "hashes=abc123&deleteFiles=true");
});

test("session is scoped to the base URL and username", async () => {
  await testQbittorrentConnection(SETTINGS);
  const before = proxyRequests.length;
  await getQbittorrentTorrents(SETTINGS);
  assert.equal(
    proxyRequests.slice(before).filter((entry) => entry.path === "/api/v2/auth/login").length,
    0
  );

  const otherSettings = { ...SETTINGS, username: "other" };
  await getQbittorrentTorrents(otherSettings);
  assert.equal(proxyRequests.filter((entry) => entry.path === "/api/v2/auth/login").length, 2);
});
