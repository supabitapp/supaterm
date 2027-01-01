import { AuthProvidersManageScope } from "@supaterm/contracts/auth";
import { ProjectId } from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerSettings } from "@supaterm/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  buildProviderInstanceOverridePatch,
  canWriteProviderOverride,
  deriveProviderInstanceRows,
  providerInstanceRemovalKind,
  isProviderSwitchFixed,
  resolveProviderInstanceEnablement,
  resolveRemoteOperateAccess,
} from "./providerInstanceSettings.ts";

describe("buildProviderInstanceOverridePatch", () => {
  const projectId = ProjectId.make("project-a");
  const instanceId = ProviderInstanceId.make("codex_work");

  it("writes the same choice to every checkout of the project", () => {
    const siblingId = ProjectId.make("project-a-worktree");
    const settings: Pick<ServerSettings, "projectSettingsOverrides"> = {
      projectSettingsOverrides: {
        [siblingId]: { newWorktreesStartFromOrigin: true },
      },
    };

    expect(
      buildProviderInstanceOverridePatch(settings, [projectId, siblingId], instanceId, false),
    ).toEqual({
      [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      [siblingId]: {
        newWorktreesStartFromOrigin: true,
        providerInstances: { [instanceId]: { enabled: false } },
      },
    });
  });

  it("sends providerInstances: {} explicitly when clearing the last instance override leaves other keys", () => {
    const settings: Pick<ServerSettings, "projectSettingsOverrides"> = {
      projectSettingsOverrides: {
        [projectId]: {
          newWorktreesStartFromOrigin: true,
          providerInstances: { [instanceId]: { enabled: true } },
        },
      },
    };

    expect(
      buildProviderInstanceOverridePatch(settings, [projectId], instanceId, undefined),
    ).toEqual({
      [projectId]: { newWorktreesStartFromOrigin: true, providerInstances: {} },
    });
  });
});

describe("provider removal", () => {
  it("offers to remove exactly the providers that leave the list once their settings are gone", () => {
    const drivers = ["codex", "claudeAgent", "cursor", "grok", "acpRegistry"];
    const providers = drivers.map((id) => ({ instanceId: ProviderInstanceId.make(id) }));
    const saved = Object.fromEntries(
      [...drivers, "codex_work"].map((id) => [
        ProviderInstanceId.make(id),
        { driver: ProviderDriverKind.make(id === "codex_work" ? "codex" : id) },
      ]),
    );
    const kinds = deriveProviderInstanceRows({ providerInstances: saved }, providers).map(
      (row) => [String(row.instanceId), providerInstanceRemovalKind(row)] as const,
    );
    const left = deriveProviderInstanceRows({ providerInstances: {} }, providers);

    expect(Object.fromEntries(kinds)).toEqual({
      codex: "reset",
      codex_work: "remove",
      claudeAgent: "reset",
      cursor: "remove",
      grok: "remove",
      acpRegistry: "remove",
    });
    expect(left.map((row) => String(row.instanceId)).sort()).toEqual(["claudeAgent", "codex"]);
    expect(left.map(providerInstanceRemovalKind)).toEqual([null, null]);
  });
});

describe("project scoped enablement", () => {
  const driver = ProviderDriverKind.make("codex");
  const instanceId = ProviderInstanceId.make("codex");
  const row = { instanceId, driver, explicitInstance: undefined, isDefault: true };
  const first = ProjectId.make("project-a");
  const second = ProjectId.make("project-a-worktree");
  const settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides"> = {
    providerInstances: {},
    projectSettingsOverrides: {
      [second]: { providerInstances: { [instanceId]: { enabled: false } } },
    },
  };

  it("describes every checkout the switch writes and never falls back to the device", () => {
    expect(
      resolveProviderInstanceEnablement(settings, row, [first, second], true, undefined),
    ).toMatchObject({
      enabled: false,
      mixed: true,
      overridden: true,
      projectScoped: true,
    });
    expect(resolveProviderInstanceEnablement(settings, row, [], true, undefined)).toMatchObject({
      projectScoped: true,
      projectDenial: "no-checkout",
    });
    expect(
      resolveProviderInstanceEnablement(settings, row, [first], false, undefined),
    ).toMatchObject({
      projectScoped: true,
      projectDenial: "unsupported",
    });
  });

  it("shows the saved switch of a legacy Grok an older server still runs", () => {
    const grok = ProviderInstanceId.make("grok");
    const instance = { driver: ProviderDriverKind.make("grok"), enabled: true };
    const grokRow = {
      ...row,
      instanceId: grok,
      driver: instance.driver,
      explicitInstance: instance,
    };
    const grokSettings = {
      providerInstances: { [grok]: instance },
      projectSettingsOverrides: {
        [second]: { providerInstances: { [grok]: { enabled: false } } },
      },
    };
    const enabled = (projectIds: ProjectId[] | null, provider: { availability?: "unavailable" }) =>
      resolveProviderInstanceEnablement(grokSettings, grokRow, projectIds, true, provider).enabled;

    expect(enabled(null, {})).toBe(true);
    expect(enabled([first], {})).toBe(true);
    expect(enabled([second], {})).toBe(false);
    expect(enabled(null, { availability: "unavailable" })).toBe(false);
    expect(isProviderSwitchFixed(instance.driver, {})).toBe(false);
    expect(isProviderSwitchFixed(instance.driver, { availability: "unavailable" })).toBe(true);
    expect(isProviderSwitchFixed(instance.driver, undefined)).toBe(true);

    // Turned on for one project only, it has no saved instance of its own.
    const listed = (provider: { enabled: boolean; availability?: "unavailable" }, open?: boolean) =>
      deriveProviderInstanceRows(
        { providerInstances: {} },
        [{ instanceId: grok, driver: instance.driver, ...provider }],
        open ? grok : undefined,
      ).some((listedRow) => listedRow.instanceId === grok);
    expect(listed({ enabled: true })).toBe(true);
    expect(listed({ enabled: true, availability: "unavailable" })).toBe(false);
    // Turning it off keeps its open page, so it can be turned back on.
    expect(listed({ enabled: false }, true)).toBe(true);
  });

  it("needs providers:manage, and more only when the project's entry carries more", () => {
    const session = {
      authenticated: true,
      scopes: ["settings:write" as const, AuthProvidersManageScope],
    };
    expect(canWriteProviderOverride(session, settings, [first, second], instanceId)).toBe(true);
    const withScripts: typeof settings = {
      ...settings,
      projectSettingsOverrides: { [first]: { defaultProjectScripts: [] } },
    };
    expect(canWriteProviderOverride(session, withScripts, [first], instanceId)).toBe(false);
  });
});

describe("remote operate access", () => {
  it("does not treat the old orchestration grant as provider management", () => {
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: ["orchestration:operate"] },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
  });

  it("derives access from the environment session's granted scopes", () => {
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: [AuthProvidersManageScope] },
        isPending: false,
        hasError: false,
      }),
    ).toBe("granted");
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: ["orchestration:read"] },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: false },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
  });
});
