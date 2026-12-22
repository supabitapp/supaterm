import {
  guestShareAccess,
  managedCapabilityDenial,
  type GuestShareAccess,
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
    config.settings.guestSharingEnabled !== true ||
    managedCapabilityDenial(config.managedPolicy, "remoteClients") !== undefined ||
    managedCapabilityDenial(config.managedPolicy, "relay") !== undefined
  ) {
    return [];
  }
  return mayOperate ? ["view", "send"] : ["view"];
}

export function canShareWithGuest(permitted: boolean, config: GuestShareConfig) {
  return guestShareLevels(permitted, false, config).length > 0;
}

/**
 * What the share dialog has selected: the owner's pick, over the live link's own access.
 * `replaces` is whether creating a link with it ends the live one instead of returning it.
 */
export function resolveGuestShareChoice(input: {
  /** The thread's link, or null once it ended or expired. */
  readonly share: ThreadGuestShare | null;
  readonly picked: GuestShareAccess | null;
  readonly levels: ReadonlyArray<GuestShareAccess>;
}): { readonly access: GuestShareAccess; readonly replaces: boolean } {
  const { share, picked, levels } = input;
  const live = guestShareAccess(share);
  const wanted = picked ?? live;
  // A link another user made can hold more than this one may hand out.
  const access = levels.includes(wanted) ? wanted : "view";
  return { access, replaces: share !== null && access !== live };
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

/** What an edit link hands out on a thread whose agent runs commands without asking. */
export const GUEST_FULL_ACCESS_WARNING = msg(
  "This thread has Full access. Anyone who has this link can have the agent run commands on your computer.",
);
