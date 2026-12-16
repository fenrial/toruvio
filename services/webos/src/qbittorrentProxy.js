var http = require("http");
var https = require("https");
var URL = require("url").URL;

var QBITTORRENT_PROXY_PATH = "/qbittorrent";
var MAX_REQUEST_BYTES = 512 * 1024;
var MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
var REQUEST_TIMEOUT_MS = 15000;
var ALLOWED_METHODS = { GET: true, POST: true };

function sendJson(res, statusCode, payload, extraHeaders) {
  if (res.headersSent) {
    res.end();
    return;
  }
  var body = JSON.stringify(payload);
  res.writeHead(
    statusCode,
    Object.assign(
      {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Cache-Control": "no-store",
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body)
      },
      extraHeaders || {}
    )
  );
  res.end(body);
}

function normalizeHostname(hostname) {
  var host = String(hostname || "")
    .trim()
    .toLowerCase();
  if (host.charAt(0) === "[" && host.charAt(host.length - 1) === "]") {
    host = host.slice(1, -1);
  }
  return host;
}

function isLinkLocalHostname(hostname) {
  var host = normalizeHostname(hostname);
  if (!host) {
    return true;
  }
  if (host === "metadata.google.internal" || host === "metadata") {
    return true;
  }
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return true;
  }
  if (/^::ffff:169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return true;
  }
  if (/^0*:0*:0*:0*:0*:ffff:169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return true;
  }
  if (/^fe[89ab][0-9a-f]:/.test(host)) {
    return true;
  }
  return false;
}

function normalizeApiPath(rawPath) {
  var value = String(rawPath || "").trim();
  if (!value) {
    return "";
  }
  if (value.indexOf("/api/v2/") !== 0) {
    if (value.indexOf("/") === 0) {
      return "";
    }
    if (value.indexOf("api/v2/") === 0) {
      value = "/" + value;
    } else {
      value = "/api/v2/" + value;
    }
  }
  if (value.indexOf("..") >= 0 || /[?#\\\s]/.test(value)) {
    return "";
  }
  if (!/^\/api\/v2\/[A-Za-z0-9._~\-\/]+$/.test(value)) {
    return "";
  }
  return value;
}

function normalizeQuery(rawQuery) {
  if (rawQuery == null) {
    return "";
  }
  if (typeof rawQuery === "string") {
    var query = rawQuery.replace(/^\?/, "");
    return /^[A-Za-z0-9._~%\-=&+*\/]*$/.test(query) ? query : "";
  }
  if (typeof rawQuery !== "object") {
    return "";
  }
  var parts = [];
  Object.keys(rawQuery).forEach(function (name) {
    var value = rawQuery[name];
    if (value == null) {
      return;
    }
    parts.push(encodeURIComponent(name) + "=" + encodeURIComponent(String(value)));
  });
  return parts.join("&");
}

function validateQbittorrentTarget(payload) {
  var baseUrl = String((payload && payload.baseUrl) || "").trim();
  if (!baseUrl) {
    return { ok: false, statusCode: 400, message: "Missing qBittorrent base URL" };
  }
  var parsed;
  try {
    parsed = new URL(baseUrl);
  } catch (_) {
    return { ok: false, statusCode: 400, message: "Invalid qBittorrent base URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, statusCode: 400, message: "Only HTTP(S) qBittorrent URLs are allowed" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, statusCode: 400, message: "Credentials in the URL are not allowed" };
  }
  if (isLinkLocalHostname(parsed.hostname)) {
    return { ok: false, statusCode: 403, message: "Link-local qBittorrent targets are not allowed" };
  }

  var method = String((payload && payload.method) || "GET").toUpperCase();
  if (!ALLOWED_METHODS[method]) {
    return { ok: false, statusCode: 405, message: "Method not allowed" };
  }

  var apiPath = normalizeApiPath(payload && (payload.path || payload.apiPath));
  if (!apiPath) {
    return { ok: false, statusCode: 400, message: "Only /api/v2/* paths are allowed" };
  }
  var query = normalizeQuery(payload && payload.query);
  var basePath = String(parsed.pathname || "").replace(/\/+$/, "");
  var requestPath = basePath + apiPath + (query ? "?" + query : "");

  return {
    ok: true,
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    port: parsed.port || undefined,
    path: requestPath,
    method: method,
    allowSelfSigned: payload && payload.allowSelfSigned === true
  };
}

function parseRequestBody(req, callback) {
  var chunks = [];
  var bodyBytes = 0;
  var settled = false;

  function done(err, data) {
    if (settled) {
      return;
    }
    settled = true;
    callback(err, data);
  }

  req.on("data", function (chunk) {
    if (settled) {
      return;
    }
    bodyBytes += chunk.length;
    if (bodyBytes > MAX_REQUEST_BYTES) {
      done(new Error("Proxy request body too large"));
      if (typeof req.destroy === "function") {
        req.destroy();
      }
      return;
    }
    chunks.push(chunk);
  });

  req.on("end", function () {
    if (settled) {
      return;
    }
    try {
      var raw = Buffer.concat(chunks).toString("utf8");
      done(null, raw ? JSON.parse(raw) : {});
    } catch (error) {
      done(error);
    }
  });

  req.on("error", function (error) {
    done(error);
  });
}

function extractSid(setCookieHeader) {
  var values = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  for (var index = 0; index < values.length; index += 1) {
    var match = /(?:^|,\s*|\s)SID=([^;,\s]+)/i.exec(String(values[index] || ""));
    if (match && match[1]) {
      return match[1];
    }
  }
  return "";
}

function proxyQbittorrentRequest(payload, callback) {
  var validated = validateQbittorrentTarget(payload);
  if (!validated.ok) {
    callback(null, {
      ok: false,
      statusCode: validated.statusCode || 400,
      error: validated.message || "Invalid qBittorrent request"
    });
    return;
  }

  var upstreamHeaders = {
    Accept: "application/json, text/plain, */*",
    "User-Agent": "Toruvio"
  };
  var apiKey = String((payload && payload.apiKey) || "").trim();
  if (apiKey) {
    if (!/^[A-Za-z0-9._~+\/-]{1,256}$/.test(apiKey)) {
      callback(null, { ok: false, statusCode: 400, error: "Invalid qBittorrent API key" });
      return;
    }
    upstreamHeaders.Authorization = "Bearer " + apiKey;
  } else {
    var sid = String((payload && payload.sid) || "").trim();
    if (sid) {
      if (!/^[^\r\n;]+$/.test(sid)) {
        callback(null, { ok: false, statusCode: 400, error: "Invalid qBittorrent session id" });
        return;
      }
      upstreamHeaders.Cookie = "SID=" + sid;
    }
  }

  var body = payload && typeof payload.body === "string" ? payload.body : null;
  if (body) {
    var rawContentType = String((payload && payload.contentType) || "").trim();
    var contentType = "application/x-www-form-urlencoded";
    if (/^application\/x-www-form-urlencoded(?:\s*;.*)?$/i.test(rawContentType)) {
      contentType = "application/x-www-form-urlencoded";
    } else if (/^multipart\/form-data;\s*boundary=[A-Za-z0-9'()+_,\-./:=?]{1,70}$/i.test(rawContentType)) {
      // Boundary tokens are case-sensitive; keep the caller's original value.
      contentType = rawContentType;
    } else if (/^application\/json(?:\s*;.*)?$/i.test(rawContentType)) {
      contentType = "application/json";
    }
    upstreamHeaders["Content-Type"] = contentType;
    upstreamHeaders["Content-Length"] = Buffer.byteLength(body);
  }

  var settled = false;
  function finish(err, result) {
    if (settled) {
      return;
    }
    settled = true;
    callback(err, result);
  }
  function abortRequest(req) {
    if (!req) {
      return;
    }
    if (typeof req.abort === "function") {
      req.abort();
    } else if (typeof req.destroy === "function") {
      req.destroy();
    }
  }

  var transport = validated.protocol === "http:" ? http : https;
  var requestOptions = {
    protocol: validated.protocol,
    hostname: validated.hostname,
    port: validated.port,
    path: validated.path,
    method: validated.method,
    headers: upstreamHeaders
  };
  if (validated.protocol === "https:") {
    requestOptions.rejectUnauthorized = !validated.allowSelfSigned;
  }

  var request = transport.request(requestOptions, function (response) {
    var statusCode = Number(response.statusCode || 0);
    if (statusCode >= 300 && statusCode < 400) {
      if (typeof response.resume === "function") {
        response.resume();
      }
      finish(null, { ok: false, statusCode: 502, error: "Redirects are not allowed" });
      return;
    }

    var responseChunks = [];
    var responseBytes = 0;
    response.on("data", function (chunk) {
      if (settled) {
        return;
      }
      responseBytes += chunk.length;
      if (responseBytes > MAX_RESPONSE_BYTES) {
        if (typeof response.destroy === "function") {
          response.destroy();
        } else {
          response.resume();
        }
        abortRequest(request);
        finish(null, { ok: false, statusCode: 502, error: "qBittorrent response too large" });
        return;
      }
      responseChunks.push(chunk);
    });
    response.on("error", function (error) {
      finish(error);
    });
    response.on("end", function () {
      if (settled) {
        return;
      }
      finish(null, {
        ok: true,
        status: statusCode,
        contentType: (response.headers && response.headers["content-type"]) || "text/plain",
        body: Buffer.concat(responseChunks).toString("utf8"),
        sid: extractSid(response.headers && response.headers["set-cookie"])
      });
    });
  });

  request.setTimeout(REQUEST_TIMEOUT_MS, function () {
    abortRequest(request);
    finish(new Error("qBittorrent request timed out"));
  });
  request.on("error", function (error) {
    finish(error);
  });
  if (body) {
    request.write(body);
  }
  request.end();
}

function createQbittorrentProxyHandler() {
  return function qbittorrentProxyHandler(req, res) {
    var parsedRequest = null;
    try {
      parsedRequest = new URL(req.url || "", "http://127.0.0.1");
    } catch (_) {
      return false;
    }
    if (parsedRequest.pathname !== QBITTORRENT_PROXY_PATH) {
      return false;
    }

    if (req.method === "OPTIONS") {
      sendJson(res, 204, {});
      return true;
    }

    if (req.method !== "POST") {
      sendJson(
        res,
        405,
        { ok: false, error: "Method not allowed" },
        { Allow: "POST, OPTIONS" }
      );
      return true;
    }

    parseRequestBody(req, function (parseError, payload) {
      if (parseError) {
        sendJson(res, 400, { ok: false, error: parseError.message || "Invalid proxy request" });
        return;
      }

      proxyQbittorrentRequest(payload || {}, function (proxyError, proxied) {
        if (proxyError) {
          sendJson(res, 502, {
            ok: false,
            error: proxyError.message || "qBittorrent proxy request failed"
          });
          return;
        }
        if (!proxied || proxied.ok === false) {
          sendJson(res, (proxied && proxied.statusCode) || 502, {
            ok: false,
            error: (proxied && proxied.error) || "qBittorrent proxy request failed"
          });
          return;
        }
        sendJson(res, 200, proxied);
      });
    });

    return true;
  };
}

module.exports = {
  QBITTORRENT_PROXY_PATH: QBITTORRENT_PROXY_PATH,
  createQbittorrentProxyHandler: createQbittorrentProxyHandler,
  validateQbittorrentTarget: validateQbittorrentTarget,
  isLinkLocalHostname: isLinkLocalHostname,
  extractSid: extractSid
};
