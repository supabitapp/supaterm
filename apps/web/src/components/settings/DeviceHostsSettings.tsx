import { DeviceToolVersions } from "../device/DeviceToolVersions";
import { DeviceHostAvailability } from "../device/DeviceHostAvailability";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { SshDeviceHostConfig } from "@supaterm/contracts/device";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { AppleIcon, AndroidIcon } from "../Icons";
import { Spinner } from "../ui/spinner";
import { cn, randomUUID } from "../../lib/utils";
import { useInlineConfirm } from "../../hooks/useInlineConfirm";
import { useState } from "react";
import { deviceEnvironment, deviceHostStatesAtom } from "../../state/device";
import { environmentIdsKey } from "../../state/environmentAtomList";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button, InlineButton } from "../ui/button";
import {
  CheckIcon,
  ChevronDownIcon,
  CircleIcon,
  EllipsisVerticalIcon,
  PlusIcon,
  TriangleAlertIcon,
} from "@supaterm/icons";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";
import {
  SettingsEmptyRow,
  SettingsGroupNote,
  SettingsInertControl,
  SettingsSection,
  useSettingsControlLock,
} from "./settingsLayout";

import { useSettingsScope } from "./SettingsScopeContext";
import { toastManager } from "../ui/toast";
import {
  deviceHostRemoved,
  groupDeviceHosts,
  updateDeviceHosts,
  type DeviceHostEnvironment,
  type DeviceHostGroup,
} from "./deviceHostsSettings.logic";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { DeviceHostEditor } from "./DeviceHostEditor";
import { useHostConnectionChecks } from "./useHostConnectionChecks";
import { deviceHostConnectionKey } from "./deviceHostConnectionChecks";
import { settingsScopeEnvironmentLabel, settingsScopeEnvironmentLabels } from "./settingsScopeAxis";
import { DeviceHostDiagnostics, incompleteListings } from "../device/DeviceSetup";
import { T, useGT, plural, part } from "gt-react";

export function DeviceHostsSettings(props: { environmentId: EnvironmentId | null }) {
  const gt = useGT();
  const { scope, environments, connectedEnvironments } = useSettingsScope();
  const canConfigure = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const projectScope = scope.kind === "project" || scope.kind === "checkout";
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [editing, setEditing] = useState<SshDeviceHostConfig | null>(null);
  const [originalHost, setOriginalHost] = useState<SshDeviceHostConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const targets = environments.map((environment) => ({
    environmentId: environment.environmentId,
    label: settingsScopeEnvironmentLabel(environment, environments),
    connected: environment.connection.phase === "connected",
  }));
  const { checks, testConnection } = useHostConnectionChecks(targets);
  const hostEnvironments = connectedEnvironments.map((environment) => ({
    environmentId: environment.environmentId,
    label: environment.label,
    labels: settingsScopeEnvironmentLabels(environment, connectedEnvironments),
    hosts: environment.serverConfig?.settings.deviceHosts ?? [],
  }));
  const groupedHosts = groupDeviceHosts(hostEnvironments);
  const { reason: lockedReason, unavailable } = useSettingsControlLock({
    serverScoped: true,
    settingKeys: ["deviceHosts"],
  });
  const save = async (
    host: SshDeviceHostConfig,
    remove = false,
    original?: SshDeviceHostConfig,
  ) => {
    if (!props.environmentId || projectScope) return;
    setBusy(true);
    const results = await Promise.allSettled(
      environments.map(async (environment) => {
        if (environment.connection.phase !== "connected" || !environment.serverConfig) {
          throw new Error("Environment disconnected");
        }
        if (!readEnvironmentScope(environment.environmentId, AuthSettingsWriteScope)) {
          throw new Error("This connection cannot change device settings.");
        }
        return update({
          environmentId: environment.environmentId,
          input: {
            patch: {
              deviceHosts: updateDeviceHosts(
                environment.serverConfig.settings.deviceHosts,
                host,
                remove,
                original,
              ),
            },
          },
        });
      }),
    );
    setBusy(false);
    const failed = environments.filter((_, index) => {
      const result = results[index];
      return result?.status !== "fulfilled" || result.value._tag === "Failure";
    });
    if (failed.length === 0) {
      setEditing(null);
    } else {
      toastManager.add({
        type: "error",
        title: gt`Device hosts not saved on all environments`,
        description: gt`Could not update ${{ environments: failed.map((environment) => environment.label).join(", ") }}.`,
      });
    }
  };
  const listActions = {
    busy: !canConfigure || projectScope || busy,
    checks,
    testConnection: async (host: SshDeviceHostConfig) => {
      const results = await testConnection(host);
      if (!results) return;
      const failed = targets.filter((target) => results[target.environmentId]?.status === "failed");
      toastManager.add({
        type: failed.length ? "error" : "success",
        title: failed.length
          ? gt`${plural({ count: targets.length }, { one: part`${{ host: host.label }}: ${{ failed: failed.length }} of ${{ count: targets.length }} environment failed`, other: part`${{ host: host.label }}: ${{ failed: failed.length }} of ${{ count: targets.length }} environments failed` })}`
          : gt`${{ host: host.label }}: connection checks passed`,
        description: failed.length
          ? gt`Could not connect from ${{ environments: failed.map((target) => target.label).join(", ") }}.`
          : gt`Connected or already available locally on each selected environment.`,
      });
      return results;
    },
    onEdit: (host: SshDeviceHostConfig) => {
      setOriginalHost(host);
      setEditing(host);
    },
    onRemove: (host: SshDeviceHostConfig) => void save(host, true),
  };
  const addButton = (
    <Button
      size="sm"
      variant="outline"
      disabled={!canConfigure || projectScope || busy || !props.environmentId || editing !== null}
      onClick={() => {
        setOriginalHost(null);
        setEditing({ kind: "ssh", id: randomUUID(), label: "", target: "" });
      }}
    >
      <PlusIcon aria-hidden /> <T>Add host</T>
    </Button>
  );
  const addAction = <SettingsInertControl reason={lockedReason}>{addButton}</SettingsInertControl>;
  const description = gt`Remote machines with simulators or emulators, reached over SSH.`;
  const empty =
    props.environmentId !== null && hostEnvironments.every(({ hosts }) => hosts.length === 0);
  return (
    <SettingsSection
      id="device-hosts"
      title={gt`Device hosts`}
      description={empty ? undefined : description}
      headerAction={empty ? undefined : addAction}
    >
      {!props.environmentId ? (
        <SettingsGroupNote>
          <T>Connect a selected environment to manage device hosts.</T>
        </SettingsGroupNote>
      ) : empty ? (
        <SettingsEmptyRow
          title={gt`No device hosts`}
          description={description}
          action={addAction}
        />
      ) : (
        <div
          inert={unavailable}
          className={cn("@container/settings-row px-3 py-0.5 sm:px-4", unavailable && "opacity-50")}
        >
          {hostEnvironments.length > 1 && groupedHosts === null ? (
            <div className="space-y-2 py-2.5">
              {hostEnvironments.map((environment) => (
                <FoldedSettingsSection
                  key={environment.environmentId}
                  id={`device-hosts-${environment.environmentId}`}
                  title={
                    <>
                      <span dir="auto" className="block max-w-64 truncate">
                        {environment.labels.primary}
                      </span>
                      {environment.labels.secondary ? (
                        <span
                          dir="ltr"
                          className="block max-w-64 truncate text-xs font-normal text-muted-foreground"
                        >
                          {environment.labels.secondary}
                        </span>
                      ) : null}
                    </>
                  }
                  summary={
                    summarizeLabels(environment.hosts.map((host) => host.label)) ||
                    gt`No device hosts`
                  }
                >
                  <div className="px-3 sm:px-4 [&>p]:py-2">
                    <DeviceHostList environments={[environment]} {...listActions} />
                  </div>
                </FoldedSettingsSection>
              ))}
            </div>
          ) : (
            <DeviceHostList
              environments={hostEnvironments}
              groups={groupedHosts ?? undefined}
              compact={hostEnvironments.length > 1}
              {...listActions}
            />
          )}
        </div>
      )}
      {editing ? (
        <DeviceHostEditor
          key={editing.id}
          host={editing}
          isNew={originalHost === null}
          removed={
            originalHost !== null &&
            deviceHostRemoved(
              connectedEnvironments.flatMap((environment) =>
                environment.serverConfig ? [environment.serverConfig.settings.deviceHosts] : [],
              ),
              originalHost,
            )
          }
          targets={targets}
          busy={busy}
          onSave={(host) => void save(host, false, originalHost ?? undefined)}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </SettingsSection>
  );
}

function DeviceHostList({
  environments,
  groups,
  compact = false,
  busy,
  onEdit,
  onRemove,
  checks,
  testConnection,
}: {
  environments: ReadonlyArray<DeviceHostEnvironment>;
  groups?: ReadonlyArray<DeviceHostGroup> | undefined;
  compact?: boolean;
  busy: boolean;
  onEdit: (host: SshDeviceHostConfig) => void;
  onRemove: (host: SshDeviceHostConfig) => void;
  checks: ReturnType<typeof useHostConnectionChecks>["checks"];
  testConnection: ReturnType<typeof useHostConnectionChecks>["testConnection"];
}) {
  const gt = useGT();
  const { environments: scopeEnvironments } = useSettingsScope();
  const environmentLabels = new Map(
    scopeEnvironments.map((environment) => [
      environment.environmentId,
      settingsScopeEnvironmentLabels(environment, scopeEnvironments),
    ]),
  );
  const environmentIds = environments.map(({ environmentId }) => environmentId);
  const results = useAtomValue(deviceHostStatesAtom(environmentIdsKey(environmentIds)));
  const states = new Map(
    environmentIds.map(
      (environmentId, index) =>
        [environmentId, AsyncResult.getOrElse(results[index]!, () => undefined)] as const,
    ),
  );
  const retry = useAtomCommand(deviceEnvironment.list);
  const [retrying, setRetrying] = useState<string | null>(null);
  const confirm = useInlineConfirm<string>();
  const retryHost = (environmentId: EnvironmentId, hostId: string, key = hostId) => {
    setRetrying(key);
    void retry({ environmentId, input: { retryHostId: hostId } }).finally(() => setRetrying(null));
  };
  const rows =
    groups ??
    environments.flatMap((environment) =>
      environment.hosts.map((host) => ({
        host,
        members: [{ environmentId: environment.environmentId, label: environment.label, host }],
      })),
    );
  return (
    <>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No device hosts.</T>
        </p>
      ) : null}
      {rows.map(({ host, members }) => {
        const hostChecks = checks[deviceHostConnectionKey(host)];
        const checkedMembers = scopeEnvironments.flatMap((environment) =>
          hostChecks?.[environment.environmentId] &&
          !members.some((member) => member.environmentId === environment.environmentId)
            ? [{ environmentId: environment.environmentId, label: environment.label, host }]
            : [],
        );
        const results = [...members, ...checkedMembers].map((member) => {
          const state = states.get(member.environmentId);
          const status = state?.hostStatuses[member.host.id];
          const check = hostChecks?.[member.environmentId];
          const summary = state?.hosts.find((value) => value.id === member.host.id);
          const label = environmentLabels.get(member.environmentId)?.primary ?? member.label;
          const address = environmentLabels.get(member.environmentId)?.secondary;
          const error =
            check?.status === "failed"
              ? check.error
              : check?.status === "local"
                ? undefined
                : status?.status === "failed"
                  ? status.detail
                  : undefined;
          return {
            ...member,
            label,
            address,
            name: [label, address].filter(Boolean).join(" · "),
            state,
            status,
            check,
            summary,
            error,
            versions: (
              <DeviceToolVersions
                owner={label}
                error={summary?.toolInspectionError}
                tools={summary?.tools ?? (check?.status === "connected" ? check.tools : undefined)}
              />
            ),
          };
        });
        const first = results[0];
        if (!first) return null;
        const { environmentId, status, check, summary, error } = first;
        const platforms =
          (check?.status === "connected" ? check.platforms : undefined) ?? summary?.platforms ?? [];
        const progress =
          check?.status === "pending"
            ? gt`Checking connection…`
            : status?.status === "installing"
              ? gt`Installing device support…`
              : status?.status === "starting"
                ? gt`Connecting…`
                : null;
        const failed = results.filter(
          (result) =>
            result.check?.status === "failed" ||
            (result.check?.status !== "local" && result.status?.status === "failed"),
        );
        const pending = results.some(
          (result) =>
            result.check?.status === "pending" ||
            result.status?.status === "installing" ||
            result.status?.status === "starting",
        );
        const ready = results.every(
          (result) =>
            result.check?.status === "connected" ||
            result.check?.status === "local" ||
            result.status?.status === "ready",
        );
        const retryable = results.filter(
          (result) =>
            result.status?.status === "failed" &&
            result.state?.supportsHostRetry &&
            result.state.hostStatus !== "disabled",
        );
        const canRetry = !compact && retryable.includes(first);
        const indicators = compact
          ? [
              {
                key: "connection",
                label: failed.length
                  ? gt`Connection failed`
                  : pending
                    ? gt`Checking connections`
                    : ready
                      ? gt`Connected`
                      : gt`Connection not checked`,
                warning: failed.length > 0,
                icon: failed.length ? (
                  <TriangleAlertIcon className="size-3.5" />
                ) : pending ? (
                  <Spinner size="xs" />
                ) : ready ? (
                  <CheckIcon className="size-3.5" />
                ) : (
                  <CircleIcon className="size-3.5" />
                ),
                detail: failed.length ? (
                  <div className="space-y-1">
                    {failed.map((result) => (
                      <p key={result.environmentId}>
                        {result.name}: {result.error || gt`Connection failed`}
                      </p>
                    ))}
                  </div>
                ) : pending ? (
                  gt`Checking connections…`
                ) : ready ? (
                  gt`Connected or available locally on each listed machine`
                ) : (
                  gt`Test the connection to check access from each machine`
                ),
              },
            ]
          : platforms.flatMap((platform) =>
              platform.available
                ? [
                    {
                      key: platform.platform,
                      label:
                        platform.platform === "ios" ? gt`iOS available` : gt`Android available`,
                      warning: false,
                      icon:
                        platform.platform === "ios" ? (
                          // The Apple mark is bottom-heavy; lift it so it does not dip under the label.
                          <AppleIcon className="size-3.5 -translate-y-px" />
                        ) : (
                          <AndroidIcon className="size-3.5" />
                        ),
                    },
                  ]
                : [],
            );
        return (
          <div
            key={host.id}
            className="flex flex-wrap items-center gap-2 border-t border-border/40 py-2.5 first:border-t-0"
          >
            <div className="min-w-0 flex-1 @max-[32rem]/settings-row:basis-full">
              <div className="flex min-w-0 items-center gap-2">
                <p className="text-sm font-medium wrap-anywhere">{host.label}</p>
                {indicators.map((indicator) => (
                  <Tooltip key={indicator.key}>
                    <TooltipTrigger
                      render={
                        <span
                          tabIndex={0}
                          role="img"
                          aria-label={indicator.label}
                          className={
                            indicator.warning
                              ? "shrink-0 text-warning"
                              : "shrink-0 text-muted-foreground"
                          }
                        />
                      }
                    >
                      {indicator.icon}
                    </TooltipTrigger>
                    <TooltipPopup>
                      {"detail" in indicator ? indicator.detail : indicator.label}
                    </TooltipPopup>
                  </Tooltip>
                ))}
              </div>
              <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                <span className="wrap-anywhere">{host.target}</span>
                {compact ? null : first.versions}
              </div>
              {results.flatMap((result) => {
                const incomplete = incompleteListings(result.status);
                if (incomplete.length === 0) return [];
                const incompleteMessage =
                  incomplete.length > 1
                    ? gt`The device list may be incomplete. Refresh devices to try again.`
                    : incomplete[0] === "ios"
                      ? gt`The iOS list may be incomplete. Refresh devices to try again.`
                      : gt`The Android list may be incomplete. Refresh devices to try again.`;
                return [
                  <p key={result.environmentId} role="status" className="mt-1 text-xs text-warning">
                    {compact ? `${result.label}: ` : ""}
                    {result.status?.detail ?? incompleteMessage}
                  </p>,
                ];
              })}
              {compact ? (
                <Collapsible>
                  <div className="min-w-0 text-xs [--inline-button-white-space:normal]">
                    <CollapsibleTrigger
                      aria-label={gt`${{ host: host.label }} machine details`}
                      render={<InlineButton tone="muted" />}
                    >
                      <span className="line-clamp-1 break-all text-left">
                        {summarizeLabels(results.map((result) => result.name))}
                      </span>
                      <ChevronDownIcon className="size-3 shrink-0" />
                    </CollapsibleTrigger>
                  </div>
                  <CollapsiblePanel>
                    <div className="mt-2 space-y-2">
                      {results.map((result) => (
                        <div key={result.environmentId} className="text-xs">
                          <p className="text-xs text-muted-foreground">{result.label}</p>
                          {result.address ? (
                            <p className="text-xs text-muted-foreground wrap-anywhere">
                              {result.address}
                            </p>
                          ) : null}
                          {result.error ? (
                            <p role="status" className="text-xs text-destructive wrap-anywhere">
                              {result.error}
                            </p>
                          ) : null}
                          {result.state ? (
                            <DeviceHostDiagnostics
                              hosts={[result.host]}
                              hostStatuses={result.state.hostStatuses}
                            />
                          ) : null}
                          {result.versions}
                          {result.check?.status === "local" ? (
                            <p className="text-xs text-muted-foreground">
                              <T>Already available locally</T>
                            </p>
                          ) : (
                            <DeviceHostAvailability
                              platforms={
                                (result.check?.status === "connected"
                                  ? result.check.platforms
                                  : result.summary?.platforms) ?? []
                              }
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </CollapsiblePanel>
                </Collapsible>
              ) : null}
              {!compact && check?.status === "local" ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  <T>Already available locally</T>
                </p>
              ) : null}
              {!compact && error ? (
                <div className="mt-1" role="status">
                  <details className="text-xs text-destructive">
                    <summary>
                      <T>Connection failed</T>
                    </summary>
                    <p className="mt-1 whitespace-pre-wrap break-words">{error}</p>
                  </details>
                </div>
              ) : null}
              {!compact
                ? results.map((result) =>
                    result.state ? (
                      <DeviceHostDiagnostics
                        key={result.environmentId}
                        className="mt-1"
                        hosts={[result.host]}
                        hostStatuses={result.state.hostStatuses}
                      />
                    ) : null,
                  )
                : null}
            </div>
            {!compact && progress ? (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                <Spinner size="xs" />
                {progress}
              </span>
            ) : null}
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    disabled={busy}
                    aria-label={host.label + " options"}
                  />
                }
              >
                <EllipsisVerticalIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => onEdit(host)}>
                  <T context="verb, menu item">Edit</T>
                </MenuItem>
                <MenuItem variant="destructive" {...confirm.bind(host.id, () => onRemove(host))}>
                  {confirm.armed === host.id ? gt`Confirm remove` : gt`Remove`}
                </MenuItem>
                {compact
                  ? retryable.map((result) => (
                      <MenuItem
                        key={result.environmentId}
                        disabled={retrying !== null}
                        onClick={() =>
                          retryHost(result.environmentId, result.host.id, result.environmentId)
                        }
                      >
                        {retrying === result.environmentId
                          ? gt`Retrying from ${{ environment: result.label }}`
                          : gt`Retry from ${{ environment: result.label }}`}
                        {result.address ? ` (${result.address})` : null}
                      </MenuItem>
                    ))
                  : null}
              </MenuPopup>
            </Menu>
            <Button
              size="sm"
              variant="outline"
              disabled={
                busy || (canRetry ? retrying !== null : compact ? pending : progress !== null)
              }
              onClick={() => {
                if (canRetry) retryHost(environmentId, host.id);
                else void testConnection(host);
              }}
            >
              {canRetry ? (retrying === host.id ? gt`Retrying…` : gt`Retry`) : gt`Test connection`}
            </Button>
          </div>
        );
      })}
    </>
  );
}

function summarizeLabels(labels: ReadonlyArray<string>) {
  return `${labels.slice(0, 2).join(", ")}${labels.length > 2 ? ` +${labels.length - 2}` : ""}`;
}
