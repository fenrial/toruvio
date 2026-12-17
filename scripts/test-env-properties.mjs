import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildRuntimeEnvScript,
  normalizeEnvProperties,
  readEnvProperties
} from "./envProperties.mjs";

test("official Nuvio backend defaults are embedded without local.properties", () => {
  const env = normalizeEnvProperties({});
  assert.equal(env.NUVIO_SUPABASE_URL, "https://api.nuvio.tv");
  assert.equal(env.NUVIO_SUPABASE_FALLBACK_URL, "https://api-two.nuvioapp.space");
  assert.ok(env.NUVIO_SUPABASE_ANON_KEY.length > 40);
  assert.equal(env.TV_LOGIN_WEB_BASE_URL, "https://nuvio.tv/tv-login");
  assert.equal(env.DEVICE_LOGIN_WEB_BASE_URL, "https://nuvio.tv/link");
});

test("blank Supabase properties fall back to the official public backend", () => {
  const env = normalizeEnvProperties({
    NUVIO_SUPABASE_URL: "   ",
    NUVIO_SUPABASE_ANON_KEY: "",
    NUVIO_SUPABASE_FALLBACK_URL: ""
  });
  assert.equal(env.NUVIO_SUPABASE_URL, "https://api.nuvio.tv");
  assert.ok(env.NUVIO_SUPABASE_ANON_KEY.length > 40);
  assert.equal(env.NUVIO_SUPABASE_FALLBACK_URL, "https://api-two.nuvioapp.space");
});

test("explicit Supabase overrides win over the official defaults", () => {
  const env = normalizeEnvProperties({
    NUVIO_SUPABASE_URL: "https://self-hosted.example",
    NUVIO_SUPABASE_ANON_KEY: "self-hosted-anon-key",
    NUVIO_SUPABASE_FALLBACK_URL: "https://backup.example"
  });
  assert.equal(env.NUVIO_SUPABASE_URL, "https://self-hosted.example");
  assert.equal(env.NUVIO_SUPABASE_ANON_KEY, "self-hosted-anon-key");
  assert.equal(env.NUVIO_SUPABASE_FALLBACK_URL, "https://backup.example");
});

test("runtime env script carries the official backend defaults", () => {
  const script = buildRuntimeEnvScript({});
  assert.match(script, /"NUVIO_SUPABASE_URL": "https:\/\/api\.nuvio\.tv"/);
  assert.match(script, /"NUVIO_SUPABASE_FALLBACK_URL": "https:\/\/api-two\.nuvioapp\.space"/);
  assert.doesNotMatch(script, /"NUVIO_SUPABASE_ANON_KEY": ""/);
});

test("missing properties file still resolves official defaults", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "toruvio-env-"));
  try {
    const result = await readEnvProperties({ rootDir });
    assert.equal(result.sourcePath, "");
    assert.equal(result.env.NUVIO_SUPABASE_URL, "https://api.nuvio.tv");
    assert.ok(result.env.NUVIO_SUPABASE_ANON_KEY.length > 40);
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});
