import { revokeToolApprovalWrites } from "@supaterm/client-runtime/state/shared-settings";
import { scopedSettingsAreMixed } from "@supaterm/client-runtime/scoped-settings";
import { AuthSettingsWriteScope, EnvironmentAuthorizationError } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  requiredScopesForServerSettingsPatch,
  DEFAULT_SERVER_SETTINGS,
  type ProjectScopedServerSettingKey,
  type ServerSettings,
  type UnifiedSettings,
} from "@supaterm/contracts/settings";
import { useEnvironmentsWithScope } from "../../state/session";
import { readEnvironmentScope } from "../../state/session";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { persistClientSettingsPatch, useMergedSettings } from "../../hooks/useSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironment } from "../../state/environments";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import { managedSettingDenial } from "@supaterm/client-runtime/managed-policy";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { useOptionalSettingsScope, useSettingsScope } from "./SettingsScopeContext";
import {
  createScopedSettingsWriter,
  narrowSettingsScope,
  pendingScopedWritesAtom,
  planProjectOverridesClear,
  planScopedSettingsClear,
  planScopedSettingsPatch,
  scopedSettingsSource,
  settlePendingScopedWrites,
  type ProjectOverrideEntry,
  type ScopedSettingsPatch,
  type ScopedSettingsTarget,
  type SettingField,
} from "./scopedSettings";
import { msg, useMessages } from "gt-react";
import { targetsLackingModel } from "./useScopedModelAvailability";

const readSettings = (environmentId: EnvironmentId) =>
  readEnvironment(environmentId)?.serverConfig?.settings ?? null;
const writeScopedSettings = createScopedSettingsWriter(readSettings);

export function useScopedSettings<T = UnifiedSettings>(
  selector?: (settings: UnifiedSettings) => T,
): T {
  const { target } = useSettingsScope();
  return useMergedSettings(target?.settings ?? DEFAULT_SERVER_SETTINGS, selector);
}

export function useScopedSettingsMixed(keys: readonly (keyof ServerSettings)[]): boolean {
  const { targets } = useSettingsScope();
  return scopedSettingsAreMixed(targets, keys);
}

export function useScopedSettingSource(keys: readonly (keyof ServerSettings)[]) {
  const { targets } = useSettingsScope();
  return scopedSettingsSource(targets, keys);
}

function useRunScopedPlan() {
  const m = useMessages();
  const persistServer = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  return (
    environments: Parameters<typeof writeScopedSettings>[0],
    planner: Parameters<typeof writeScopedSettings>[1],
    onFailed?: () => void,
  ) => {
    const plan = planner(environments);
    if (plan.unavailableReason) {
      toastManager.add({
        type: "warning",
        title: m(msg("Setting not saved")),
        description: plan.unavailableReason,
      });
      onFailed?.();
      return;
    }
    const save = {};
    const settle = (environmentId: EnvironmentId, saved?: ServerSettings) =>
      appAtomRegistry.update(pendingScopedWritesAtom, (writes) =>
        settlePendingScopedWrites(
          writes,
          { save, environmentId },
          (id) => readSettings(id) ?? undefined,
          saved,
        ),
      );
    appAtomRegistry.update(pendingScopedWritesAtom, (writes) => [
      ...writes,
      ...plan.serverWrites.map((write) => ({ ...write, save, plan: planner })),
    ]);
    void writeScopedSettings(
      environments,
      planner,
      async (request) => {
        appAtomRegistry.update(pendingScopedWritesAtom, (writes) =>
          writes.map((write) =>
            write.save === save && write.environmentId === request.environmentId
              ? { ...write, patch: request.input.patch, plan: undefined }
              : write,
          ),
        );
        const missing = requiredScopesForServerSettingsPatch(
          request.input.patch,
          readSettings(request.environmentId) ?? undefined,
        ).find((scope) => !readEnvironmentScope(request.environmentId, scope));
        const result = missing
          ? AsyncResult.failure(
              Cause.fail(
                new EnvironmentAuthorizationError({
                  requiredScope: missing,
                  message: m(msg("This connection lacks permission to change these settings.")),
                }),
              ),
            )
          : await persistServer(request).catch((error: unknown) => {
              settle(request.environmentId);
              throw error;
            });
        settle(request.environmentId, result._tag === "Success" ? result.value : undefined);
        return result;
      },
      persistClientSettingsPatch,
    ).then(({ failedEnvironments, savedEnvironments, savedEnvironmentCount }) => {
      if (failedEnvironments.length === 0) return;
      onFailed?.();
      toastManager.add({
        type: "error",
        title:
          savedEnvironmentCount > 0
            ? m(msg("Setting saved on some environments"))
            : m(msg("Setting not saved")),
        description: [
          ...failedEnvironments.map(
            ({ label, message }) => `Could not save on ${label}: ${message}`,
          ),
          ...(savedEnvironmentCount > 0
            ? [`Saved on ${savedEnvironments.map(({ label }) => label).join(", ")}.`]
            : []),
        ].join("\n"),
      });
    });
  };
}

export function useRevokeToolApprovals() {
  const { environments, connectedEnvironments } = useSettingsScope();
  const writable = useEnvironmentsWithScope(connectedEnvironments, AuthSettingsWriteScope);
  const run = useRunScopedPlan();
  const revoke = (entries: Parameters<typeof revokeToolApprovalWrites>[0]) => {
    const writes = revokeToolApprovalWrites(entries);
    run(environments, (current) => ({
      clientPatch: {},
      hasClientWrite: false,
      serverWrites: writes.flatMap(({ environmentId, patch }) => {
        const environment = current.find((candidate) => candidate.environmentId === environmentId);
        if (!environment?.serverConfig) return [];
        return [
          {
            environmentId,
            label: environment.label,
            serverVersion: environment.serverConfig.environment?.serverVersion,
            previous: environment.serverConfig.settings,
            patch,
          },
        ];
      }),
      unavailableReason: null,
    }));
  };
  return { writable, revoke };
}

export function useUpdateScopedSettings() {
  const m = useMessages();
  const { scope, environments, deviceOnly, targets, target } = useSettingsScope();
  const run = useRunScopedPlan();
  /**
   * `onFailed` runs when any target rejects or drops the patch, so a draft can fall back. `source`
   * is the target the values come from, when that is not the one shown.
   */
  return (
    patch: ScopedSettingsPatch,
    options?: { readonly onFailed?: () => void; readonly source?: ScopedSettingsTarget },
  ) => {
    const source = options?.source ?? target;
    const lacking = source && targets.length > 1 ? targetsLackingModel(targets, source, patch) : [];
    if (lacking.length > 0) {
      toastManager.add({
        type: "warning",
        title: m(
          msg`Model unavailable on ${{ environments: [...new Set(lacking.map(({ label }) => label))].join(", ") }}. Kept the existing selection there.`,
        ),
      });
      if (lacking.length === targets.length) {
        options?.onFailed?.();
        return;
      }
    }
    const receivingScope =
      lacking.length === 0
        ? scope
        : narrowSettingsScope(
            scope,
            targets.filter((candidate) => !lacking.includes(candidate)),
          );
    run(
      environments,
      (current) => planScopedSettingsPatch(receivingScope, current, patch, { deviceOnly }, m),
      options?.onFailed,
    );
  };
}

export function useClearScopedSettings() {
  const m = useMessages();
  const context = useOptionalSettingsScope();
  const run = useRunScopedPlan();
  return (keys: readonly ProjectScopedServerSettingKey[], field?: SettingField) => {
    if (context === null) return;
    run(context.environments, (current) =>
      planScopedSettingsClear(context.scope, current, keys, field, m),
    );
  };
}

export function useClearProjectOverrides() {
  const m = useMessages();
  const context = useOptionalSettingsScope();
  const run = useRunScopedPlan();
  return (
    entries: readonly ProjectOverrideEntry[],
    keys: readonly ProjectScopedServerSettingKey[],
    field?: SettingField,
  ) => {
    if (context === null) return;
    run(context.environments, (current) =>
      planProjectOverridesClear(current, entries, keys, field, m),
    );
  };
}

export function useScopedSettingsWriteAllowed() {
  const { connectedEnvironments } = useSettingsScope();
  const writable = useEnvironmentsWithScope(connectedEnvironments, AuthSettingsWriteScope);
  return (
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every((target) => writable.has(target.environmentId))
  );
}

/**
 * Why a control writing `paths` in the current settings scope is locked: a policy on any selected
 * environment, or on the primary one outside a scope, that locks one of them.
 */
export function useManagedSettingDenial(paths: ReadonlyArray<string>): string | undefined {
  const context = useOptionalSettingsScope();
  const primaryPolicy = usePrimaryManagedPolicy();
  const messages = useMessages();
  return managedSettingDenial(
    context
      ? context.connectedEnvironments.map((environment) => environment.serverConfig?.managedPolicy)
      : [primaryPolicy],
    paths,
    messages,
  );
}
