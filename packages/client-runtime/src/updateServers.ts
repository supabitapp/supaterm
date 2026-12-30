import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ExecutionEnvironmentCapabilities } from "@supaterm/contracts/environment";
import type { ServerConfig } from "@supaterm/contracts/server";
import { shortReleaseVersion } from "@supaterm/shared/cliRelease";
import { compareSemverVersions } from "@supaterm/shared/semver";
import { mSource, msg, part, plural, type M } from "gt-i18n";

import { managedServerUpdateDenial } from "./managedPolicy.ts";
import type { EnvironmentPresentation } from "./connection/presentation.ts";
import { refusedUpdateReason, type ServerUpdateState } from "./state/server.ts";

interface ManagedConfig {
  readonly managedPolicy?: ServerConfig["managedPolicy"];
  readonly refusedUpdates?: NonNullable<ServerConfig["refusedUpdates"]>;
}

export interface UpdatableMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly serverConfig:
    | ({ readonly environment: ServerConfig["environment"] } & ManagedConfig)
    | null;
  readonly connected: boolean;
  readonly connectionError?: string | null;
  readonly turnedOff?: boolean;
  readonly canMaintain: boolean;
  readonly updateState: ServerUpdateState;
}

export function updatableMachine(
  { entry, connection, serverConfig }: EnvironmentPresentation,
  state: Pick<UpdatableMachine, "canMaintain" | "updateState">,
): UpdatableMachine {
  return {
    environmentId: entry.target.environmentId,
    label: entry.target.label,
    serverConfig,
    connected: entry.enabled && connection.phase === "connected",
    turnedOff: !entry.enabled,
    ...state,
  };
}

export const UPDATE_ON_THAT_MACHINE = msg("update Supaterm on that machine");

export function machineUnavailableReason(
  machine: UpdatableMachine,
  resolve: M = mSource,
): string | null {
  if (machine.turnedOff === true) {
    return resolve(
      msg({ context: "why a server update was skipped: its saved connection is off" })`turned off`,
    );
  }
  if (!machine.connected) return machine.connectionError ?? resolve(msg("not connected"));
  if (machine.serverConfig === null)
    return resolve(
      msg({
        context: "why a server update was skipped: its settings have not arrived yet",
      })`still loading`,
    );
  if (!machine.canMaintain) return resolve(msg("no permission"));
  if (machine.updateState.status === "running") return resolve(msg("already updating"));
  return null;
}

export function serverUpdateSkipReason(
  machine: UpdatableMachine,
  targetVersion: string,
  resolve: M = mSource,
): string | null {
  const config = machine.serverConfig;
  const unavailable = machineUnavailableReason(machine, resolve);
  if (config === null || unavailable !== null) return unavailable ?? resolve(msg("not connected"));
  const { serverSelfUpdate, desktopAppUpdate } = config.environment.capabilities;
  const denial = managedServerUpdateDenial(
    config.managedPolicy,
    serverSelfUpdate === "desktop-managed" ? undefined : targetVersion,
    resolve,
  );
  if (denial !== undefined) return denial;
  if (serverSelfUpdate === undefined) return resolve(msg("needs a manual update"));
  return serverSelfUpdate === "desktop-managed" && desktopAppUpdate !== true
    ? resolve(UPDATE_ON_THAT_MACHINE)
    : null;
}

export const supportsServerUpdate = ({
  serverSelfUpdate,
  desktopAppUpdate,
}: Pick<ExecutionEnvironmentCapabilities, "serverSelfUpdate" | "desktopAppUpdate">): boolean =>
  serverSelfUpdate !== undefined &&
  (serverSelfUpdate !== "desktop-managed" || desktopAppUpdate === true);

export interface ServerUpdatePlanEntry {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly targetVersion: string;
}

export interface ServerUpdateIssue {
  readonly label: string;
  readonly reason: string;
}

export interface UpdateServersResult {
  readonly updated: number;
  readonly issues: ReadonlyArray<ServerUpdateIssue>;
}

interface FindUpdateSteps {
  readonly findUpdate: (version: string) => Promise<string | null>;
  readonly errorText: (error: unknown) => string;
}

export async function findServerUpdates(
  machines: ReadonlyArray<UpdatableMachine>,
  steps: FindUpdateSteps,
  resolve: M = mSource,
): Promise<{
  readonly plan: ReadonlyArray<ServerUpdatePlanEntry>;
  readonly issues: ReadonlyArray<ServerUpdateIssue>;
}> {
  const issues: ServerUpdateIssue[] = [];
  const plan: ServerUpdatePlanEntry[] = [];
  const lookups = new Map<string, Promise<string | null>>();
  await Promise.all(
    machines.map(async (machine) => {
      const version = machine.serverConfig?.environment.serverVersion;
      if (!machine.connected || version === undefined) return;
      const lookup = lookups.get(version) ?? steps.findUpdate(version);
      lookups.set(version, lookup);
      const { environmentId, label } = machine;
      try {
        const targetVersion = await lookup;
        if (targetVersion === null) return;
        const reason =
          serverUpdateSkipReason(machine, targetVersion, resolve) ??
          refusedUpdateReason(machine.serverConfig, targetVersion);
        if (reason === null) plan.push({ environmentId, label, targetVersion });
        else issues.push({ label, reason });
      } catch (error) {
        issues.push({ label, reason: steps.errorText(error) });
      }
    }),
  );
  return { plan, issues };
}

export const serverUpdatesKey = (machines: ReadonlyArray<UpdatableMachine>): string =>
  JSON.stringify(
    machines.flatMap(({ environmentId, connected, canMaintain, serverConfig, updateState }) =>
      connected && serverConfig !== null
        ? [
            [
              environmentId,
              serverConfig.environment.serverVersion,
              serverConfig.environment.capabilities.serverSelfUpdate,
              serverConfig.environment.capabilities.desktopAppUpdate,
              canMaintain,
              updateState.status === "running",
              serverConfig.refusedUpdates ?? null,
              serverConfig.managedPolicy ?? null,
            ],
          ]
        : [],
    ),
  );

export function serverUpdatesText(
  plan: ReadonlyArray<ServerUpdatePlanEntry>,
  resolve: M = mSource,
): { readonly title: string; readonly line: string | null } | null {
  const [first] = plan;
  if (first === undefined) return null;
  const count = plan.length;
  return {
    title: resolve(
      msg`${plural(
        { count },
        {
          one: part`${{ count }} machine can update`,
          other: part`${{ count }} machines can update`,
        },
      )}`,
    ),
    line: plan.every(({ targetVersion }) => targetVersion === first.targetVersion)
      ? resolve(msg`To ${{ version: shortReleaseVersion(first.targetVersion) }}`)
      : null,
  };
}

export async function updateServers(
  machines: ReadonlyArray<UpdatableMachine>,
  steps: FindUpdateSteps & {
    readonly confirm: (servers: ReadonlyArray<ServerUpdatePlanEntry>) => Promise<boolean>;
    readonly runningVersion: (environmentId: EnvironmentId) => string | undefined;
    readonly update: (server: ServerUpdatePlanEntry) => Promise<string | null>;
  },
  resolve: M = mSource,
): Promise<UpdateServersResult | null> {
  const found = await findServerUpdates(machines, steps, resolve);
  const { plan } = found;
  const issues = [...found.issues];
  if (plan.length === 0) return { updated: 0, issues };
  if (!(await steps.confirm(plan))) return null;
  const due = plan.filter(({ environmentId, targetVersion }) => {
    const running = steps.runningVersion(environmentId);
    return running === undefined || compareSemverVersions(running, targetVersion) < 0;
  });
  const failures = await Promise.all(due.map((server) => steps.update(server)));
  failures.forEach((reason, index) => {
    if (reason !== null) issues.push({ label: due[index]!.label, reason });
  });
  return { updated: failures.filter((reason) => reason === null).length, issues };
}

export function updateServersResultText(
  { updated, issues }: UpdateServersResult,
  resolve: M = mSource,
): { readonly summary: string | null; readonly problem: string | null; readonly details: string } {
  const count = issues.length;
  return {
    summary:
      updated > 0
        ? resolve(
            msg`${plural(
              { count: updated },
              {
                one: part`Updated ${{ count: updated }} server.`,
                other: part`Updated ${{ count: updated }} servers.`,
              },
            )}`,
          )
        : count === 0
          ? resolve(msg("Connected servers are up to date."))
          : null,
    problem:
      count === 0
        ? null
        : count === 1
          ? resolve(msg`${{ environment: issues[0]!.label }} was not updated`)
          : resolve(
              msg`${plural(
                { count },
                {
                  one: part`${{ count }} server was not updated`,
                  other: part`${{ count }} servers were not updated`,
                },
              )}`,
            ),
    details: issues.map(({ label, reason }) => `${label}: ${reason}`).join("\n"),
  };
}
