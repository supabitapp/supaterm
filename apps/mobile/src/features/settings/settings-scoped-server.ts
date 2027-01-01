import { patchProjectOverrides } from "@supaterm/client-runtime/scoped-settings";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import {
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
  type ProjectScopedServerSettingKey,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@supaterm/contracts/settings";
import type { ServerProvider } from "@supaterm/contracts/server";
import { managedSettingDenial } from "@supaterm/client-runtime/managed-policy";
import * as Equal from "effect/Equal";
import {
  clearProjectSettingsOverrides,
  resolveProjectSettings,
} from "@supaterm/shared/projectSettings";

import { type MessageResolver } from "../../i18n/messages";
import { environmentWorktreeCleanupPatch } from "@supaterm/client-runtime/worktree-cleanup-settings";

import type { SettingsTarget } from "./settings-environment-filter";
import { mSource } from "gt-react-native";

export interface ScopedMobileSettingsTarget {
  readonly environment: SettingsTarget;
  readonly projectId: ProjectId | null;
  readonly settings: ServerSettings;
  readonly sources: ReturnType<typeof resolveProjectSettings>["sources"];
}

export function managedSettingReason(
  targets: readonly ScopedMobileSettingsTarget[],
  paths: readonly string[],
  resolve: MessageResolver = mSource,
): string | undefined {
  return managedSettingDenial(
    targets.map((target) => target.environment.serverConfig.managedPolicy),
    paths,
    resolve,
  );
}

export function resolveMobileSettingsTargets(
  environments: readonly SettingsTarget[],
  members: readonly { readonly environmentId: EnvironmentId; readonly id: ProjectId }[] | null,
  providersByEnvironment?: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>,
): readonly ScopedMobileSettingsTarget[] {
  if (members === null) {
    return environments.map((environment) => ({
      environment,
      projectId: null,
      ...resolveProjectSettings(environment.serverConfig.settings, null),
    }));
  }
  const byId = new Map(environments.map((environment) => [environment.environmentId, environment]));
  return members.flatMap((member) => {
    const environment = byId.get(member.environmentId);
    if (!environment) return [];
    return [
      {
        environment,
        projectId: member.id,
        ...resolveProjectSettings(
          environment.serverConfig.settings,
          member.id,
          undefined,
          undefined,
          providersByEnvironment?.get(member.environmentId),
        ),
      },
    ];
  });
}

export function planMobileScopedSettingsPatch(
  targets: readonly ScopedMobileSettingsTarget[],
  projectSelected: boolean,
  patch: ServerSettingsPatch,
) {
  if (!projectSelected) {
    return targets.map((target) => ({
      environmentId: target.environment.environmentId,
      patch: environmentWorktreeCleanupPatch(target.environment.serverConfig.settings, patch),
    }));
  }
  const keys = Object.keys(patch);
  if (
    keys.some(
      (key) => !PROJECT_SCOPED_SERVER_SETTING_KEYS.includes(key as ProjectScopedServerSettingKey),
    )
  )
    return [];
  const writes = new Map<EnvironmentId, Record<string, unknown>>();
  for (const target of targets) {
    if (target.projectId === null) continue;
    const overrides = writes.get(target.environment.environmentId) ?? {};
    overrides[target.projectId] = patchProjectOverrides(
      target.environment.serverConfig.settings,
      target.projectId,
      patch,
    );
    writes.set(target.environment.environmentId, overrides);
  }
  return [...writes].map(([environmentId, projectSettingsOverrides]) => ({
    environmentId,
    patch: { projectSettingsOverrides } as ServerSettingsPatch,
  }));
}

export function uniformMobileSetting<K extends keyof ServerSettings>(
  targets: readonly Pick<ScopedMobileSettingsTarget, "settings">[],
  key: K,
): ServerSettings[K] | null {
  const reference = targets[0];
  if (!reference) return null;
  const value = reference.settings[key];
  return targets.every((target) => Equal.equals(target.settings[key], value)) ? value : null;
}

export function planMobileScopedSettingsClear(
  targets: readonly ScopedMobileSettingsTarget[],
  keys: readonly ProjectScopedServerSettingKey[],
) {
  const writes = new Map<EnvironmentId, Record<string, unknown>>();
  for (const target of targets) {
    if (target.projectId === null) continue;
    const overrides = writes.get(target.environment.environmentId) ?? {};
    overrides[target.projectId] = clearProjectSettingsOverrides(
      target.environment.serverConfig.settings,
      target.projectId,
      keys,
    );
    writes.set(target.environment.environmentId, overrides);
  }
  return [...writes].map(([environmentId, projectSettingsOverrides]) => ({
    environmentId,
    patch: {
      projectSettingsOverrides,
      projectSettingsOverrideRemovals: Object.fromEntries(
        Object.keys(projectSettingsOverrides).map((projectId) => [projectId, keys]),
      ),
    } as ServerSettingsPatch,
  }));
}
