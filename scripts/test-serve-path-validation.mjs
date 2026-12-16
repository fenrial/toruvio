import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function allocateFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function rawGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: "127.0.0.1", port, path: rawPath }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () =>
        resolve({ statusCode: res.statusCode, body: Buffer.concat(chunks).toString("utf8") })
      );
    });
    req.setTimeout(3000, () => req.destroy(new Error("HTTP request timed out")));
    req.on("error", reject);
  });
}

function rawPost(port, rawPath, payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload || {});
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: rawPath,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body)
        }
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({ statusCode: res.statusCode, body: Buffer.concat(chunks).toString("utf8") })
        );
      }
    );
    req.setTimeout(3000, () => req.destroy(new Error("HTTP request timed out")));
    req.on("error", reject);
    req.end(body);
  });
}

test("scripts/serve.mjs rejects malformed percent-encoding and dotfiles with HTTP 400", async () => {
  const port = await allocateFreePort();
  const child = spawn(process.execPath, [path.join(rootDir, "scripts", "serve.mjs")], {
    cwd: rootDir,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      NUVIO_DISABLE_MEDIA_RUNTIME: "1"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  try {
    await new Promise((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        reject(new Error(`serve.mjs startup timed out. stdout=${stdout} stderr=${stderr}`));
      }, 8000);
      child.stdout.on("data", (chunk) => {
        stdout += String(chunk);
        if (stdout.includes("Serving Nuvio TV")) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`serve.mjs exited early (${code}): ${stderr}`));
      });
    });

    const malformed = await rawGet(port, "/%E0%A4%A");
    assert.equal(malformed.statusCode, 400, "Malformed percent-encoding must return 400");

    const dotfile = await rawGet(port, "/.gitignore");
    assert.equal(dotfile.statusCode, 400, "Dotfile paths must return 400");

    const blockedTarget = await rawPost(port, "/qbittorrent", {
      baseUrl: "http://169.254.169.254:8080",
      method: "GET",
      path: "/api/v2/app/version"
    });
    assert.equal(blockedTarget.statusCode, 403);
    assert.equal(JSON.parse(blockedTarget.body).ok, false);

    const mockQbittorrent = http.createServer((req, res) => {
      if (req.url === "/api/v2/auth/login" && req.method === "POST") {
        res.writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "Set-Cookie": "SID=test-session; HttpOnly; Path=/"
        });
        res.end("Ok.");
        return;
      }
      if (req.url === "/api/v2/app/version") {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("v5.0.0");
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise((resolve) => mockQbittorrent.listen(0, "127.0.0.1", resolve));
    try {
      const mockPort = mockQbittorrent.address().port;
      const login = await rawPost(port, "/qbittorrent", {
        baseUrl: `http://127.0.0.1:${mockPort}`,
        method: "POST",
        path: "/api/v2/auth/login",
        body: "username=admin&password=secret",
        contentType: "application/x-www-form-urlencoded"
      });
      assert.equal(login.statusCode, 200);
      const loginEnvelope = JSON.parse(login.body);
      assert.equal(loginEnvelope.ok, true);
      assert.equal(loginEnvelope.status, 200);
      assert.equal(loginEnvelope.body, "Ok.");
      assert.equal(loginEnvelope.sid, "test-session");

      const version = await rawPost(port, "/qbittorrent", {
        baseUrl: `http://127.0.0.1:${mockPort}`,
        method: "GET",
        path: "/api/v2/app/version",
        sid: loginEnvelope.sid
      });
      assert.equal(version.statusCode, 200);
      assert.equal(JSON.parse(version.body).body, "v5.0.0");
    } finally {
      await new Promise((resolve) => mockQbittorrent.close(resolve));
    }
  } finally {
    child.kill();
    await new Promise((resolve) => {
      if (child.exitCode !== null || child.killed) {
        child.once("exit", resolve);
        setTimeout(resolve, 1000);
      } else {
        resolve();
      }
    });
  }
});
