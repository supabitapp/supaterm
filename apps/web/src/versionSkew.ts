import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type {
  ServerInstallation,
  ServerSelfUpdateCapability,
} from "@supaterm/contracts/environment";
import type { ManagedPolicySummary } from "@supaterm/contracts/managedPolicy";
import type { ServerConfig } from "@supaterm/contracts/server";
import { managedServerUpdateDenial } from "@supaterm/client-runtime/managed-policy";
import type { ServerUpdateState } from "@supaterm/client-runtime/state/server";
import { cliReleaseChannelOf } from "@supaterm/shared/cliRelease";
import { compareSemverVersions, parseSemver } from "@supaterm/shared/semver";
import * as Schema from "effect/Schema";

import { APP_VERSION } from "./branding";
import { getLocalStorageItem, setLocalStorageItem } from "./hooks/useLocalStorage";
import { msg, mSource } from "gt-react";
import { type MessageResolver } from "./i18n/messages";

export interface VersionMismatch {
  readonly clientVersion: string;
  readonly serverVersion: string;
  readonly hint: string;
}

const VERSION_MISMATCH_DISMISSALS_STORAGE_KEY = "supaterm:version-mismatch-dismissals:v1";

const dismissedServerUpdateFailures = new WeakSet<ServerUpdateState>();

export function isServerUpdateFailureDismissed(state: ServerUpdateState): boolean {
  return state.status === "failed" && dismissedServerUpdateFailures.has(state);
}

export function dismissServerUpdateFailure(state: ServerUpdateState): void {
  if (state.status === "failed") dismissedServerUpdateFailures.add(state);
}

const VersionMismatchDismissalsSchema = Schema.Struct({
  keys: Schema.Array(Schema.String),
});

type VersionMismatchDismissals = typeof VersionMismatchDismissalsSchema.Type;

function normalizeVersion(version: string | null | undefined): string | null {
  const trimmed = version?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function versionCore(version: string): string {
  return version.replace(/[-+].*$/, "");
}

export function resolveVersionMismatch(
  serverVersion: string | null | undefined,
  clientVersion: string = APP_VERSION,
  resolve: MessageResolver = mSource,
): VersionMismatch | null {
  const normalizedClientVersion = normalizeVersion(clientVersion);
  const normalizedServerVersion = normalizeVersion(serverVersion);
  if (!normalizedClientVersion || !normalizedServerVersion) {
    return null;
  }

  const clientCore = versionCore(normalizedClientVersion);
  const serverCore = versionCore(normalizedServerVersion);
  const compareNightlyBuilds =
    parseSemver(normalizedClientVersion)?.prerelease[0] === "nightly" &&
    parseSemver(normalizedServerVersion)?.prerelease[0] === "nightly";
  const serverIsBehind =
    parseSemver(clientCore) && parseSemver(serverCore)
      ? compareSemverVersions(
          compareNightlyBuilds ? normalizedServerVersion : serverCore,
          compareNightlyBuilds ? normalizedClientVersion : clientCore,
        ) < 0
      : normalizedServerVersion !== normalizedClientVersion;
  if (!serverIsBehind) {
    return null;
  }

  return {
    clientVersion: normalizedClientVersion,
    serverVersion: normalizedServerVersion,
    hint: resolve(
      msg("Version mismatch. Try syncing the client and server to the same Supaterm version."),
    ),
  };
}

export function resolveServerConfigVersionMismatch(
  serverConfig: Pick<ServerConfig, "environment"> | null | undefined,
): VersionMismatch | null {
  const mismatch = resolveVersionMismatch(serverConfig?.environment.serverVersion);
  if (
    mismatch === null ||
    !isServerUpdateChannelCompatible(
      mismatch.serverVersion,
      mismatch.clientVersion,
      resolveServerSelfUpdateCapability(serverConfig),
    )
  ) {
    return null;
  }
  return mismatch;
}

export function isServerUpdateChannelCompatible(
  serverVersion: string,
  targetVersion: string,
  selfUpdate: ServerSelfUpdateCapability | null,
): boolean {
  const serverChannel = cliReleaseChannelOf(serverVersion);
  // A desktop app installs its own track's newest release. Nightly builds run ahead of Stable, so a
  // Nightly host behind a Stable target has something newer; a Stable host may not.
  return (
    serverChannel === cliReleaseChannelOf(targetVersion) ||
    (selfUpdate === "desktop-managed" && serverChannel !== "stable")
  );
}

export function resolveServerSelfUpdateCapability(
  serverConfig: Pick<ServerConfig, "environment"> | null | undefined,
): ServerSelfUpdateCapability | null {
  return serverConfig?.environment.capabilities.serverSelfUpdate ?? null;
}

/** Why a server's policy refuses this update; a desktop app installs a version of its own choosing. */
export function serverUpdatePolicyDenial(
  policy: ManagedPolicySummary | undefined,
  selfUpdate: ServerSelfUpdateCapability | null,
  targetVersion: string,
  resolve: MessageResolver = mSource,
): string | undefined {
  return managedServerUpdateDenial(
    policy,
    selfUpdate === "desktop-managed" ? undefined : targetVersion,
    resolve,
  );
}

export function supportsDesktopAppUpdate(
  serverConfig: Pick<ServerConfig, "environment"> | null | undefined,
): boolean {
  return serverConfig?.environment.capabilities.desktopAppUpdate === true;
}

export function manualServerUpdateCommand(
  targetVersion: string,
  installation?: ServerInstallation,
): string {
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  if (installation?.kind === "npm-global") {
    return `npm install --global --prefix ${quote(installation.prefix)} supaterm@${targetVersion}`;
  }
  if (installation?.kind === "supaterm-launcher") {
    // An inherited SUPATERM_HOME would otherwise send the update to a home the launcher is not in.
    return `${quote(installation.launcher)} update --base-dir ${quote(installation.baseDir)} ${targetVersion}`;
  }
  const runner =
    installation?.kind === "pnpm-dlx" ? "pnpm dlx" : installation?.kind === "bunx" ? "bunx" : "npx";
  return `${runner} supaterm@${targetVersion}`;
}

export function buildVersionMismatchDismissalKey(
  environmentId: EnvironmentId,
  mismatch: Pick<VersionMismatch, "clientVersion" | "serverVersion">,
): string {
  return `${environmentId}:${mismatch.clientVersion}:${mismatch.serverVersion}`;
}

function readVersionMismatchDismissals(): VersionMismatchDismissals {
  try {
    return (
      getLocalStorageItem(
        VERSION_MISMATCH_DISMISSALS_STORAGE_KEY,
        VersionMismatchDismissalsSchema,
      ) ?? { keys: [] }
    );
  } catch (error) {
    console.error("Could not read version-mismatch dismissals.", error);
    return { keys: [] };
  }
}

function writeVersionMismatchDismissals(document: VersionMismatchDismissals): void {
  try {
    setLocalStorageItem(
      VERSION_MISMATCH_DISMISSALS_STORAGE_KEY,
      document,
      VersionMismatchDismissalsSchema,
    );
  } catch (error) {
    console.error("Could not persist version-mismatch dismissals.", error);
  }
}

export function isVersionMismatchDismissed(dismissalKey: string | null | undefined): boolean {
  if (!dismissalKey) {
    return false;
  }
  return readVersionMismatchDismissals().keys.includes(dismissalKey);
}

export function dismissVersionMismatch(dismissalKey: string | null | undefined): void {
  if (!dismissalKey) {
    return;
  }
  const document = readVersionMismatchDismissals();
  if (document.keys.includes(dismissalKey)) {
    return;
  }
  writeVersionMismatchDismissals({
    keys: [...document.keys, dismissalKey],
  });
}
