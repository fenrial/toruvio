import { Router } from "../../navigation/routerState.js";
import { I18n } from "../../../i18n/index.js";
import { QbittorrentSettingsStore, isQbittorrentConfigured } from "../../../data/local/qbittorrentSettingsStore.js";
import { QbittorrentDownloadsStore } from "../../../data/local/qbittorrentDownloadsStore.js";
import { addMagnetToQbittorrent } from "../../../core/qbittorrent/qbittorrentClient.js";
import { libraryRepository, LibrarySourceMode } from "../../../data/repository/libraryRepository.js";
import { buildLibraryItemFromStreamParams } from "./streamScreenHelpers-04-library-item.js";
import {
  buildMagnetUriFromStream,
  getExistingMagnetUri,
  getStreamInfoHash,
  getStreamTrackerSources
} from "../../../core/qbittorrent/qbittorrentMagnet.js";
import { NuvioDialog } from "../../components/nuvioDialog.js";
import { Environment } from "../../../platform/environment.js";

export const TORRENT_LONG_PRESS_MS = 700;

function t(key, params = {}, fallback = key) {
  return I18n.t(key, params, { fallback });
}

function isTorrentDownloadableStream(stream = {}) {
  if (!stream || typeof stream !== "object") {
    return false;
  }
  // The qBittorrent source tab already lists downloads; offering "Download in
  // qBittorrent" on those cards would only re-add the same torrent.
  if (stream.addonId === "toruvio.qbittorrent" || stream.addonName === "qBittorrent") {
    return false;
  }
  return Boolean(getExistingMagnetUri(stream) || getStreamInfoHash(stream));
}

export function createStreamScreenMethods12() {
  return {
    onKeyUp(event) {
      if (this.handleTorrentLongPressKeyUp?.(event)) {
        return true;
      }
      return undefined;
    },

    findStreamForTorrentAction(streamId) {
      const id = String(streamId || "");
      if (!id) {
        return null;
      }
      const filtered = typeof this.getFilteredStreams === "function" ? this.getFilteredStreams() : [];
      return (
        filtered.find((stream) => String(stream?.id || "") === id) ||
        (Array.isArray(this.streams) ? this.streams : []).find((stream) => String(stream?.id || "") === id) ||
        null
      );
    },

    clearQbittorrentHoldState() {
      if (this.qbittorrentHold?.timer) {
        clearTimeout(this.qbittorrentHold.timer);
      }
      this.qbittorrentHold = null;
    },

    clearQbittorrentPointerHoldState() {
      if (this.qbittorrentPointerHold?.timer) {
        clearTimeout(this.qbittorrentPointerHold.timer);
      }
      this.qbittorrentPointerHold = null;
    },

    disarmQbittorrentPointerReleaseGuard() {
      this.qbittorrentPointerReleaseGuard?.dispose?.();
    },

    armQbittorrentPointerReleaseGuard({ autoCleanupMs = 0 } = {}) {
      this.disarmQbittorrentPointerReleaseGuard();
      const win = globalThis.window;
      if (!win?.addEventListener || !win?.removeEventListener) {
        return;
      }
      let releaseClickTimer = null;
      let safetyCleanupTimer = null;
      const swallow = (event) => {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        event?.stopImmediatePropagation?.();
      };
      const cleanup = () => {
        win.removeEventListener("mouseup", onMouseUp, true);
        win.removeEventListener("click", onClick, true);
        if (releaseClickTimer) {
          clearTimeout(releaseClickTimer);
          releaseClickTimer = null;
        }
        if (safetyCleanupTimer) {
          clearTimeout(safetyCleanupTimer);
          safetyCleanupTimer = null;
        }
        if (this.qbittorrentPointerReleaseGuard === guard) {
          this.qbittorrentPointerReleaseGuard = null;
        }
        this.qbittorrentPointerSwallowClick = false;
        this.clearQbittorrentPointerHoldState();
      };
      const onMouseUp = (event) => {
        swallow(event);
        win.removeEventListener("mouseup", onMouseUp, true);
        if (releaseClickTimer) {
          clearTimeout(releaseClickTimer);
        }
        releaseClickTimer = setTimeout(cleanup, 300);
      };
      const onClick = (event) => {
        swallow(event);
        cleanup();
      };
      const guard = { dispose: cleanup };
      this.qbittorrentPointerReleaseGuard = guard;
      win.addEventListener("mouseup", onMouseUp, true);
      win.addEventListener("click", onClick, true);
      if (autoCleanupMs > 0) {
        // The mouseup that opened the dialog already passed the window capture
        // phase, so only the click right after it needs to be swallowed.
        safetyCleanupTimer = setTimeout(cleanup, autoCleanupMs);
      }
    },

    cleanupQbittorrentDownloadAction() {
      this.unbindQbittorrentDownloadPointerEvents?.();
      this.clearQbittorrentHoldState();
      this.qbittorrentActionDialog?.destroy?.();
      this.qbittorrentActionDialog = null;
      this.qbittorrentSentHashes = null;
    },

    bindQbittorrentDownloadPointerEvents() {
      const container = this.container;
      if (!container || !Environment.isWebOS()) {
        return;
      }
      if (this.boundQbittorrentPointerContainer === container) {
        return;
      }
      this.unbindQbittorrentDownloadPointerEvents();
      this.boundQbittorrentPointerDown = (event) => this.handleQbittorrentPointerDown(event);
      this.boundQbittorrentPointerUp = (event) => this.handleQbittorrentPointerUp(event);
      this.boundQbittorrentPointerOut = (event) => this.handleQbittorrentPointerOut(event);
      container.addEventListener("mousedown", this.boundQbittorrentPointerDown);
      container.addEventListener("mouseup", this.boundQbittorrentPointerUp);
      container.addEventListener("mouseout", this.boundQbittorrentPointerOut);
      this.boundQbittorrentPointerContainer = container;
    },

    unbindQbittorrentDownloadPointerEvents() {
      const container = this.boundQbittorrentPointerContainer;
      if (container) {
        if (this.boundQbittorrentPointerDown) {
          container.removeEventListener("mousedown", this.boundQbittorrentPointerDown);
        }
        if (this.boundQbittorrentPointerUp) {
          container.removeEventListener("mouseup", this.boundQbittorrentPointerUp);
        }
        if (this.boundQbittorrentPointerOut) {
          container.removeEventListener("mouseout", this.boundQbittorrentPointerOut);
        }
      }
      this.boundQbittorrentPointerContainer = null;
      this.boundQbittorrentPointerDown = null;
      this.boundQbittorrentPointerUp = null;
      this.boundQbittorrentPointerOut = null;
      this.clearQbittorrentPointerHoldState();
      this.disarmQbittorrentPointerReleaseGuard();
      this.qbittorrentPointerSwallowClick = false;
    },

    getTorrentHoldTargetFromNode(node) {
      const element = node?.closest?.(".focusable[data-action='playStream'][data-stream-id]") || null;
      if (!element || !this.container?.contains?.(element)) {
        return null;
      }
      if (!isQbittorrentConfigured(QbittorrentSettingsStore.get())) {
        return null;
      }
      const streamId = String(element.dataset?.streamId || "");
      const stream = this.findStreamForTorrentAction(streamId);
      if (!stream || !isTorrentDownloadableStream(stream)) {
        return null;
      }
      return { element, streamId };
    },

    handleQbittorrentPointerDown(event) {
      if (event?.button !== 0) {
        return;
      }
      this.qbittorrentPointerSwallowClick = false;
      this.clearQbittorrentPointerHoldState();
      const target = this.getTorrentHoldTargetFromNode(event?.target);
      if (!target) {
        return;
      }
      const pending = {
        streamId: target.streamId,
        element: target.element,
        holdTriggered: false,
        startedAt: Date.now(),
        downStamp: Number(event?.timeStamp) > 0 ? Number(event.timeStamp) : 0,
        timer: null
      };
      pending.timer = setTimeout(() => {
        pending.timer = null;
        if (this.qbittorrentPointerHold !== pending || pending.holdTriggered) {
          return;
        }
        if (Router.getCurrent() !== "stream" || !this.container?.contains?.(pending.element)) {
          this.clearQbittorrentPointerHoldState();
          return;
        }
        pending.holdTriggered = true;
        this.openTorrentActionDialog(
          pending.streamId,
          this.qbittorrentHold && !this.qbittorrentHold.holdTriggered
            ? { fromPointer: true, suppressEnterUntilKeyUp: true }
            : { fromPointer: true }
        );
      }, TORRENT_LONG_PRESS_MS);
      this.qbittorrentPointerHold = pending;
    },

    handleQbittorrentPointerUp(event) {
      const pending = this.qbittorrentPointerHold;
      if (!pending) {
        return;
      }
      const upStamp = Number(event?.timeStamp) > 0 ? Number(event.timeStamp) : 0;
      const heldMs = pending.downStamp && upStamp ? upStamp - pending.downStamp : Date.now() - pending.startedAt;
      const heldLongEnough = heldMs >= TORRENT_LONG_PRESS_MS;
      if (!pending.holdTriggered && heldLongEnough && Router.getCurrent() === "stream") {
        if (pending.timer) {
          clearTimeout(pending.timer);
          pending.timer = null;
        }
        pending.holdTriggered = true;
        this.qbittorrentPointerSwallowClick = true;
        this.clearQbittorrentPointerHoldState();
        this.openTorrentActionDialog(
          pending.streamId,
          this.qbittorrentHold && !this.qbittorrentHold.holdTriggered
            ? { fromPointer: true, suppressEnterUntilKeyUp: true, pointerReleasePending: false }
            : { fromPointer: true, pointerReleasePending: false }
        );
        return;
      }
      this.qbittorrentPointerSwallowClick = Boolean(pending.holdTriggered);
      this.clearQbittorrentPointerHoldState();
    },

    handleQbittorrentPointerOut(event) {
      const pending = this.qbittorrentPointerHold;
      if (!pending || pending.holdTriggered) {
        return;
      }
      const related = event?.relatedTarget;
      if (related && pending.element?.contains?.(related)) {
        return;
      }
      const outStamp = Number(event?.timeStamp) > 0 ? Number(event.timeStamp) : 0;
      const heldMs = pending.downStamp && outStamp ? outStamp - pending.downStamp : Date.now() - pending.startedAt;
      if (heldMs < TORRENT_LONG_PRESS_MS) {
        this.clearQbittorrentPointerHoldState();
      }
    },

    shouldSwallowQbittorrentPointerClick() {
      if (!this.qbittorrentPointerSwallowClick) {
        return false;
      }
      this.qbittorrentPointerSwallowClick = false;
      this.clearQbittorrentPointerHoldState();
      return true;
    },

    handleTorrentLongPressKeyDown(event) {
      if (Number(event?.keyCode || 0) !== 13) {
        return false;
      }
      if (!isQbittorrentConfigured(QbittorrentSettingsStore.get())) {
        return false;
      }
      const current = this.container?.querySelector?.(".focusable.focused");
      if (!current) {
        return false;
      }
      const action = String(current.dataset?.action || "");
      if (action !== "playStream") {
        return false;
      }
      const streamId = String(current.dataset?.streamId || "");
      const stream = this.findStreamForTorrentAction(streamId);
      if (!stream || !isTorrentDownloadableStream(stream)) {
        return false;
      }
      event?.preventDefault?.();
      if (event?.repeat) {
        return true;
      }
      const existing = this.qbittorrentHold;
      if (existing && existing.streamId === streamId) {
        return true;
      }
      this.clearQbittorrentHoldState();
      const pending = {
        streamId,
        holdTriggered: false,
        timer: null
      };
      pending.timer = setTimeout(() => {
        pending.timer = null;
        if (this.qbittorrentHold !== pending || pending.holdTriggered) {
          return;
        }
        if (Router.getCurrent() !== "stream") {
          this.clearQbittorrentHoldState();
          return;
        }
        const focused = this.container?.querySelector?.(".focusable.focused");
        if (!focused || String(focused.dataset?.streamId || "") !== streamId) {
          this.clearQbittorrentHoldState();
          return;
        }
        pending.holdTriggered = true;
        this.openTorrentActionDialog(
          streamId,
          this.qbittorrentPointerHold && !this.qbittorrentPointerHold.holdTriggered
            ? { fromPointer: true, suppressEnterUntilKeyUp: true }
            : {}
        );
      }, TORRENT_LONG_PRESS_MS);
      this.qbittorrentHold = pending;
      return true;
    },

    handleTorrentLongPressKeyUp(event) {
      if (Number(event?.keyCode || 0) !== 13) {
        return false;
      }
      const pending = this.qbittorrentHold;
      if (!pending) {
        return false;
      }
      const holdTriggered = Boolean(pending.holdTriggered);
      const heldLongEnough = Number(event?.keyDownDurationMs || 0) >= TORRENT_LONG_PRESS_MS;
      const streamId = pending.streamId;
      const dialogOpen = Boolean(this.qbittorrentActionDialog);
      this.clearQbittorrentHoldState();
      if (holdTriggered || dialogOpen) {
        event?.preventDefault?.();
        return true;
      }
      if (heldLongEnough) {
        event?.preventDefault?.();
        this.openTorrentActionDialog(streamId);
        return true;
      }
      event?.preventDefault?.();
      void this.playStream(streamId);
      return true;
    },

    openTorrentActionDialog(streamId, { fromPointer = false, suppressEnterUntilKeyUp = !fromPointer, pointerReleasePending = true } = {}) {
      if (this.qbittorrentActionDialog) {
        return;
      }
      if (fromPointer) {
        this.armQbittorrentPointerReleaseGuard({
          autoCleanupMs: pointerReleasePending ? 0 : 250
        });
      }
      const stream = this.findStreamForTorrentAction(streamId);
      const headline = String(stream?.behaviorHints?.filename || stream?.title || stream?.name || "")
        .split(/\r?\n/)[0]
        .trim();
      let dialog = null;
      const closeAndRun = (callback) => {
        this.qbittorrentActionDialog = null;
        this.clearQbittorrentHoldState();
        this.clearQbittorrentPointerHoldState?.();
        this.disarmQbittorrentPointerReleaseGuard?.();
        this.qbittorrentPointerSwallowClick = false;
        dialog?.destroy?.();
        callback();
      };
      dialog = new NuvioDialog({
        title: t("qbittorrent_stream_action_title", {}, "Stream action"),
        subtitle: headline || null,
        widthVw: 54.2,
        suppressEnterUntilKeyUp,
        buttons: [
          {
            key: "play",
            label: t("qbittorrent_stream_action_play", {}, "Play"),
            onAction: () => {
              closeAndRun(() => {
                void this.playStream(streamId);
              });
            }
          },
          {
            key: "download",
            label: t("qbittorrent_stream_action_download", {}, "Download in qBittorrent"),
            onAction: () => {
              closeAndRun(() => {
                void this.downloadStreamToQbittorrent(streamId);
              });
            }
          }
        ],
        onDismiss: () => {
          this.qbittorrentActionDialog = null;
          this.clearQbittorrentHoldState();
          this.clearQbittorrentPointerHoldState?.();
          this.disarmQbittorrentPointerReleaseGuard?.();
          this.qbittorrentPointerSwallowClick = false;
        }
      });
      this.qbittorrentActionDialog = dialog;
      dialog.mount(document.body);
    },

    recordQbittorrentDownloadLink(stream, magnetUri) {
      const infoHash = getStreamInfoHash(stream);
      if (!infoHash) {
        return null;
      }
      const displayName = String(stream?.behaviorHints?.filename || stream?.title || stream?.name || "")
        .split(/\r?\n/)[0]
        .trim();
      try {
        return QbittorrentDownloadsStore.record({
          hash: infoHash,
          itemId: this.params?.itemId || "",
          itemType: this.params?.itemType || "movie",
          title: this.params?.itemTitle || this.params?.playerTitle || "",
          year: this.params?.year || "",
          season: this.params?.season,
          episode: this.params?.episode,
          episodeTitle: this.params?.episodeTitle || "",
          videoId: this.params?.videoId || "",
          fileIdx: stream?.fileIdx ?? stream?.raw?.fileIdx,
          displayName,
          magnet: magnetUri,
          episodes: Array.isArray(this.params?.episodes)
            ? this.params.episodes.map((entry) => ({
                season: entry?.season,
                episode: entry?.episode
              }))
            : [],
          trackers: getStreamTrackerSources(stream, magnetUri),
          addedAt: Date.now()
        });
      } catch (error) {
        console.warn("Could not remember qBittorrent download link", error);
        return null;
      }
    },

    async addDownloadedStreamToLibrary() {
      const item = buildLibraryItemFromStreamParams(this.params || {});
      if (!item) {
        return false;
      }
      try {
        // Keep the local library write fast and offline-safe; if the user has
        // selected a remote library source, mirror the addition there in the
        // background so a slow provider never blocks the download action.
        const result = await libraryRepository.addToLibrary(item, {
          sourceMode: LibrarySourceMode.LOCAL
        });
        void libraryRepository.addToLibrary(item).catch((error) => {
          console.warn("Could not add downloaded stream to active library source", error);
        });
        return Boolean(result?.isSavedInLibrary || result?.added);
      } catch (error) {
        console.warn("Could not add downloaded stream to library", error);
        return false;
      }
    },

    async downloadStreamToQbittorrent(streamId) {
      const stream = this.findStreamForTorrentAction(streamId);
      if (!stream) {
        return false;
      }
      const magnetUri = buildMagnetUriFromStream(stream);
      if (!magnetUri) {
        this.showStreamToast?.(t("qbittorrent_toast_no_magnet", {}, "No magnet link for this stream"));
        return false;
      }
      const settings = QbittorrentSettingsStore.get();
      if (!isQbittorrentConfigured(settings)) {
        this.showStreamToast?.(t("qbittorrent_toast_not_configured", {}, "Configure qBittorrent in Settings → Integrations"));
        return false;
      }
      const dedupKey = getStreamInfoHash(stream) || String(streamId || "");
      const sentHashes = (this.qbittorrentSentHashes ||= new Set());
      if (sentHashes.has(dedupKey)) {
        this.showStreamToast?.(t("qbittorrent_toast_already_added", {}, "Already sent to qBittorrent"));
        return false;
      }
      if (this.qbittorrentPendingHashes?.has(dedupKey)) {
        return false;
      }
      (this.qbittorrentPendingHashes ||= new Set()).add(dedupKey);
      this.showStreamToast?.(t("qbittorrent_toast_sending", {}, "Sending to qBittorrent…"));
      try {
        await addMagnetToQbittorrent(settings, magnetUri);
        this.recordQbittorrentDownloadLink(stream, magnetUri);
        await this.addDownloadedStreamToLibrary();
        sentHashes.add(dedupKey);
        if (Router.getCurrent() === "stream") {
          this.showStreamToast?.(t("qbittorrent_toast_added", {}, "Added to qBittorrent"));
        }
        return true;
      } catch (error) {
        console.warn("qBittorrent download request failed", error);
        if (Router.getCurrent() === "stream") {
          const code = String(error?.code || "");
          let message = t("qbittorrent_toast_failed", {}, "Could not send torrent to qBittorrent");
          if (code === "not_configured") {
            message = t("qbittorrent_toast_not_configured", {}, "Configure qBittorrent in Settings → Integrations");
          } else if (code === "auth_failed") {
            message = t("qbittorrent_toast_auth_failed", {}, "qBittorrent login failed");
          } else if (code === "proxy_unavailable" || code === "proxy_unreachable") {
            message = t("qbittorrent_toast_unavailable", {}, "qBittorrent is unavailable. Check the connection settings.");
          }
          this.showStreamToast?.(message);
        }
        return false;
      } finally {
        this.qbittorrentPendingHashes?.delete(dedupKey);
      }
    }
  };
}
