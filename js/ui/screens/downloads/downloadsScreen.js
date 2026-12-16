import { Router } from "../../navigation/routerState.js";
import { ScreenUtils } from "../../navigation/screen.js";
import { Platform } from "../../../platform/index.js";
import { I18n } from "../../../i18n/index.js";
import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";
import {
  QbittorrentSettingsStore,
  isQbittorrentConfigured
} from "../../../data/local/qbittorrentSettingsStore.js";
import {
  deleteQbittorrentTorrent,
  getQbittorrentTorrents,
  getQbittorrentTransferInfo,
  pauseQbittorrentTorrent,
  resumeQbittorrentTorrent
} from "../../../core/qbittorrent/qbittorrentClient.js";
import { NuvioDialog } from "../../components/nuvioDialog.js";
import { renderLoadingIndicator } from "../../components/loadingIndicator.js";
import { organizeQbittorrentDownloads } from "../../../core/qbittorrent/qbittorrentOrganizer.js";
import {
  activateLegacySidebarAction,
  bindRootSidebarEvents,
  getRootSidebarNodes,
  getRootSidebarSelectedNode,
  getSidebarProfileState,
  isRootSidebarNode,
  isSelectedSidebarAction,
  renderRootSidebar,
  setLegacySidebarExpanded,
  setModernSidebarExpanded
} from "../../components/sidebarNavigation.js";
import { focusWithoutScroll } from "../../navigation/focusWithoutScroll.js";
import { scrollFocusedIntoContainer } from "../../navigation/scrollFocusedIntoContainer.js";
import { allowDpadRepeat, resetDpadRepeat } from "../../navigation/dpadRepeatThrottle.js";
import {
  filterTorrentsBySettings,
  formatBytes,
  formatEtaSeconds,
  formatProgressPercent,
  formatSpeedBytesPerSecond,
  getTorrentStateLabel,
  isTorrentPausedState,
  sortTorrentsForDisplay
} from "./downloadsFormat.js";

const DOWNLOADS_REFRESH_INTERVAL_MS = 3000;
const DOWNLOADS_STATUS_TIMEOUT_MS = 4000;

function t(key, params = {}, fallback = key) {
  return I18n.t(key, params, { fallback });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function errorMessageKey(code) {
  switch (String(code || "")) {
    case "not_configured":
      return [
        "downloads_error_not_configured",
        "Configure qBittorrent in Settings → Integrations."
      ];
    case "auth_failed":
      return [
        "downloads_error_auth",
        "qBittorrent login failed. Check your username and password."
      ];
    case "proxy_unavailable":
      return ["downloads_error_unavailable", "qBittorrent is unavailable on this device."];
    case "timeout":
      return ["downloads_error_timeout", "qBittorrent did not respond in time."];
    case "proxy_unreachable":
    case "proxy_error":
    case "request_failed":
      return [
        "downloads_error_unreachable",
        "Could not reach qBittorrent. Check the connection settings."
      ];
    default:
      return ["downloads_error_generic", "Could not load downloads."];
  }
}

function nodeFocusId(node) {
  return String(node?.dataset?.focusId || node?.dataset?.action || "");
}

export const DownloadsScreen = {
  getRouteStateKey() {
    return "downloads";
  },

  async mount() {
    this.container = document.getElementById("downloads");
    if (!this.container) {
      return;
    }
    ScreenUtils.show(this.container);
    this.destroyed = false;
    this.mountToken = (this.mountToken || 0) + 1;
    const mountToken = this.mountToken;
    this.layoutPrefs = LayoutPreferences.get();
    this.sidebarProfile = null;
    this.sidebarExpanded = false;
    this.pillIconOnly = false;
    this.focusZone = "content";
    this.lastContentFocusId = "";
    this.focusedSidebarAction = "";
    this.torrents = [];
    this.transferInfo = null;
    this.loading = true;
    this.refreshing = false;
    this.configured = isQbittorrentConfigured(QbittorrentSettingsStore.get());
    this.error = "";
    this.errorCode = "";
    this.statusMessage = "";
    this.renderedSignature = "";
    this.dialog = null;
    resetDpadRepeat(this);

    this.render({ force: true });
    this.bindEvents();

    getSidebarProfileState({ cacheOnly: true })
      .then((profile) => {
        if (profile && !this.destroyed && Router.getCurrent() === "downloads") {
          this.sidebarProfile = profile;
          this.render();
        }
      })
      .catch(() => {});

    getSidebarProfileState()
      .then((profile) => {
        if (
          profile &&
          !this.destroyed &&
          mountToken === this.mountToken &&
          Router.getCurrent() === "downloads"
        ) {
          this.sidebarProfile = profile;
          this.render();
        }
      })
      .catch(() => {});

    await this.refresh({ showLoading: true });
    if (mountToken === this.mountToken && !this.destroyed) {
      this.startPolling();
    }
  },

  bindEvents() {
    if (!this.container || this.container.__downloadsEventsBound) {
      return;
    }
    this.container.__downloadsEventsBound = true;
    this.container.addEventListener("focusin", (event) => this.handleFocusIn(event));
    this.container.addEventListener("click", (event) => this.handleClick(event));
  },

  handleFocusIn(event) {
    const target = event.target?.closest?.(".focusable") || event.target;
    if (!target || !this.container?.contains(target)) {
      return;
    }
    this.syncFocusedNode(target);
  },

  handleClick(event) {
    const node = event.target?.closest?.(".focusable");
    if (!node || !this.container?.contains(node) || isRootSidebarNode(node)) {
      return;
    }
    this.setDownloadsFocus(node);
    void this.activateNode(node);
  },

  syncFocusedNode(target) {
    if (!target || !this.container?.contains(target)) {
      return;
    }
    this.container.querySelectorAll(".focusable.focused").forEach((node) => {
      if (node !== target) {
        node.classList.remove("focused");
      }
    });
    target.classList.add("focused");
    const sidebar = isRootSidebarNode(target);
    this.focusZone = sidebar ? "sidebar" : "content";
    if (sidebar) {
      this.focusedSidebarAction = String(target.dataset?.action || "");
    } else {
      this.lastContentFocusId = nodeFocusId(target);
    }
    if (!this.layoutPrefs?.modernSidebar) {
      setLegacySidebarExpanded(this.container, sidebar);
    }
    if (!sidebar) {
      scrollFocusedIntoContainer(this.container.querySelector(".downloads-main"), target, {
        pad: 32
      });
    }
  },

  getFocusedNode() {
    return (
      this.container?.querySelector?.(".focusable.focused") ||
      (this.container?.contains?.(document.activeElement) ? document.activeElement : null)
    );
  },

  setDownloadsFocus(node) {
    if (!node || !this.container?.contains(node)) {
      return false;
    }
    this.syncFocusedNode(node);
    focusWithoutScroll(node);
    return true;
  },

  focusSidebarNode(preferredNode = null) {
    this.focusZone = "sidebar";
    if (this.layoutPrefs?.modernSidebar && !this.sidebarExpanded) {
      this.sidebarExpanded = true;
      setModernSidebarExpanded(this.container, true);
    }
    const target =
      preferredNode ||
      this.container?.querySelector(`.focusable[data-action="${this.focusedSidebarAction}"]`) ||
      getRootSidebarSelectedNode(this.container, this.layoutPrefs) ||
      getRootSidebarNodes(this.container, this.layoutPrefs)[0] ||
      null;
    return target ? this.setDownloadsFocus(target) : false;
  },

  focusMainNode(preferredId = "") {
    this.focusZone = "content";
    if (this.layoutPrefs?.modernSidebar && this.sidebarExpanded) {
      this.sidebarExpanded = false;
      setModernSidebarExpanded(this.container, false);
    }
    const nodes = Array.from(this.container?.querySelectorAll(".downloads-main .focusable") || []);
    const wanted = String(preferredId || this.lastContentFocusId || "");
    const target =
      (wanted && nodes.find((node) => nodeFocusId(node) === wanted)) || nodes[0] || null;
    if (!target) {
      return false;
    }
    this.lastContentFocusId = nodeFocusId(target);
    return this.setDownloadsFocus(target);
  },

  applyDownloadsFocus() {
    if (!this.container) {
      return;
    }
    if (this.focusZone === "sidebar") {
      this.focusSidebarNode();
      return;
    }
    this.focusMainNode();
  },

  startPolling() {
    this.stopPolling();
    this.pollTimer = setInterval(() => {
      if (this.destroyed || Router.getCurrent() !== "downloads" || this.dialog) {
        return;
      }
      void this.refresh({ showLoading: false });
    }, DOWNLOADS_REFRESH_INTERVAL_MS);
  },

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  },

  clearStatusTimer() {
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
  },

  showStatus(message) {
    this.statusMessage = String(message || "");
    this.clearStatusTimer();
    if (!this.statusMessage) {
      this.render();
      return;
    }
    this.statusTimer = setTimeout(() => {
      this.statusTimer = null;
      if (this.destroyed) {
        return;
      }
      this.statusMessage = "";
      this.render();
    }, DOWNLOADS_STATUS_TIMEOUT_MS);
    this.render();
  },

  describeError(error) {
    const [key, fallback] = errorMessageKey(error?.code);
    if (error?.code === "request_failed" && Number(error?.status || 0) === 403) {
      return t(
        "downloads_error_auth",
        {},
        "qBittorrent login failed. Check your username and password."
      );
    }
    return t(key, {}, fallback);
  },

  async refresh({ showLoading = false } = {}) {
    if (this.destroyed || Router.getCurrent() !== "downloads") {
      return;
    }
    const token = this.mountToken;
    const settings = QbittorrentSettingsStore.get();
    if (!isQbittorrentConfigured(settings)) {
      this.configured = false;
      this.loading = false;
      this.torrents = [];
      this.transferInfo = null;
      this.error = "";
      this.errorCode = "";
      this.render();
      return;
    }
    this.configured = true;
    if (showLoading && !this.torrents.length) {
      this.loading = true;
      this.error = "";
      this.errorCode = "";
      this.render();
    }
    if (this.refreshing) {
      return;
    }
    this.refreshing = true;
    try {
      const [torrents, transferInfo] = await Promise.all([
        getQbittorrentTorrents(settings),
        getQbittorrentTransferInfo(settings).catch(() => null)
      ]);
      if (token !== this.mountToken || this.destroyed) {
        return;
      }
      this.torrents = sortTorrentsForDisplay(filterTorrentsBySettings(torrents, settings));
      this.transferInfo = transferInfo || null;
      this.error = "";
      this.errorCode = "";
      void organizeQbittorrentDownloads(settings, torrents).catch((error) => {
        console.warn("qBittorrent organizer failed", error);
      });
    } catch (error) {
      if (token !== this.mountToken || this.destroyed) {
        return;
      }
      console.warn("Downloads refresh failed", error);
      this.error = this.describeError(error);
      this.errorCode = String(error?.code || "");
    } finally {
      this.refreshing = false;
      if (token === this.mountToken && !this.destroyed) {
        this.loading = false;
        this.render();
      }
    }
  },

  buildStatusLine(settings) {
    if (!isQbittorrentConfigured(settings)) {
      return t("downloads_empty_not_configured", {}, "qBittorrent is not configured yet.");
    }
    const transfer = this.transferInfo || {};
    const downloadSpeed = formatSpeedBytesPerSecond(transfer.dl_info_speed, { fallback: "" });
    const uploadSpeed = formatSpeedBytesPerSecond(transfer.up_info_speed, { fallback: "" });
    const parts = [];
    if (downloadSpeed) {
      parts.push(`↓ ${downloadSpeed}`);
    }
    if (uploadSpeed) {
      parts.push(`↑ ${uploadSpeed}`);
    }
    const category = String(settings.category || "").trim();
    if (settings.showAllTransfers) {
      parts.push(t("downloads_scope_all", {}, "All categories"));
    } else if (category) {
      parts.push(t("downloads_scope_category", { category }, `Category: ${category}`));
    }
    return parts.join(" · ");
  },

  renderTorrentRow(torrent) {
    const hash = String(torrent?.hash || "");
    const name = String(
      torrent?.name || hash || t("downloads_unknown_torrent", {}, "Unknown torrent")
    );
    const state = String(torrent?.state || "");
    const stateInfo = getTorrentStateLabel(state);
    const stateLabel = t(stateInfo.key, {}, stateInfo.fallback);
    const paused = isTorrentPausedState(state);
    const progress = formatProgressPercent(torrent?.progress);
    const sizeText = formatBytes(Number(torrent?.total_size) || 0);
    const downloadedText = formatBytes(Number(torrent?.downloaded) || 0);
    const downloadSpeed = formatSpeedBytesPerSecond(torrent?.dlspeed, { fallback: "" });
    const uploadSpeed = formatSpeedBytesPerSecond(torrent?.upspeed, { fallback: "" });
    const eta = !paused && progress < 100 ? formatEtaSeconds(torrent?.eta, { fallback: "" }) : "";
    const metaParts = [stateLabel, `${downloadedText} / ${sizeText}`, `${progress}%`];
    if (downloadSpeed) {
      metaParts.push(`↓ ${downloadSpeed}`);
    }
    if (uploadSpeed) {
      metaParts.push(`↑ ${uploadSpeed}`);
    }
    if (eta) {
      metaParts.push(t("downloads_eta_label", { eta }, `ETA ${eta}`));
    }
    const toggleLabel = paused
      ? t("downloads_resume", {}, "Resume")
      : t("downloads_pause", {}, "Pause");
    const toggleIcon = paused ? "play_arrow" : "pause";
    return `
      <article class="downloads-row" data-hash="${escapeHtml(hash)}">
        <div class="downloads-row-copy">
          <div class="downloads-row-heading">
            <h2 class="downloads-row-name" dir="auto">${escapeHtml(name)}</h2>
            <span class="downloads-row-state${paused ? " is-paused" : ""}">${escapeHtml(stateLabel)}</span>
          </div>
          <div class="downloads-row-meta">${escapeHtml(metaParts.join(" · "))}</div>
          <div class="downloads-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}">
            <div class="downloads-progress-fill" style="width:${progress}%"></div>
          </div>
        </div>
        <div class="downloads-row-actions">
          <button type="button"
                  class="downloads-action-button focusable"
                  data-action="togglePause"
                  data-hash="${escapeHtml(hash)}"
                  data-focus-id="${escapeHtml(hash)}:togglePause">
            <span class="material-icons" aria-hidden="true">${toggleIcon}</span>
            <span>${escapeHtml(toggleLabel)}</span>
          </button>
          <button type="button"
                  class="downloads-action-button downloads-action-danger focusable"
                  data-action="delete"
                  data-hash="${escapeHtml(hash)}"
                  data-focus-id="${escapeHtml(hash)}:delete">
            <span class="material-icons" aria-hidden="true">delete</span>
            <span>${escapeHtml(t("downloads_delete", {}, "Delete"))}</span>
          </button>
        </div>
      </article>
    `;
  },

  renderContent(settings) {
    if (!isQbittorrentConfigured(settings)) {
      return `
        <section class="downloads-state">
          <span class="material-icons downloads-state-icon" aria-hidden="true">download</span>
          <h2>${escapeHtml(t("downloads_empty_not_configured_title", {}, "Connect qBittorrent"))}</h2>
          <p>${escapeHtml(
            t(
              "downloads_empty_not_configured",
              {},
              "Set the qBittorrent Web UI address and credentials in Settings to manage downloads from your TV."
            )
          )}</p>
          <button type="button" class="downloads-state-button focusable" data-action="openSettings" data-focus-id="state:configure">
            ${escapeHtml(t("downloads_open_settings", {}, "Open Settings"))}
          </button>
        </section>
      `;
    }
    if (this.loading && !this.torrents.length) {
      return `
        <section class="downloads-state downloads-state-loading">
          ${renderLoadingIndicator({ className: "downloads-loading-spinner" })}
          <p>${escapeHtml(t("downloads_loading", {}, "Loading downloads…"))}</p>
        </section>
      `;
    }
    if (this.error && !this.torrents.length) {
      return `
        <section class="downloads-state downloads-state-error">
          <span class="material-icons downloads-state-icon" aria-hidden="true">error_outline</span>
          <h2>${escapeHtml(t("downloads_error_title", {}, "qBittorrent is not reachable"))}</h2>
          <p>${escapeHtml(this.error)}</p>
          <div class="downloads-state-actions">
            <button type="button" class="downloads-state-button focusable" data-action="refresh" data-focus-id="state:retry">
              ${escapeHtml(t("downloads_retry", {}, "Retry"))}
            </button>
            <button type="button" class="downloads-state-button focusable" data-action="openSettings" data-focus-id="state:settings">
              ${escapeHtml(t("downloads_open_settings", {}, "Open Settings"))}
            </button>
          </div>
        </section>
      `;
    }
    if (!this.torrents.length) {
      return `
        <section class="downloads-state">
          <span class="material-icons downloads-state-icon" aria-hidden="true">download_done</span>
          <h2>${escapeHtml(t("downloads_empty_title", {}, "No downloads"))}</h2>
          <p>${escapeHtml(
            t(
              "downloads_empty_subtitle",
              {},
              "Hold OK on a torrent stream and choose Download in qBittorrent to start a download."
            )
          )}</p>
        </section>
      `;
    }
    return `<section class="downloads-list">${this.torrents.map((torrent) => this.renderTorrentRow(torrent)).join("")}</section>`;
  },

  buildSignature(settings) {
    const torrents = (this.torrents || []).map((torrent) => [
      torrent?.hash,
      torrent?.name,
      torrent?.state,
      Math.round(Number(torrent?.progress || 0) * 1000),
      Number(torrent?.total_size || 0),
      Number(torrent?.downloaded || 0),
      Math.round(Number(torrent?.dlspeed || 0)),
      Math.round(Number(torrent?.upspeed || 0)),
      Number(torrent?.eta || 0)
    ]);
    return JSON.stringify({
      configured: isQbittorrentConfigured(settings),
      loading: Boolean(this.loading),
      error: this.error,
      statusMessage: this.statusMessage,
      transfer: [this.transferInfo?.dl_info_speed || 0, this.transferInfo?.up_info_speed || 0],
      category: settings.category,
      showAllTransfers: Boolean(settings.showAllTransfers),
      profile: this.sidebarProfile?.activeProfileName || "",
      torrents
    });
  },

  render({ force = false } = {}) {
    if (!this.container || this.destroyed) {
      return;
    }
    const focusedBefore = this.getFocusedNode();
    if (focusedBefore) {
      const sidebar = isRootSidebarNode(focusedBefore);
      this.focusZone = sidebar ? "sidebar" : "content";
      if (sidebar) {
        this.focusedSidebarAction = String(focusedBefore.dataset?.action || "");
      } else {
        this.lastContentFocusId = nodeFocusId(focusedBefore);
      }
    }
    const settings = QbittorrentSettingsStore.get();
    const signature = this.buildSignature(settings);
    if (!force && signature === this.renderedSignature) {
      return;
    }
    this.renderedSignature = signature;
    const configured = isQbittorrentConfigured(settings);
    const statusLine = this.buildStatusLine(settings);
    this.container.innerHTML = `
      <div class="home-shell home-screen-shell downloads-shell${I18n.isRtl() ? " downloads-rtl" : ""}">
        ${renderRootSidebar({
          selectedRoute: "downloads",
          profile: this.sidebarProfile,
          layout: this.layoutPrefs,
          expanded: Boolean(this.sidebarExpanded),
          pillIconOnly: Boolean(this.pillIconOnly)
        })}
        <main class="home-main downloads-main">
          <header class="downloads-header">
            <div class="downloads-heading">
              <h1 class="downloads-title">${escapeHtml(t("downloads_title", {}, "Downloads"))}</h1>
              <p class="downloads-subtitle">${escapeHtml(statusLine)}</p>
            </div>
            <div class="downloads-header-actions">
              ${
                configured
                  ? `<button type="button" class="downloads-header-button focusable" data-action="refresh" data-focus-id="header:refresh">
                       <span class="material-icons" aria-hidden="true">refresh</span>
                       <span>${escapeHtml(t("downloads_refresh", {}, "Refresh"))}</span>
                     </button>`
                  : ""
              }
              <button type="button" class="downloads-header-button focusable" data-action="openSettings" data-focus-id="header:settings">
                <span class="material-icons" aria-hidden="true">settings</span>
                <span>${escapeHtml(t("downloads_settings", {}, "Settings"))}</span>
              </button>
            </div>
          </header>
          ${
            this.statusMessage
              ? `<div class="downloads-banner downloads-banner-status" role="status">${escapeHtml(this.statusMessage)}</div>`
              : ""
          }
          ${
            this.error && this.torrents.length
              ? `<div class="downloads-banner downloads-banner-error" role="alert">${escapeHtml(this.error)}</div>`
              : ""
          }
          <div class="downloads-content">
            ${this.renderContent(settings)}
          </div>
        </main>
      </div>
    `;
    ScreenUtils.indexFocusables(this.container);
    bindRootSidebarEvents(this.container, {
      currentRoute: "downloads",
      onSelectedAction: () => this.focusMainNode(),
      onExpandSidebar: () => this.focusSidebarNode()
    });
    this.applyDownloadsFocus();
  },

  async activateNode(node) {
    const action = String(node?.dataset?.action || "");
    if (!action) {
      return;
    }
    if (action === "refresh") {
      await this.refresh({ showLoading: true });
      return;
    }
    if (action === "openSettings") {
      await Router.navigate("settings");
      return;
    }
    if (action === "togglePause") {
      await this.toggleTorrentPause(String(node.dataset.hash || ""));
      return;
    }
    if (action === "delete") {
      this.confirmDeleteTorrent(String(node.dataset.hash || ""));
    }
  },

  activateFocusedNode() {
    const focused = this.getFocusedNode();
    if (!focused) {
      return;
    }
    void this.activateNode(focused);
  },

  async toggleTorrentPause(hash) {
    const settings = QbittorrentSettingsStore.get();
    const torrent = (this.torrents || []).find((item) => String(item?.hash || "") === String(hash));
    if (!torrent || !isQbittorrentConfigured(settings)) {
      return;
    }
    const paused = isTorrentPausedState(torrent.state);
    this.lastContentFocusId = `${hash}:togglePause`;
    try {
      if (paused) {
        await resumeQbittorrentTorrent(settings, hash);
      } else {
        await pauseQbittorrentTorrent(settings, hash);
      }
      this.error = "";
      this.errorCode = "";
      this.showStatus(
        paused
          ? t("downloads_toast_resumed", {}, "Download resumed")
          : t("downloads_toast_paused", {}, "Download paused")
      );
      await this.refresh({ showLoading: false });
    } catch (error) {
      console.warn("qBittorrent torrent action failed", error);
      this.error = this.describeError(error);
      this.errorCode = String(error?.code || "");
      this.showStatus(this.error);
    }
  },

  confirmDeleteTorrent(hash) {
    const torrent = (this.torrents || []).find((item) => String(item?.hash || "") === String(hash));
    if (!torrent || this.dialog) {
      return;
    }
    this.lastContentFocusId = `${hash}:delete`;
    const name = String(torrent.name || hash);
    let dialog = null;
    const closeDialog = (confirmed) => {
      this.dialog = null;
      dialog?.destroy?.();
      this.focusMainNode();
      if (confirmed) {
        void this.deleteTorrent(hash);
      }
    };
    dialog = new NuvioDialog({
      title: t("downloads_delete_title", {}, "Delete torrent?"),
      subtitle: name,
      widthVw: 43.75,
      suppressEnterUntilKeyUp: true,
      buttons: [
        {
          key: "cancel",
          label: t("common.cancel", {}, "Cancel"),
          onAction: () => closeDialog(false)
        },
        {
          key: "delete",
          label: t("downloads_delete_confirm", {}, "Delete"),
          danger: true,
          onAction: () => closeDialog(true)
        }
      ],
      onDismiss: () => {
        this.dialog = null;
        this.focusMainNode();
      }
    });
    this.dialog = dialog;
    dialog.mount(document.body);
  },

  async deleteTorrent(hash) {
    const settings = QbittorrentSettingsStore.get();
    if (!isQbittorrentConfigured(settings)) {
      return;
    }
    try {
      await deleteQbittorrentTorrent(settings, hash, true);
      this.error = "";
      this.errorCode = "";
      if (
        this.lastContentFocusId === `${hash}:delete` ||
        this.lastContentFocusId === `${hash}:togglePause`
      ) {
        this.lastContentFocusId = "";
      }
      this.showStatus(t("downloads_toast_deleted", {}, "Torrent deleted"));
      await this.refresh({ showLoading: false });
    } catch (error) {
      console.warn("qBittorrent delete failed", error);
      this.error = this.describeError(error);
      this.errorCode = String(error?.code || "");
      this.showStatus(this.error);
    }
  },

  onPointerActivate(node, event) {
    if (!node || isRootSidebarNode(node)) {
      return false;
    }
    const target = node.closest?.(".downloads-main .focusable") || null;
    if (!target || !this.container?.contains(target)) {
      return false;
    }
    this.setDownloadsFocus(target);
    void this.activateNode(target);
    return true;
  },

  consumeBackRequest() {
    if (this.dialog) {
      return true;
    }
    const focused = this.getFocusedNode();
    if (isRootSidebarNode(focused)) {
      Platform.exitApp();
      return true;
    }
    this.focusSidebarNode();
    return true;
  },

  async onKeyDown(event) {
    if (!this.container || this.destroyed || this.dialog) {
      return;
    }
    if (Platform.isBackEvent?.(event)) {
      event?.preventDefault?.();
      this.consumeBackRequest();
      return;
    }
    const code = Number(event?.keyCode || 0);
    const focused = this.getFocusedNode();

    if (isRootSidebarNode(focused)) {
      if (code === 38 || code === 40) {
        event?.preventDefault?.();
        const nodes = getRootSidebarNodes(this.container, this.layoutPrefs).filter(
          (node) => node.isConnected
        );
        const index = nodes.indexOf(focused);
        const next = nodes[Math.max(0, Math.min(nodes.length - 1, index + (code === 38 ? -1 : 1)))];
        if (next && next !== focused) {
          this.setDownloadsFocus(next);
        }
        return;
      }
      if (code === 39) {
        event?.preventDefault?.();
        this.focusMainNode();
        return;
      }
      if (code === 13) {
        event?.preventDefault?.();
        if (event?.repeat) {
          return;
        }
        const action = String(focused.dataset?.action || "");
        activateLegacySidebarAction(action, "downloads");
        if (isSelectedSidebarAction(action, "downloads")) {
          this.focusMainNode();
        }
        return;
      }
      return;
    }

    if (code === 13) {
      event?.preventDefault?.();
      if (event?.repeat) {
        return;
      }
      if (focused) {
        this.setDownloadsFocus(focused);
      }
      this.activateFocusedNode();
      return;
    }

    if ([37, 38, 39, 40].includes(code)) {
      if (!allowDpadRepeat(this, event, { horizontalMs: 80, verticalMs: 112 })) {
        return;
      }
      const before = focused;
      if (ScreenUtils.handleDpadNavigation(event, this.container, ".downloads-main .focusable")) {
        const after = this.getFocusedNode();
        if (after && after !== before) {
          this.syncFocusedNode(after);
          return;
        }
        if (code === 37) {
          event?.preventDefault?.();
          this.focusSidebarNode();
        }
      }
    }
  },

  onKeyUp(event) {
    if ([37, 38, 39, 40].includes(Number(event?.keyCode || 0))) {
      resetDpadRepeat(this);
    }
  },

  onSidebarReselect() {
    this.focusMainNode();
  },

  cleanup() {
    this.destroyed = true;
    this.mountToken = (this.mountToken || 0) + 1;
    this.stopPolling();
    this.clearStatusTimer();
    resetDpadRepeat(this);
    if (this.dialog) {
      this.dialog.destroy?.();
      this.dialog = null;
    }
    this.torrents = [];
    this.transferInfo = null;
    this.renderedSignature = "";
    ScreenUtils.hide(this.container);
  }
};
