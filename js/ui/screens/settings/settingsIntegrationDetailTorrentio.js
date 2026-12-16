/* eslint-disable no-unused-vars */
import * as internals from "./settingsScreenContext.js";

const TORRENTIO_MAX_RESULTS_OPTIONS = [0, 10, 20, 30, 50];

export function renderTorrentioIntegrationDetail(model) {
  const { TorrentioSettingsStore, TORRENTIO_DEFAULT_BASE_URL, t } = internals;

  const settings = TorrentioSettingsStore.get();
  const maxResultsLabel = (value) => {
    const numeric = Number(value) || 0;
    if (numeric <= 0) {
      return t("settings.integration.torrentio.maxResults.auto", {}, "Automatic");
    }
    return t("settings.integration.torrentio.maxResults.count", { count: numeric }, `${numeric} results`);
  };

  this.actionMap.set("integration:torrentio:enabled", () => {
    TorrentioSettingsStore.set({ enabled: !TorrentioSettingsStore.get().enabled });
  });
  this.actionMap.set("integration:torrentio:baseUrl", () => {
    this.openTextDialog({
      title: t("settings.integration.torrentio.baseUrl.dialogTitle", {}, "Torrentio base URL"),
      value: TorrentioSettingsStore.get().baseUrl || TORRENTIO_DEFAULT_BASE_URL,
      inputType: "url",
      placeholder: TORRENTIO_DEFAULT_BASE_URL,
      clearLabel: t("action_clear", {}, "Clear"),
      returnFocusKey: "integration:torrentio:baseUrl",
      onClear: () => {
        TorrentioSettingsStore.set({ baseUrl: TORRENTIO_DEFAULT_BASE_URL });
        return true;
      },
      onSubmit: (value) => {
        TorrentioSettingsStore.set({ baseUrl: String(value || "").trim() || TORRENTIO_DEFAULT_BASE_URL });
        return true;
      }
    });
  });
  this.actionMap.set("integration:torrentio:config", () => {
    this.openTextDialog({
      title: t("settings.integration.torrentio.config.dialogTitle", {}, "Torrentio configuration path"),
      value: TorrentioSettingsStore.get().config || "",
      placeholder: t(
        "settings.integration.torrentio.config.placeholder",
        {},
        "Optional, for example sort=seeders|qualityfilter=480p"
      ),
      clearLabel: t("action_clear", {}, "Clear"),
      returnFocusKey: "integration:torrentio:config",
      onClear: () => {
        TorrentioSettingsStore.set({ config: "" });
        return true;
      },
      onSubmit: (value) => {
        TorrentioSettingsStore.set({ config: String(value || "").trim() });
        return true;
      }
    });
  });
  this.actionMap.set("integration:torrentio:maxResults", () => {
    this.openOptionDialog({
      title: t("settings.integration.torrentio.maxResults.dialogTitle", {}, "Maximum results"),
      options: TORRENTIO_MAX_RESULTS_OPTIONS.map((count) => ({
        id: String(count),
        label: maxResultsLabel(count)
      })),
      selectedId: String(Number(settings.maxResults) || 0),
      returnFocusKey: "integration:torrentio:maxResults",
      onSelect: (option) => {
        TorrentioSettingsStore.set({ maxResults: Number(option.id) || 0 });
      }
    });
  });

  return `
      ${this.renderSectionHeader({
        labelKey: "settings.integration.torrentio.label",
        subtitleKey: "settings.integration.torrentio.subtitle"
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
            focusKey: "integration:torrentio:enabled",
            title: t("settings.integration.torrentio.enable.title", {}, "Enable Torrentio"),
            subtitle: t(
              "settings.integration.torrentio.enable.subtitle",
              {},
              "Add Torrentio torrent streams to movie and series stream lists"
            ),
            checked: Boolean(settings.enabled)
          })}
          ${this.renderActionRow({
            focusKey: "integration:torrentio:baseUrl",
            title: t("settings.integration.torrentio.baseUrl.title", {}, "Base URL"),
            subtitle: t(
              "settings.integration.torrentio.baseUrl.subtitle",
              {},
              "Torrentio-compatible API endpoint"
            ),
            value: settings.baseUrl || TORRENTIO_DEFAULT_BASE_URL,
            disabled: !settings.enabled
          })}
          ${this.renderActionRow({
            focusKey: "integration:torrentio:config",
            title: t("settings.integration.torrentio.config.title", {}, "Configuration"),
            subtitle: t(
              "settings.integration.torrentio.config.subtitle",
              {},
              "Optional Torrentio configuration path segments, for example sort=seeders"
            ),
            value: settings.config || t("settings.integration.torrentio.config.none", {}, "Default"),
            disabled: !settings.enabled
          })}
          ${this.renderActionRow({
            focusKey: "integration:torrentio:maxResults",
            title: t("settings.integration.torrentio.maxResults.title", {}, "Maximum results"),
            subtitle: t(
              "settings.integration.torrentio.maxResults.subtitle",
              {},
              "Limit how many torrent streams Torrentio returns"
            ),
            value: maxResultsLabel(settings.maxResults),
            disabled: !settings.enabled
          })}
        </div>
      </div>
    `;
}
