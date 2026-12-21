import {
  managedCapabilityDenial,
  guestRelayUrls,
  type GuestShareAccess,
  type ServerConfig,
} from "@supaterm/contracts";
import { msg, part, plural } from "gt-i18n";

type GuestShareConfig =
  | {
      readonly settings: Pick<ServerConfig["settings"], "guestSharingEnabled">;
      readonly managedPolicy?: ServerConfig["managedPolicy"];
    }
  | undefined;

/**
 * The access levels a user may hand out on an environment, lowest first. Empty hides "Share
 * thread": the user may not create links there, its Guest links beta is off (Settings > Labs), or
 * its policy disallows remote clients, which a guest is. "Can send" also needs the right to run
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
  return mayOperate ? ["view", "suggest", "send"] : ["view", "suggest"];
}

export function canShareWithGuest(permitted: boolean, config: GuestShareConfig) {
  return guestShareLevels(permitted, false, config).length > 0;
}

/** What each access level lets guests do, as the owner reads it when sharing. */
export const GUEST_ACCESS_COPY = {
  view: {
    label: msg("Can view"),
    description: msg("They watch the thread but cannot send messages."),
  },
  suggest: {
    label: msg("Can suggest"),
    description: msg("Each message they send waits for you."),
  },
  send: {
    label: msg("Can send"),
    description: msg(
      "Their messages go straight to the agent. They can also stop it and answer its approvals and questions.",
    ),
  },
} as const satisfies Record<GuestShareAccess, unknown>;

export const GUEST_SEND_WARNING = msg(
  "Anyone who gets this link can run commands on your computer through the agent. After 24 hours it goes back to Can suggest.",
);

export const guestsHereLabel = (count: number) =>
  msg`${plural({ count }, { one: part`${{ count }} guest here`, other: part`${{ count }} guests here` })}`;

export function canShareOverRelay(config: ServerConfig | null | undefined) {
  return (
    config?.guestRelay !== undefined &&
    guestRelayUrls(config.settings, config.managedPolicy, config.guestRelay === "development")
      .length > 0
  );
}

export const GUEST_ROUTE_COPY = {
  relay: msg("Anyone with the link can join. The connection is end-to-end encrypted."),
  tailnet: msg("Anyone with the link on your Tailscale network can join."),
};

const PREVIEW_LINES = 12;
const PREVIEW_CHARS = 1_200;

/** The start of a waiting message too long to show whole, or null for one that fits. */
export function guestMessagePreview(text: string): string | null {
  const start = text
    .split("\n", PREVIEW_LINES + 1)
    .slice(0, PREVIEW_LINES)
    .join("\n")
    .slice(0, PREVIEW_CHARS);
  return start.length < text.length ? `${start}…` : null;
}
