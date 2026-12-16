/* eslint-disable no-unused-vars */
import * as internals from "./settingsScreenContext.js";

export function renderQbittorrentIntegrationDetail(model) {
  const {
    QbittorrentSettingsStore,
    isQbittorrentConfigured,
    testQbittorrentConnection,
    t,
    maskValue
  } = internals;

  const clearTestStatus = () => {
    this.qbittorrentTestStatus = null;
  };
  const updateSetting = (partial) => {
    clearTestStatus();
    QbittorrentSettingsStore.set(partial);
  };
  const settings = QbittorrentSettingsStore.get();
  const configured = isQbittorrentConfigured(settings);

  this.actionMap.set("integration:qbittorrent:enabled", () => {
    updateSetting({ enabled: !QbittorrentSettingsStore.get().enabled });
  });
  this.actionMap.set("integration:qbittorrent:baseUrl", () => {
    this.openTextDialog({
      title: t("settings.integration.qbittorrent.baseUrl.dialogTitle", {}, "qBittorrent Web UI address"),
      value: QbittorrentSettingsStore.get().baseUrl || "",
      inputType: "url",
      placeholder: t("settings.integration.qbittorrent.baseUrl.placeholder", {}, "http://192.168.1.10:8080"),
      clearLabel: t("action_clear", {}, "Clear"),
      returnFocusKey: "integration:qbittorrent:baseUrl",
      onClear: () => {
        updateSetting({ baseUrl: "" });
        return true;
      },
      onSubmit: (value) => {
        updateSetting({ baseUrl: String(value || "").trim() });
        return true;
      }
    });
  });
  this.actionMap.set("integration:qbittorrent:username", () => {
    this.openTextDialog({
      title: t("settings.integration.qbittorrent.username.dialogTitle", {}, "qBittorrent username"),
      value: QbittorrentSettingsStore.get().username || "",
      returnFocusKey: "integration:qbittorrent:username",
      onSubmit: (value) => {
        updateSetting({ username: String(value || "").trim() });
        return true;
      }
    });
  });
  this.actionMap.set("integration:qbittorrent:password", () => {
    this.openTextDialog({
      title: t("settings.integration.qbittorrent.password.dialogTitle", {}, "qBittorrent password"),
      value: QbittorrentSettingsStore.get().password || "",
      secret: true,
      returnFocusKey: "integration:qbittorrent:password",
      onSubmit: (value) => {
        updateSetting({ password: String(value || "") });
        return true;
      }
    });
  });
  this.actionMap.set("integration:qbittorrent:apiKey", () => {
    this.openTextDialog({
      title: t("settings.integration.qbittorrent.apiKey.dialogTitle", {}, "qBittorrent API key"),
      value: QbittorrentSettingsStore.get().apiKey || "",
      placeholder: t("settings.integration.qbittorrent.apiKey.placeholder", {}, "qbt_..."),
      secret: true,
      clearLabel: t("action_clear", {}, "Clear"),
      returnFocusKey: "integration:qbittorrent:apiKey",
      onClear: () => {
        updateSetting({ apiKey: "" });
        return true;
      },
      onSubmit: (value) => {
        updateSetting({ apiKey: String(value || "").trim() });
        return true;
      }
    });
  });
  this.actionMap.set("integration:qbittorrent:category", () => {
    this.openTextDialog({
      title: t("settings.integration.qbittorrent.category.dialogTitle", {}, "Download category"),
      value: QbittorrentSettingsStore.get().category || "",
      placeholder: "toruvio",
      returnFocusKey: "integration:qbittorrent:category",
      clearLabel: t("action_clear", {}, "Clear"),
      onClear: () => {
        updateSetting({ category: "" });
        return true;
      },
      onSubmit: (value) => {
        updateSetting({ category: String(value || "").trim() });
        return true;
      }
    });
  });
  this.actionMap.set("integration:qbittorrent:savePath", () => {
    this.openTextDialog({
      title: t("settings.integration.qbittorrent.savePath.dialogTitle", {}, "Download folder"),
      value: QbittorrentSettingsStore.get().savePath || "",
      placeholder: t("settings.integration.qbittorrent.savePath.placeholder", {}, "Leave empty for the qBittorrent default"),
      clearLabel: t("action_clear", {}, "Clear"),
      returnFocusKey: "integration:qbittorrent:savePath",
      onClear: () => {
        updateSetting({ savePath: "" });
        return true;
      },
      onSubmit: (value) => {
        updateSetting({ savePath: String(value || "").trim() });
        return true;
      }
    });
  });
  [
    ["integration:qbittorrent:addPaused", "addPaused"],
    ["integration:qbittorrent:sequential", "sequential"],
    ["integration:qbittorrent:allowSelfSigned", "allowSelfSigned"],
    ["integration:qbittorrent:showAllTransfers", "showAllTransfers"],
    ["integration:qbittorrent:organizeDownloads", "organizeDownloads"]
  ].forEach(([focusKey, field]) => {
    this.actionMap.set(focusKey, () => {
      updateSetting({ [field]: !QbittorrentSettingsStore.get()[field] });
    });
  });

  this.actionMap.set("integration:qbittorrent:test", async () => {
    this.qbittorrentTestStatus = {
      kind: "info",
      message: t("settings.integration.qbittorrent.test.testing", {}, "Testing connection…")
    };
    await this.render({ refreshModel: false });
    try {
      const result = await testQbittorrentConnection(QbittorrentSettingsStore.get());
      const version = String(result?.version || "").trim();
      this.qbittorrentTestStatus = {
        kind: "success",
        message: version
          ? t(
              "settings.integration.qbittorrent.test.successWithVersion",
              { version },
              `Connected to qBittorrent ${version}`
            )
          : t("settings.integration.qbittorrent.test.success", {}, "Connected to qBittorrent")
      };
    } catch (error) {
      console.warn("qBittorrent connection test failed", error);
      const code = String(error?.code || "");
      let message = t(
        "settings.integration.qbittorrent.test.failed",
        {},
        "Could not connect to qBittorrent"
      );
      if (code === "not_configured") {
        message = t(
          "settings.integration.qbittorrent.test.notConfigured",
          {},
          "Set the qBittorrent Web UI address first"
        );
      } else if (code === "auth_failed" || (code === "request_failed" && Number(error?.status || 0) === 403)) {
        message = t(
          "settings.integration.qbittorrent.test.authFailed",
          {},
          "Login failed. Check your username and password"
        );
      } else if (code === "proxy_unavailable") {
        message = t(
          "settings.integration.qbittorrent.test.unavailable",
          {},
          "The companion service is unavailable on this TV"
        );
      } else if (code === "timeout") {
        message = t(
          "settings.integration.qbittorrent.test.timeout",
          {},
          "qBittorrent did not respond in time"
        );
      }
      this.qbittorrentTestStatus = { kind: "error", message };
    }
  });

  const testStatus = this.qbittorrentTestStatus;
  const testStatusMessage =
    testStatus?.kind === "success"
      ? t("settings.integration.qbittorrent.test.statusConnected", {}, "Connection OK")
      : testStatus?.kind === "error"
        ? t("settings.integration.qbittorrent.test.statusFailed", {}, "Connection failed")
        : "";

  return `
      ${this.renderSectionHeader({
        labelKey: "settings.integration.qbittorrent.label",
        subtitleKey: "settings.integration.qbittorrent.subtitle"
      })}
      <div class="settings-group-card settings-group-card-fill">
        <div class="settings-stack">
          ${this.renderActionRow({
            focusKey: "integration:back",
            title: t("settings.integration.backToIntegrations.title"),
            subtitle: t("settings.integration.backToIntegrations.subtitle"),
            icon: "back"
          })}
          ${this.renderToggleRow({
            focusKey: "integration:qbittorrent:enabled",
            title: t("settings.integration.qbittorrent.enable.title", {}, "Enable qBittorrent"),
            subtitle: t(
              "settings.integration.qbittorrent.enable.subtitle",
              {},
              "Show the Download action when holding OK on torrent streams"
            ),
            checked: Boolean(settings.enabled)
          })}
          ${this.renderActionRow({
            focusKey: "integration:qbittorrent:baseUrl",
            title: t("settings.integration.qbittorrent.baseUrl.title", {}, "Web UI address"),
            subtitle: t(
              "settings.integration.qbittorrent.baseUrl.subtitle",
              {},
              "Local qBittorrent Web UI URL, for example http://192.168.1.10:8080"
            ),
            value: settings.baseUrl || t("common.notSet", {}, "Not set"),
            disabled: !settings.enabled
          })}
          ${this.renderActionRow({
            focusKey: "integration:qbittorrent:username",
            title: t("settings.integration.qbittorrent.username.title", {}, "Username"),
            subtitle: t(
              "settings.integration.qbittorrent.username.subtitle",
              {},
              "Stored on this TV only and never synced to the cloud"
            ),
            value: settings.username || t("common.notSet", {}, "Not set"),
            disabled: !settings.enabled
          })}
          ${this.renderActionRow({
            focusKey: "integration:qbittorrent:password",
            title: t("settings.integration.qbittorrent.password.title", {}, "Password"),
            subtitle: t(
              "settings.integration.qbittorrent.password.subtitle",
              {},
              "Stored on this TV only and never synced to the cloud"
            ),
            value: maskValue(settings.password, t("common.notSet", {}, "Not set")),
            disabled: !settings.enabled
          })}
          ${this.renderActionRow({
            focusKey: "integration:qbittorrent:apiKey",
            title: t("settings.integration.qbittorrent.apiKey.title", {}, "API key"),
            subtitle: t(
              "settings.integration.qbittorrent.apiKey.subtitle",
              {},
              "qBittorrent 5.2+ only. When set, it is used instead of the username and password"
            ),
            value: maskValue(settings.apiKey, t("common.notSet", {}, "Not set")),
            disabled: !settings.enabled
          })}
          ${this.renderActionRow({
            focusKey: "integration:qbittorrent:category",
            title: t("settings.integration.qbittorrent.category.title", {}, "Category"),
            subtitle: t(
              "settings.integration.qbittorrent.category.subtitle",
              {},
              "Category applied to new torrents; the Downloads screen filters by it unless Show all transfers is on"
            ),
            value: settings.category || t("settings.integration.qbittorrent.category.none", {}, "None"),
            disabled: !settings.enabled
          })}
          ${this.renderActionRow({
            focusKey: "integration:qbittorrent:savePath",
            title: t("settings.integration.qbittorrent.savePath.title", {}, "Save path"),
            subtitle: t(
              "settings.integration.qbittorrent.savePath.subtitle",
              {},
              "Optional folder on the qBittorrent server"
            ),
            value: settings.savePath || t("settings.integration.qbittorrent.savePath.default", {}, "Default"),
            disabled: !settings.enabled
          })}
          ${this.renderToggleRow({
            focusKey: "integration:qbittorrent:addPaused",
            title: t("settings.integration.qbittorrent.addPaused.title", {}, "Add paused"),
            subtitle: t(
              "settings.integration.qbittorrent.addPaused.subtitle",
              {},
              "Start new torrents paused"
            ),
            checked: Boolean(settings.addPaused),
            disabled: !settings.enabled
          })}
          ${this.renderToggleRow({
            focusKey: "integration:qbittorrent:sequential",
            title: t("settings.integration.qbittorrent.sequential.title", {}, "Sequential download"),
            subtitle: t(
              "settings.integration.qbittorrent.sequential.subtitle",
              {},
              "Download pieces in order"
            ),
            checked: Boolean(settings.sequential),
            disabled: !settings.enabled
          })}
          ${this.renderToggleRow({
            focusKey: "integration:qbittorrent:allowSelfSigned",
            title: t("settings.integration.qbittorrent.allowSelfSigned.title", {}, "Allow self-signed certificates"),
            subtitle: t(
              "settings.integration.qbittorrent.allowSelfSigned.subtitle",
              {},
              "Only enable when your qBittorrent server uses HTTPS with a self-signed certificate"
            ),
            checked: Boolean(settings.allowSelfSigned),
            disabled: !settings.enabled
          })}
          ${this.renderToggleRow({
            focusKey: "integration:qbittorrent:organizeDownloads",
            title: t("settings.integration.qbittorrent.organize.title", {}, "Organize series downloads"),
            subtitle: t(
              "settings.integration.qbittorrent.organize.subtitle",
              {},
              "After download, rename episodes into Series/Season NN/SxxEyy.mkv"
            ),
            checked: settings.organizeDownloads !== false,
            disabled: !settings.enabled
          })}
          ${this.renderToggleRow({
            focusKey: "integration:qbittorrent:showAllTransfers",
            title: t("settings.integration.qbittorrent.showAllTransfers.title", {}, "Show all transfers"),
            subtitle: t(
              "settings.integration.qbittorrent.showAllTransfers.subtitle",
              {},
              "Show every torrent in qBittorrent on the Downloads screen instead of only the configured category"
            ),
            checked: Boolean(settings.showAllTransfers),
            disabled: !settings.enabled
          })}
          ${this.renderActionRow({
            focusKey: "integration:qbittorrent:test",
            title: t("settings.integration.qbittorrent.test.title", {}, "Test connection"),
            subtitle: t(
              "settings.integration.qbittorrent.test.subtitle",
              {},
              "Sign in to qBittorrent Web UI and read its version"
            ),
            value: testStatusMessage,
            disabled: !settings.enabled || !configured
          })}
          ${
            testStatus?.message
              ? this.renderInformationRow({
                  title:
                    testStatus.kind === "error"
                      ? t("settings.integration.qbittorrent.test.statusFailed", {}, "Connection failed")
                      : testStatus.kind === "success"
                        ? t("settings.integration.qbittorrent.test.statusConnected", {}, "Connection OK")
                        : t("settings.integration.qbittorrent.test.title", {}, "Test connection"),
                  subtitle: testStatus.message
                })
              : ""
          }
        </div>
      </div>
    `;
}
