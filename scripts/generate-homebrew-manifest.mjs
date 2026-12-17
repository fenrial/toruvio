import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appInfo = JSON.parse(fs.readFileSync(path.join(projectRoot, "appinfo.json"), "utf8"));

const siteDir = path.resolve(process.argv[2] || path.join(projectRoot, "site"));

function normalizeBaseUrl(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

function resolveBaseUrl() {
  const explicit = normalizeBaseUrl(process.argv[3] || process.env.PAGES_BASE_URL);
  if (explicit) return explicit;

  const repository = process.env.GITHUB_REPOSITORY;
  if (repository) {
    const [owner, name] = repository.split("/");
    if (owner && name) {
      const host = `${owner}.github.io`;
      if (name.toLowerCase() === host.toLowerCase()) {
        return `https://${host}/`;
      }
      return `https://${host}/${name}/`;
    }
  }

  return "https://fenrial.github.io/toruvio/";
}

const baseUrl = resolveBaseUrl();
const repository = process.env.GITHUB_REPOSITORY || "fenrial/toruvio";
const ipkName = "toruvio-webos-1080p.ipk";
const iconName = "toruvio-icon.png";
const ipkPath = path.join(siteDir, ipkName);
const iconSource = path.join(projectRoot, "assets", "images", "largeIcon.png");
const iconTarget = path.join(siteDir, iconName);

if (!fs.existsSync(ipkPath)) {
  throw new Error(`Missing webOS package: ${ipkPath}`);
}

fs.copyFileSync(iconSource, iconTarget);

const ipk = fs.readFileSync(ipkPath);
const ipkHash = crypto.createHash("sha256").update(ipk).digest("hex");
const iconUrl = `${baseUrl}${iconName}`;
const ipkUrl = `${baseUrl}${ipkName}`;

const packageManifest = {
  id: appInfo.id,
  version: appInfo.version,
  type: appInfo.type || "web",
  title: appInfo.title,
  appDescription: appInfo.appDescription,
  iconUri: iconUrl,
  sourceUrl: `https://github.com/${repository}`,
  rootRequired: false,
  ipkUrl,
  ipkHash: {
    sha256: ipkHash
  },
  ipkSize: ipk.length
};

const repositoryManifest = {
  packages: [
    {
      id: appInfo.id,
      title: appInfo.title,
      iconUri: iconUrl,
      shortDescription: appInfo.appDescription,
      category: "multimedia",
      pool: "main",
      manifest: packageManifest
    }
  ]
};

const manifestPath = path.join(siteDir, "manifest.json");
fs.writeFileSync(manifestPath, `${JSON.stringify(repositoryManifest, null, 2)}\n`);

console.info(`Generated ${manifestPath}`);
console.info(`  ${appInfo.id} ${appInfo.version} (${ipk.length} bytes, sha256 ${ipkHash})`);
console.info(`  repository URL: ${baseUrl}manifest.json`);
