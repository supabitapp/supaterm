import {
  managedCapabilityDenial,
  type GuestShareAccess,
  type GuestShareVia,
  type ServerConfig,
  type ThreadGuestShare,
} from "@supaterm/contracts";
import { msg } from "gt-i18n";

type GuestShareConfig =
  | {
      readonly settings: Pick<ServerConfig["settings"], "guestSharingEnabled">;
      readonly managedPolicy?: ServerConfig["managedPolicy"];
      readonly directEndpoints?: ServerConfig["directEndpoints"];
    }
  | undefined;

/**
 * The access levels a user may hand out on an environment, lowest first. Empty hides "Share
 * thread": the user may not create links there, its Guest links beta is off (Settings > Labs), or
 * its policy disallows remote clients, which a guest is. "Can edit" also needs the right to run
 * the thread.
 */
export function guestShareLevels(
  permitted: boolean,
  mayOperate: boolean,
  config: GuestShareConfig,
): ReadonlyArray<GuestShareAccess> {
  if (
    !permitted ||
    config?.settings.guestSharingEnabled !== true ||
    managedCapabilityDenial(config.managedPolicy, "remoteClients") !== undefined
  ) {
    return [];
  }
  return mayOperate ? ["view", "send"] : ["view"];
}

export function canShareWithGuest(permitted: boolean, config: GuestShareConfig) {
  return guestShareLevels(permitted, false, config).length > 0;
}

/** The ways guests can reach this environment, the default first. */
export function guestShareVias(config: GuestShareConfig): ReadonlyArray<GuestShareVia> {
  const tailscale = config?.directEndpoints?.some(({ httpBaseUrl }) =>
    httpBaseUrl.startsWith("https://"),
  );
  if (managedCapabilityDenial(config?.managedPolicy, "relay") !== undefined) return ["tailscale"];
  return tailscale ? ["relay", "tailscale"] : ["relay"];
}

/** How a live link's guests reach it. */
export const guestShareVia = (share: Pick<ThreadGuestShare, "host">): GuestShareVia =>
  share.host.endsWith(".ts.net") || /\.ts\.net:\d+$/.test(share.host) ? "tailscale" : "relay";

/** What each access level lets guests do, as the owner reads it when sharing. */
export const GUEST_ACCESS_COPY = {
  view: {
    label: msg("Can view"),
    description: msg("Follow the thread live. They cannot send anything."),
  },
  send: {
    label: msg("Can edit"),
    description: msg("Send messages, stop the agent and answer its approvals and questions."),
  },
} as const satisfies Record<GuestShareAccess, unknown>;

/** How guests reach the thread, as the owner picks it when sharing. */
export const GUEST_VIA_COPY = {
  relay: {
    label: msg("Anyone with the link"),
    description: msg("Opens in any browser through the Encrypted Relay."),
  },
  tailscale: {
    label: msg("People on your tailnet"),
    description: msg("Opens your Tailscale HTTPS address. Nothing passes through a relay."),
  },
} as const satisfies Record<GuestShareVia, unknown>;

/** What an edit link hands out on a thread whose agent runs commands without asking. */
export const GUEST_FULL_ACCESS_WARNING = msg(
  "This thread has Full access. Anyone with an edit link can have the agent run commands on your computer.",
);
