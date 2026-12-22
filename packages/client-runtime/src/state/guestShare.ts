import {
  guestShareAccess,
  guestShareDuration,
  isManagedSettingPath,
  managedCapabilityDenial,
  type GuestShareAccess,
  type GuestShareDuration,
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
          "guestLinksForMany" | "guestLinkDurations"
        >;
      };
      readonly settings: Pick<
        ServerConfig["settings"],
        "guestSharingEnabled" | "publicRelayEnabled"
      >;
      readonly managedPolicy?: ServerConfig["managedPolicy"];
    }
  | undefined;

/**
 * The access levels a user may hand out on an environment, lowest first. Empty hides "Open on
 * another device". "View and control" also needs the right to run the thread.
 */
export function guestShareLevels(
  permitted: boolean,
  mayOperate: boolean,
  config: GuestShareConfig,
): ReadonlyArray<GuestShareAccess> {
  if (
    !permitted ||
    config?.environment.capabilities.guestLinksForMany !== true ||
    guestLinkPause(config) !== null
  ) {
    return [];
  }
  return mayOperate ? ["view", "send"] : ["view"];
}

export function canShareWithGuest(permitted: boolean, config: GuestShareConfig) {
  return guestShareLevels(permitted, false, config).length > 0;
}

/** Why a thread's link does not work now, though it comes back once this changes. */
export function guestLinkPause(config: GuestShareConfig) {
  if (config === undefined) return null;
  if (
    managedCapabilityDenial(config.managedPolicy, "remoteClients") !== undefined ||
    managedCapabilityDenial(config.managedPolicy, "relay") !== undefined ||
    (!config.settings.guestSharingEnabled &&
      isManagedSettingPath(config.managedPolicy, "guestSharingEnabled")) ||
    (!config.settings.publicRelayEnabled &&
      isManagedSettingPath(config.managedPolicy, "publicRelayEnabled"))
  ) {
    return msg("Your organization turned links off.");
  }
  if (!config.settings.guestSharingEnabled) {
    return msg("Turn on Open on another device in Settings > Labs to resume it.");
  }
  if (!config.settings.publicRelayEnabled) {
    return msg("Turn on Encrypted Relay in Settings > Sharing & access to resume it.");
  }
  return null;
}

/**
 * What the share dialog has selected: the owner's picks, over the live link's own.
 * `replaces` is whether creating a link with it ends the live one instead of returning it.
 */
export function resolveGuestShareChoice(input: {
  /** The thread's link, or null once it ended or expired. */
  readonly share: ThreadGuestShare | null;
  readonly picked: GuestShareAccess | null;
  readonly pickedDuration: GuestShareDuration | null;
  readonly levels: ReadonlyArray<GuestShareAccess>;
}): {
  readonly access: GuestShareAccess;
  readonly duration: GuestShareDuration;
  readonly replaces: boolean;
} {
  const { share, picked, pickedDuration, levels } = input;
  const liveDuration = share === null ? "day" : guestShareDuration(share);
  const duration = pickedDuration ?? liveDuration;
  const live = guestShareAccess(share);
  const wanted = picked ?? live;
  // A link another user made can hold more than this one may hand out.
  const access = levels.includes(wanted) ? wanted : "view";
  return {
    access,
    duration,
    replaces: share !== null && (access !== live || duration !== liveDuration),
  };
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
    label: msg("View only"),
    description: msg("Follow the thread live. Nothing can be sent."),
  },
  send: {
    label: msg("View and control"),
    description: msg("Send messages, stop the agent and answer its approvals and questions."),
  },
} as const satisfies Record<GuestShareAccess, unknown>;

export const GUEST_DURATIONS = [
  "hour",
  "day",
  "week",
] as const satisfies ReadonlyArray<GuestShareDuration>;
export const GUEST_DURATION_COPY = {
  hour: msg("1 hour"),
  day: msg("24 hours"),
  week: msg("7 days"),
} as const satisfies Record<GuestShareDuration, unknown>;

/** What an edit link hands out on a thread whose agent runs commands without asking. */
export const GUEST_FULL_ACCESS_WARNING = msg(
  "This thread has Full access. Anyone who has this link can have the agent run commands on your computer.",
);
