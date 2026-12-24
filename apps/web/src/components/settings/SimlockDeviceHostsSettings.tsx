import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { SimlockDeviceHostConfig } from "@supaterm/contracts/device";
import { EllipsisVerticalIcon, PlusIcon } from "@supaterm/icons";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { useInlineConfirm } from "../../hooks/useInlineConfirm";
import { cn, randomUUID } from "../../lib/utils";
import { deviceHostStatesAtom } from "../../state/device";
import { environmentIdsKey } from "../../state/environmentAtomList";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { AndroidIcon, AppleIcon } from "../Icons";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { useSettingsScope } from "./SettingsScopeContext";
import { SimlockDeviceHostEditor } from "./SimlockDeviceHostEditor";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import {
  newSimlockDeviceHost,
  simlockHostStanding,
  simlockLeaseLimits,
  type SimlockHostMember,
  type SimlockHostPatch,
  type SimlockPlatformReport,
} from "./simlockDeviceHostsSettings.logic";
import { useManagedSettingDenial } from "./useScopedSettings";

export function SimlockDeviceHostsSettings() {
  const gt = useGT();
  const resolve = useMessages();
  const { scope, connectedEnvironments } = useSettingsScope();
  const environments = connectedEnvironments.flatMap((environment) =>
    environment.serverConfig?.environment.capabilities.simlockDeviceHosts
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
  const managedReason = useManagedSettingDenial(["simlockDeviceHosts"]);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const confirm = useInlineConfirm<string>();
  const [editing, setEditing] = useState<{ host: SimlockDeviceHostConfig; isNew: boolean } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  if (environments.length === 0) return null;
  const canEdit =
    scope.kind !== "project" &&
    scope.kind !== "checkout" &&
    writable.size === environments.length &&
    managedReason === undefined;
  const disabled = !canEdit || busy;
  const rows = new Map<string, { host: SimlockDeviceHostConfig; members: SimlockHostMember[] }>();
  environments.forEach((environment, index) => {
    const member = {
      environmentId: environment.environmentId,
      label: environment.label,
      state: AsyncResult.getOrElse(states[index]!, () => undefined),
    };
    for (const host of environment.hosts) {
      const row = rows.get(host.id);
      if (row) row.members.push(member);
      else rows.set(host.id, { host, members: [member] });
    }
  });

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

  const empty = rows.size === 0;
  return (
    <SettingsSection title={gt`Simlock pool`}>
      <SettingsRow
        id="simlock-device-hosts"
        title={empty ? gt`No Simlock hosts` : gt`Simlock hosts`}
        description={gt`Borrow simulators, emulators, and physical devices from a Simlock gateway.`}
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
        {empty ? null : (
          <ul className="divide-y divide-border/40 pt-1 pb-2">
            {Array.from(rows.values(), ({ host, members }) => (
              <SimlockHostRow
                key={host.id}
                host={host}
                members={members}
                everywhere={members.length === environments.length}
              >
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        size="icon-sm"
                        variant="ghost-muted"
                        disabled={disabled}
                        aria-label={gt`${{ host: host.label }} options`}
                      />
                    }
                  >
                    <EllipsisVerticalIcon />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    <MenuItem onClick={() => setEditing({ host, isNew: false })}>
                      <T context="verb, menu item">Edit</T>
                    </MenuItem>
                    <MenuItem variant="destructive" {...confirm.bind(host.id, () => remove(host))}>
                      {confirm.armed === host.id ? gt`Confirm remove` : gt`Remove`}
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              </SimlockHostRow>
            ))}
          </ul>
        )}
      </SettingsRow>
      {editing && canEdit ? (
        <SimlockDeviceHostEditor
          key={`${editing.host.id}:${ids}`}
          host={editing.host}
          isNew={editing.isNew}
          removed={!editing.isNew && !rows.has(editing.host.id)}
          environments={environments}
          busy={busy}
          onSave={(patches) => void write(patches, gt`Simlock host not saved everywhere`)}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </SettingsSection>
  );
}

const PLATFORM_MARKS = {
  ios: { name: "iOS", Icon: AppleIcon, className: "size-3.5 -translate-y-px" },
  android: { name: "Android", Icon: AndroidIcon, className: "size-3.5" },
};

function SimlockHostRow({
  host,
  members,
  everywhere,
  children,
}: {
  host: SimlockDeviceHostConfig;
  members: ReadonlyArray<SimlockHostMember>;
  everywhere: boolean;
  children: ReactNode;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { platforms, connecting, problems } = simlockHostStanding(host.id, members);
  return (
    <li className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-start gap-2">
          <p className="text-sm font-medium wrap-anywhere">{host.label}</p>
          <div className="flex h-5 shrink-0 items-center gap-2">
            {platforms.map(({ platform, reports }) => (
              <SimlockPlatformMark
                key={platform}
                platform={platform}
                reports={reports}
                complete={reports.length === members.length}
              />
            ))}
            {connecting ? <Spinner size="xs" tone="muted" aria-label={gt`Connecting…`} /> : null}
          </div>
        </div>
        <p className="text-xs text-muted-foreground wrap-anywhere">
          {host.gatewayUrl.replace(/^https:\/\//, "")} · {simlockLeaseLimits(host, resolve)}
        </p>
        {everywhere ? null : (
          <p className="text-xs text-muted-foreground wrap-anywhere">
            {gt`Only on ${{ environments: members.map(({ label }) => label).join(", ") }}`}
          </p>
        )}
        {problems.map(({ environmentId, label, tone, detail }) => (
          <p
            key={environmentId}
            role="status"
            className={cn(
              "mt-1 text-xs whitespace-pre-line wrap-anywhere",
              tone === "error" ? "text-destructive-foreground" : "text-warning-foreground",
            )}
          >
            {members.length > 1 ? `${label}: ` : ""}
            {detail ?? gt`Connection failed`}
          </p>
        ))}
      </div>
      {children}
    </li>
  );
}

function SimlockPlatformMark({
  platform,
  reports,
  complete,
}: {
  platform: keyof typeof PLATFORM_MARKS;
  reports: ReadonlyArray<SimlockPlatformReport>;
  complete: boolean;
}) {
  const gt = useGT();
  const { name, Icon, className } = PLATFORM_MARKS[platform];
  const available = gt`${{ platform: name }} available`;
  const unavailable = gt`${{ platform: name }} unavailable`;
  const describe = (report: SimlockPlatformReport) =>
    report.available ? available : (report.reason ?? unavailable);
  const anyAvailable = reports.some((report) => report.available);
  const [description, ...differing] = new Set(reports.map(describe));
  return (
    <SharedTooltipTrigger
      label={
        complete && differing.length === 0
          ? description
          : reports.map((report) => `${report.label}: ${describe(report)}`).join("\n")
      }
      className="whitespace-pre-line"
      render={
        <span
          tabIndex={0}
          role="img"
          aria-label={anyAvailable ? available : unavailable}
          className={cn(
            "shrink-0",
            anyAvailable ? "text-muted-foreground" : "text-muted-foreground/40",
          )}
        />
      }
    >
      <Icon className={className} />
    </SharedTooltipTrigger>
  );
}
