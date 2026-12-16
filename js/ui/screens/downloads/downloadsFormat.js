const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

export function formatBytes(value, { fallback = "—" } = {}) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) {
    return fallback;
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  let size = bytes;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  const digits = size >= 100 ? 0 : size >= 10 ? 1 : 2;
  return `${size.toFixed(digits)} ${BYTE_UNITS[unitIndex]}`;
}

export function formatSpeedBytesPerSecond(value, { fallback = "—" } = {}) {
  const speed = Number(value);
  if (!Number.isFinite(speed) || speed <= 0) {
    return fallback;
  }
  return `${formatBytes(speed, { fallback })}/s`;
}

export function formatEtaSeconds(value, { fallback = "—" } = {}) {
  const total = Number(value);
  if (!Number.isFinite(total) || total < 0 || total >= 8640000) {
    return fallback;
  }
  const seconds = Math.max(0, Math.round(total));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${String(rest).padStart(2, "0")}s`;
  }
  return `${rest}s`;
}

export function formatProgressPercent(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(numeric * 1000) / 10));
}

const PAUSED_STATES = new Set(["pausedDL", "pausedUP", "stoppedDL", "stoppedUP"]);
const ERROR_STATES = new Set(["error", "missingFiles"]);

const STATE_LABELS = {
  error: { key: "downloads_state_error", fallback: "Error" },
  missingFiles: { key: "downloads_state_missing_files", fallback: "Missing files" },
  uploading: { key: "downloads_state_seeding", fallback: "Seeding" },
  forcedUP: { key: "downloads_state_seeding", fallback: "Seeding" },
  stalledUP: { key: "downloads_state_completed", fallback: "Completed" },
  pausedUP: { key: "downloads_state_completed", fallback: "Completed" },
  stoppedUP: { key: "downloads_state_completed", fallback: "Completed" },
  queuedUP: { key: "downloads_state_queued_up", fallback: "Queued for seeding" },
  checkingUP: { key: "downloads_state_checking", fallback: "Checking" },
  allocating: { key: "downloads_state_allocating", fallback: "Allocating" },
  downloading: { key: "downloads_state_downloading", fallback: "Downloading" },
  forcedDL: { key: "downloads_state_downloading", fallback: "Downloading" },
  metaDL: { key: "downloads_state_metadata", fallback: "Downloading metadata" },
  stalledDL: { key: "downloads_state_stalled", fallback: "Stalled" },
  queuedDL: { key: "downloads_state_queued", fallback: "Queued" },
  checkingDL: { key: "downloads_state_checking", fallback: "Checking" },
  checkingResumeData: { key: "downloads_state_checking", fallback: "Checking" },
  moving: { key: "downloads_state_moving", fallback: "Moving" },
  pausedDL: { key: "downloads_state_paused", fallback: "Paused" },
  stoppedDL: { key: "downloads_state_paused", fallback: "Paused" }
};

export function isTorrentPausedState(state = "") {
  return PAUSED_STATES.has(String(state || ""));
}

export function isTorrentErrorState(state = "") {
  return ERROR_STATES.has(String(state || ""));
}

export function getTorrentStateLabel(state = "") {
  const normalized = String(state || "").trim();
  const entry = STATE_LABELS[normalized];
  if (!entry) {
    return { key: "downloads_state_unknown", fallback: normalized || "Unknown" };
  }
  return entry;
}

export function filterTorrentsBySettings(torrents = [], settings = {}) {
  const list = Array.isArray(torrents) ? torrents : [];
  if (settings?.showAllTransfers) {
    return list.slice();
  }
  const category = String(settings?.category || "")
    .trim()
    .toLowerCase();
  if (!category) {
    return list.slice();
  }
  return list.filter(
    (torrent) =>
      String(torrent?.category || "")
        .trim()
        .toLowerCase() === category
  );
}

export function sortTorrentsForDisplay(torrents = []) {
  const list = Array.isArray(torrents) ? torrents.slice() : [];
  return list.sort((left, right) => {
    const leftAdded = Number(left?.added_on) || 0;
    const rightAdded = Number(right?.added_on) || 0;
    if (leftAdded !== rightAdded) {
      return rightAdded - leftAdded;
    }
    return String(left?.name || "").localeCompare(String(right?.name || ""));
  });
}
