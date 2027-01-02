import { toAsciiDigits } from "@supaterm/client-runtime/ascii-digits";
import { pausedTailscaleHttpsTailnet } from "@supaterm/client-runtime/environment-access";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import type { TimestampFormat } from "@supaterm/contracts/settings";

import { ipcErrorMessage } from "../../lib/ipcError";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import type { ServerAuthPolicy } from "@supaterm/contracts/auth";
import type {
  DesktopBridge,
  DesktopSshEnvironmentTarget,
  DesktopUpdateState,
  DesktopWslState,
} from "@supaterm/contracts/ipc";
import type { AdvertisedEndpoint } from "@supaterm/contracts/remoteAccess";
import type { ServerDirectEndpoint } from "@supaterm/contracts/server";

import {
  getDesktopUpdateDownloadedVersion,
  resolveDesktopUpdateButtonAction,
} from "../desktopUpdate.logic";
import { msg, mSource } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

type WslEnableBridge = Pick<DesktopBridge, "setWslBackendEnabled" | "setWslDistro" | "setWslOnly">;

/**
 * The row follows the saved Serve flag rather than probe health so a failed
 * probe or a stopped Tailscale never hides the way to turn Serve off.
 */
export function resolveTailscaleHttpsRow(
  input: {
    readonly endpoint: AdvertisedEndpoint | null;
    readonly serveEnabled: boolean;
    readonly error?: string | null;
  },
  resolve: MessageResolver = mSource,
) {
  const { endpoint, serveEnabled, error } = input;
  const pausedFor = serveEnabled ? pausedTailscaleHttpsTailnet(endpoint) : null;
  if (pausedFor !== null) {
    return {
      description: resolve(
        msg`Paused. Turns back on when Tailscale is on ${{ tailnet: pausedFor }}.`,
      ),
      status: null,
    };
  }
  return {
    description:
      serveEnabled && endpoint
        ? endpoint.httpBaseUrl
        : resolve(msg("Use Tailscale Serve to expose this backend through a MagicDNS HTTPS URL.")),
    status:
      serveEnabled && (error || endpoint?.status !== "available")
        ? (error ??
          resolve(
            msg(
              "Tailscale HTTPS is unavailable. Check that Tailscale is running and its command works, then restart Supaterm.",
            ),
          ))
        : null,
  };
}

export function resolveTailscaleServeBaseUrl(
  endpoint: Pick<AdvertisedEndpoint, "httpBaseUrl"> | null,
  port: number,
  isPortValid: boolean,
): string | null {
  if (!endpoint || !isPortValid) return null;
  try {
    const url = new URL(endpoint.httpBaseUrl);
    url.port = String(port);
    return url.toString().replace(/\/$/u, "");
  } catch {
    return endpoint.httpBaseUrl;
  }
}

export function isWslSettingsRowVisible(input: {
  readonly state: DesktopWslState | null;
  readonly error: string | null;
}): boolean {
  const { state, error } = input;
  return state
    ? state.available || state.enabled || state.wslOnly || state.managedPolicyReason !== undefined
    : error !== null;
}

/**
 * The desktop bundles its server, so a pending app update is the only way it falls behind.
 * Pending states follow the sidebar update control's action so the two never disagree, and a
 * recheck keeps a downloaded update's label. `state` is null outside the desktop app.
 */
export function resolveLocalVersionStatusLabel(
  state: DesktopUpdateState | null,
  resolve: MessageResolver = mSource,
): string {
  if (!state) return resolve(msg("Up to date"));
  if (state.status === "downloading") {
    return state.availableVersion
      ? resolve(msg`Downloading update ${{ version: state.availableVersion }}`)
      : resolve(msg("Downloading update"));
  }
  const action = resolveDesktopUpdateButtonAction(state);
  if (
    action === "install" ||
    state.status === "downloaded" ||
    (state.status === "checking" && state.downloadedVersion !== null)
  ) {
    const version = getDesktopUpdateDownloadedVersion(state);
    return version
      ? resolve(msg`Update ${{ version }} downloaded`)
      : resolve(msg("Update downloaded"));
  }
  if (action === "download" || state.status === "manual") {
    return state.availableVersion
      ? resolve(msg`Update ${{ version: state.availableVersion }} available`)
      : resolve(msg("Update available"));
  }
  if (state.status === "error") {
    return state.errorContext === "check"
      ? resolve(msg("Could not check for updates"))
      : resolve(msg("Update failed"));
  }
  return resolve(msg("Up to date"));
}

export async function applyWslEnableSelection(input: {
  readonly bridge: WslEnableBridge;
  readonly mode: "both" | "wsl-only";
  readonly nextDistro: string | null;
  readonly persistedDistro: string | null;
}): Promise<DesktopWslState> {
  const { bridge, mode, nextDistro, persistedDistro } = input;

  // Stage every preference before enabling. The desktop only relaunches for
  // mode/distro changes while WSL is active, so the final enable observes the
  // complete selection and is the only call that may relaunch.
  await bridge.setWslOnly(mode === "wsl-only");
  if (persistedDistro !== nextDistro) {
    await bridge.setWslDistro(nextDistro);
  }
  return await bridge.setWslBackendEnabled(true);
}

export function formatAccessTimestamp(value: string, timestampFormat: TimestampFormat): string {
  return formatDateTimeTimestamp(value, timestampFormat) || value;
}

function decodeSshUriUsername(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseManualDesktopSshTarget(input: {
  readonly host: string;
  readonly username: string;
  readonly port: string;
}): DesktopSshEnvironmentTarget {
  const rawHost = input.host.trim();
  if (rawHost.length === 0) {
    throw new Error("SSH host or alias is required.");
  }

  // `ssh` also accepts its URI form, ssh://[user@]host[:port][/], with a percent-encoded user.
  const sshUri = /^ssh:\/\/(.*?)\/?$/iu.exec(rawHost);
  let hostname = sshUri ? sshUri[1]! : rawHost;
  let username = input.username.trim() || null;
  let port: number | null = null;

  const atIndex = hostname.lastIndexOf("@");
  if (atIndex > 0) {
    const inlineUsername = hostname.slice(0, atIndex).trim();
    hostname = hostname.slice(atIndex + 1).trim();
    if (!username && inlineUsername.length > 0) {
      username = sshUri ? decodeSshUriUsername(inlineUsername) : inlineUsername;
    }
  }

  hostname = hostname.replace(/:[\d\u0660-\u0669\u06f0-\u06f9]+$/u, toAsciiDigits);
  const bracketedHostMatch = /^\[([^\]]+)\](?::(\d+))?$/u.exec(hostname);
  if (bracketedHostMatch) {
    hostname = bracketedHostMatch[1]!.trim();
    if (bracketedHostMatch[2]) {
      port = Number.parseInt(bracketedHostMatch[2], 10);
    }
  } else {
    const colonSegments = hostname.split(":");
    if (colonSegments.length === 2 && /^\d+$/u.test(colonSegments[1] ?? "")) {
      hostname = colonSegments[0]!.trim();
      port = Number.parseInt(colonSegments[1]!, 10);
    }
  }

  const rawPort = toAsciiDigits(input.port.trim());
  if (rawPort.length > 0) {
    port = /^\d+$/u.test(rawPort) ? Number.parseInt(rawPort, 10) : Number.NaN;
  }

  if (hostname.length === 0) {
    throw new Error("SSH host or alias is required.");
  }

  if (port !== null && (!Number.isInteger(port) || port <= 0 || port > 65_535)) {
    throw new Error("SSH port must be between 1 and 65535.");
  }

  return {
    alias: hostname,
    hostname,
    username,
    port,
  };
}

export function formatDesktopSshConnectionError(
  error: unknown,
  resolve: MessageResolver = mSource,
): string {
  const fallback = resolve(msg("Failed to connect SSH host."));
  const rawMessage =
    error instanceof Error ? (thrownErrorMessage(error, resolve) ?? error.message) : fallback;
  return ipcErrorMessage(rawMessage).trim() || fallback;
}

/** A loopback server advertises a direct endpoint only once its Tailscale Serve URL answers. */
export function isServerNetworkAccessible(input: {
  readonly authPolicy: ServerAuthPolicy | null;
  readonly directEndpoints: ReadonlyArray<ServerDirectEndpoint> | undefined;
}): boolean {
  if (input.authPolicy === "remote-reachable") return true;
  return input.authPolicy === "loopback-browser" && (input.directEndpoints?.length ?? 0) > 0;
}
