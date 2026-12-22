import {
  guestShareAccess,
  managedCapabilityDenial,
  type GuestShareAccess,
  type GuestShareVia,
  type ServerConfig,
  type ThreadGuestShare,
} from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-i18n";

type GuestShareConfig =
  | {
      readonly environment: {
        readonly capabilities: Pick<
          ServerConfig["environment"]["capabilities"],
          "guestLinksForMany"
        >;
      };
      readonly settings: Pick<ServerConfig["settings"], "guestSharingEnabled">;
      readonly managedPolicy?: ServerConfig["managedPolicy"];
      readonly directEndpoints?: ServerConfig["directEndpoints"];
    }
  | undefined;

/**
 * The access levels a user may hand out on an environment, lowest first. Empty hides "Share
 * thread". "Can edit" also needs the right to run the thread.
 */
export function guestShareLevels(
  permitted: boolean,
  mayOperate: boolean,
  config: GuestShareConfig,
): ReadonlyArray<GuestShareAccess> {
  if (
    !permitted ||
    config?.environment.capabilities.guestLinksForMany !== true ||
    config.settings.guestSharingEnabled !== true ||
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

export interface GuestSharePick {
  readonly access?: GuestShareAccess;
  readonly via?: GuestShareVia;
}

/**
 * What the share dialog has selected: the owner's picks, over the live link's own settings.
 * `replaces` is whether creating a link with them ends the live one instead of returning it.
 */
export function resolveGuestShareChoice(input: {
  /** The thread's link, or null once it ended or expired. */
  readonly share: ThreadGuestShare | null;
  readonly picked: GuestSharePick;
  readonly levels: ReadonlyArray<GuestShareAccess>;
  readonly vias: ReadonlyArray<GuestShareVia>;
}): { readonly access: GuestShareAccess; readonly via: GuestShareVia; readonly replaces: boolean } {
  const { share, picked, levels, vias } = input;
  const liveAccess = guestShareAccess(share);
  const liveVia = share === null ? undefined : (share.via ?? "tailscale");
  const wantedAccess = picked.access ?? liveAccess;
  const wantedVia = picked.via ?? liveVia;
  // A link another user made can hold more than this one may hand out.
  const access = levels.includes(wantedAccess) ? wantedAccess : "view";
  const via =
    wantedVia !== undefined && vias.includes(wantedVia) ? wantedVia : (vias[0] ?? "relay");
  return { access, via, replaces: share !== null && (access !== liveAccess || via !== liveVia) };
}

/**
 * Whether a link just created still works, by the thread the client has. That thread can be from
 * before the link, as the reply to creating it can arrive first.
 */
export const isCreatedGuestShareLive = (
  created: Pick<ThreadGuestShare, "id" | "createdAt">,
  share: ThreadGuestShare | null,
  threadUpdatedAt: DateTime.Utc | null,
) =>
  threadUpdatedAt === null ||
  share?.id === created.id ||
  DateTime.toEpochMillis(threadUpdatedAt) < Date.parse(created.createdAt);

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
