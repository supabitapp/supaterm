import { mSource, type Msg } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  filterAvailableSettingsSearchItems,
  getSettingsSearchTargetScope,
  isSettingsSearchScopeAvailable,
  isSettingsSectionAvailable,
  searchSettings,
  type SettingsSearchItem,
} from "./settingsSearch";

const ITEMS: ReadonlyArray<SettingsSearchItem> = [
  {
    id: "word-wrap",
    title: "Word wrap",
    to: "/settings/general",
    searchTerms: ["long lines in code previews"],
  },
  {
    id: "network-access",
    title: "Network access",
    to: "/settings/access",
    searchTerms: ["remote pairing backend"],
  },
  {
    id: "providers",
    title: "Providers",
    to: "/settings/providers",
    searchTerms: ["claude codex agents"],
  },
  {
    id: "provider-updates",
    title: "Update checks",
    to: "/settings/general",
  },
  {
    id: "automatic-updates",
    title: "Automatic updates",
    to: "/settings/general",
  },
];

describe("searchSettings", () => {
  it("matches titles, sections, and remembered setting details", () => {
    expect(searchSettings("word", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    expect(searchSettings("network", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("sharing", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("claude", ITEMS).map((item) => item.id)).toEqual(["providers"]);
    expect(searchSettings("long lines", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    for (const query of ["fallback", "fallback model"]) {
      expect(searchSettings(query)[0]).toMatchObject({
        id: "fallback-model",
        to: "/settings/threads",
        scope: "environment-defaults",
      });
    }
  });

  it("finds automatic panels by the current and previous setting names", () => {
    for (const query of ["Open panels automatically", "changes panels proactively"]) {
      expect(searchSettings(query)[0]).toMatchObject({
        id: "proactive-panels",
        title: "Open panels automatically",
        to: "/settings/diffs",
      });
    }
  });

  it("finds settings by the section heading they sit under", () => {
    const ids = (query: string) => searchSettings(query).map((item) => item.id);
    expect(ids("creation")).toEqual(
      expect.arrayContaining([
        "storage-worktrees-location",
        "worktree-submodules",
        "start-from-origin",
      ]),
    );
    expect(ids("confirmations")).toEqual(
      expect.arrayContaining(["unpin-confirmation", "terminal-close-confirmation"]),
    );
    expect(ids("Language & time")).toEqual(expect.arrayContaining(["language", "time-format"]));
    expect(ids("updates")).toEqual(
      expect.arrayContaining(["provider-update-checks", "continue-threads-after-server-update"]),
    );
    const german = (message: string | Msg) =>
      mSource(message) === "Background activity" ? "Hintergrundaktivität" : mSource(message);
    for (const query of ["Background activity", "Hintergrundaktivität"]) {
      expect(searchSettings(query, undefined, german).map((item) => item.id)).toEqual([
        "background-activity",
        "keep-awake-while-agents-work",
        "git-fetch-interval",
      ]);
    }
    expect(ids("microphone shortcut")).toContain("dictation-shortcut-mode");
    expect(ids("recognition")).toEqual(
      expect.arrayContaining([
        "speech-translate-to-english",
        "speech-silence-filtering",
        "remove-filler-words",
        "speech-streaming",
        "speech-hardware",
      ]),
    );
    expect(ids("opening threads")).toEqual(["open-threads-at-last-user-message"]);
    expect(ids("checkouts")).toContain("project-overview");
    expect(ids("browsing")).toEqual(
      expect.arrayContaining([
        "browser-profiles",
        "browser-default-profile",
        "browser-link-target",
        "browser-agent-open-target",
        "browser-search-engine",
        "browser-default-viewport",
        "browser-default-zoom",
        "browser-default-appearance",
      ]),
    );
  });

  it("matches query words across fields and ranks the strongest result first", () => {
    expect(searchSettings("pairing remote", ITEMS).map((item) => item.id)).toEqual([
      "network-access",
    ]);
    expect(
      searchSettings("remote pairing")
        .slice(0, 3)
        .map((item) => item.id),
    ).toEqual(["network-access", "public-relay", "connections-environment"]);
    expect(searchSettings("encrypted tunnel")[0]?.id).toBe("public-relay");
  });

  it("hides settings whose controls are unavailable", () => {
    const flags = {
      hasEnvironment: false,
      canAccessClients: false,
      hasProviderSettingsEnvironment: false,
      canManageLocalBackend: false,
      isWslSettingsRowVisible: false,
      hasThreadAutoMarkDone: false,
    };
    const available = filterAvailableSettingsSearchItems(flags);
    const clients = (canAccessClients: boolean) =>
      filterAvailableSettingsSearchItems({ ...flags, hasEnvironment: true, canAccessClients }).some(
        (item) => item.id === "authorized-clients",
      );
    expect(clients(false)).toBe(false);
    expect(clients(true)).toBe(true);

    const mcpItems = (hasAgentMcpServerUpdates: boolean) =>
      filterAvailableSettingsSearchItems({ ...flags, hasAgentMcpServerUpdates })
        .filter((item) => item.to === "/settings/tools")
        .map((item) => item.id);
    expect(mcpItems(false)).toEqual([]);
    expect(mcpItems(true)).toContain("mcp-servers");

    const gatedIds = new Set<string>([
      "mcp-servers",
      "follow-change-request-templates",
      "git-fetch-interval",
      "network-access",
      "provider-health-check-interval",
      "source-control-writer-model",
      "review-guide-model",
      "review-guide-instructions",
      "source-control-writing-style",
      "tailscale-https",
      "wsl-backend",
      "auto-mark-done-inactive-threads",
      "auto-mark-done-merged-threads",
      "auto-mark-done-keep-pull-requests",
      "days-before-auto-mark-done",
      "worktree-fast-checkout",
    ]);
    expect(available.map((item) => item.id).filter((id) => gatedIds.has(id))).toEqual([]);
  });

  it("finds keybinding commands by label, command id, and default key", () => {
    expect(searchSettings("toggle sidebar")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("sidebar.toggle")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("mod+b")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("copy link")[0]).toMatchObject({
      id: "keybinding-thread.copyReference",
      to: "/settings/keybindings",
    });
  });

  it("distinguishes granting access from connecting to a different machine", () => {
    for (const query of [
      "phone",
      "pairing",
      "pair a phone",
      "pairing a phone",
      "pair my phone",
      "Pair a device",
      "add device",
    ]) {
      expect(searchSettings(query)[0]).toMatchObject({
        id: "add-device",
        to: "/settings/access",
      });
    }
    expect(searchSettings("mic")[0]?.id).toBe("voice-microphone");
    expect(searchSettings("Connect an environment")[0]).toMatchObject({
      id: "remote-environments",
      to: "/settings/connections",
    });
  });

  it("routes appearance settings to their current section", () => {
    expect(searchSettings("theme")[0]).toMatchObject({
      id: "theme",
      to: "/settings/appearance",
    });
    expect(searchSettings("sidebar settings")[0]).toMatchObject({
      id: "sidebar",
      to: "/settings/appearance",
    });
    expect(searchSettings("word wrap")[0]).toMatchObject({
      id: "word-wrap",
      to: "/settings/appearance",
    });
    expect(searchSettings("usage limits")).toContainEqual(
      expect.objectContaining({ id: "thread-details-items", to: "/settings/appearance" }),
    );
  });

  it("opens commit and pull request writing targets from project and checkout scopes", () => {
    for (const id of ["source-control-writing-style", "follow-change-request-templates"]) {
      const scope = getSettingsSearchTargetScope(id)!.scope;
      expect(isSettingsSearchScopeAvailable(scope, "project")).toBe(true);
      expect(isSettingsSearchScopeAvailable(scope, "checkout")).toBe(true);
    }
  });
});

describe("settings section availability", () => {
  it("hides Codex Micro without the desktop keyboard bridge", () => {
    expect(isSettingsSectionAvailable("/settings/codex-micro")).toBe(false);
    expect(isSettingsSectionAvailable("/settings/general")).toBe(true);
    expect(searchSettings("codex micro")).toEqual([]);

    vi.stubGlobal("window", { desktopBridge: {} });
    try {
      expect(isSettingsSectionAvailable("/settings/codex-micro")).toBe(false);
      expect(searchSettings("codex micro")).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("offers Codex Micro when the desktop keyboard bridge exists", () => {
    vi.stubGlobal("window", { desktopBridge: { codexMicro: {} } });
    try {
      expect(isSettingsSectionAvailable("/settings/codex-micro")).toBe(true);
      expect(searchSettings("codex micro").map((item) => item.id)).toContain("codex-micro-enabled");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
