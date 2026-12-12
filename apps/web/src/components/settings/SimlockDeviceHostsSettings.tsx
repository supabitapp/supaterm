import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope, type SimlockDeviceHostConfig } from "@supaterm/contracts";
import { CloudIcon, PlusIcon } from "@supaterm/icons";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useInlineConfirm } from "../../hooks/useInlineConfirm";
import { randomUUID } from "../../lib/utils";
import { deviceHostStatesAtom } from "../../state/device";
import { environmentIdsKey } from "../../state/environmentAtomList";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { DeviceHostAvailability } from "../device/DeviceHostAvailability";
import { DeviceHostDiagnostics } from "../device/DeviceSetup";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { useSettingsScope } from "./SettingsScopeContext";
import { SimlockDeviceHostEditor } from "./SimlockDeviceHostEditor";
import { SettingsRow } from "./settingsLayout";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import {
  newSimlockDeviceHost,
  simlockLeaseLimits,
  type SimlockHostPatch,
} from "./simlockDeviceHostsSettings.logic";

export function SimlockDeviceHostsSettings() {
  const gt = useGT();
  const resolve = useMessages();
  const { scope, connectedEnvironments } = useSettingsScope();
  const environments = connectedEnvironments.flatMap((environment) =>
    environment.serverConfig?.settings.simlockDeviceHostsEnabled
      ? [
          {
            environmentId: environment.environmentId,
            label: settingsScopeEnvironmentLabel(environment, connectedEnvironments),
            hosts: environment.serverConfig.settings.simlockDeviceHosts,
          },
        ]
      : [],
  );
  const ids = environmentIdsKey(environments.map(({ environmentId }) => environmentId));
  const states = useAtomValue(deviceHostStatesAtom(ids));
  const writable = useEnvironmentsWithScope(environments, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const confirm = useInlineConfirm<string>();
  const [editing, setEditing] = useState<{ host: SimlockDeviceHostConfig; isNew: boolean } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  if (environments.length === 0) return null;
  const canEdit =
    scope.kind !== "project" && scope.kind !== "checkout" && writable.size === environments.length;
  const disabled = !canEdit || busy;
  const hosts = new Map<string, SimlockDeviceHostConfig>();
  for (const environment of environments)
    for (const host of environment.hosts) if (!hosts.has(host.id)) hosts.set(host.id, host);

  const write = async (patches: ReadonlyArray<SimlockHostPatch>, title: string) => {
    if (disabled) return;
    const label = (id: string) =>
      environments.find((environment) => environment.environmentId === id)?.label ?? id;
    const denied = patches.filter(
      ({ environmentId }) => !readEnvironmentScope(environmentId, AuthSettingsWriteScope),
    );
    if (denied.length) {
      toastManager.add({
        type: "error",
        title,
        description: gt`This connection cannot change settings on ${{ environments: denied.map((patch) => label(patch.environmentId)).join(", ") }}.`,
      });
      return;
    }
    setBusy(true);
    const failures = await Promise.all(
      patches.map(async ({ environmentId, hosts }) => {
        const result = await update({
          environmentId,
          input: { patch: { simlockDeviceHosts: hosts } },
        });
        return result._tag === "Failure"
          ? `${label(environmentId)}: ${formatEnvironmentQueryError(result.cause, resolve)}`
          : null;
      }),
    );
    setBusy(false);
    const failed = failures.filter((failure) => failure !== null);
    if (failed.length === 0) setEditing(null);
    else toastManager.add({ type: "error", title, description: failed.join("\n") });
  };

  const remove = (host: SimlockDeviceHostConfig) =>
    void write(
      environments
        .filter((environment) => environment.hosts.some((candidate) => candidate.id === host.id))
        .map((environment) => ({
          environmentId: environment.environmentId,
          hosts: environment.hosts.filter((candidate) => candidate.id !== host.id),
        })),
      gt`Simlock host not removed everywhere`,
    );

  return (
    <SettingsRow
      id="simlock-device-hosts"
      title={gt`Simlock pool (alpha)`}
      serverScoped
      settingKeys={["simlockDeviceHosts"]}
      control={
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || editing !== null}
          onClick={() => setEditing({ host: newSimlockDeviceHost(randomUUID()), isNew: true })}
        >
          <PlusIcon className="size-3.5" /> {gt`Add Simlock host`}
        </Button>
      }
    >
      {hosts.size > 0 ? (
        <ul className="divide-y divide-border/40 pt-1 pb-2">
          {Array.from(hosts.values(), (host) => (
            <li
              key={host.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-sm"
            >
              <div className="min-w-0 flex-1 @max-[32rem]/settings-row:basis-full">
                <p className="flex items-start gap-1.5 font-medium wrap-anywhere">
                  <CloudIcon className="mt-0.5 size-3.5 shrink-0" /> {host.label}
                </p>
                <p className="text-xs text-muted-foreground wrap-anywhere">
                  {host.gatewayUrl} · {simlockLeaseLimits(host, resolve)}
                </p>
                {environments.map((environment, index) => {
                  const result = states[index];
                  const state = result && AsyncResult.isSuccess(result) ? result.value : null;
                  const summary = state?.hosts.find((candidate) => candidate.id === host.id);
                  if (!state || !summary) return null;
                  return (
                    <div
                      key={environment.environmentId}
                      className="space-y-1 text-xs text-muted-foreground"
                    >
                      {environments.length > 1 ? environment.label : null}
                      <DeviceHostAvailability platforms={summary.platforms} />
                      <DeviceHostDiagnostics hosts={[summary]} hostStatuses={state.hostStatuses} />
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => setEditing({ host, isNew: false })}
                >
                  <T context="verb, button">Edit</T>
                </Button>
                <Button
                  size="sm"
                  variant="ghost-destructive"
                  disabled={disabled}
                  {...confirm.bind(host.id, () => remove(host))}
                >
                  {confirm.armed === host.id ? gt`Confirm remove` : gt`Remove`}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {editing && canEdit ? (
        <SimlockDeviceHostEditor
          key={`${editing.host.id}:${ids}`}
          host={editing.host}
          isNew={editing.isNew}
          removed={!editing.isNew && !hosts.has(editing.host.id)}
          environments={environments}
          busy={busy}
          onSave={(patches) => void write(patches, gt`Simlock host not saved everywhere`)}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </SettingsRow>
  );
}
