import {
  DIRECT_LINK_PAIRING,
  type LinkIntermediary,
  type LinkPairingRoute,
  peerLinkHealth,
  peerLinkHealthText,
} from "@supaterm/client-runtime/state/peerLinks";
import type { AuthMcpClientAccess } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { PeerLinkSummary } from "@supaterm/contracts/peerLink";
import type * as DateTime from "effect/DateTime";
import type { MessageResolver } from "~/i18n/messages";
import { msg } from "gt-react";

export const LINK_OFF = "off";
export type LinkChoice = AuthMcpClientAccess | typeof LINK_OFF;

/** One source machine's row in a target's Permissions: what it shows and what it allows. */
export interface LinkPermissionRow {
  /** The picker's value, or null while the source's links are not known. */
  readonly value: LinkChoice | null;
  readonly note: string | null;
  /** Where a new link's pairing code comes from, or null while this app cannot grant one. */
  readonly grant: LinkPairingRoute | null;
  readonly canForget: boolean;
  /** An unexpired link exists, so picking another level replaces it. */
  readonly linked: boolean;
  /** An expired link is still saved on the source; it reads as Off, so only Forget removes it. */
  readonly expired: boolean;
  /** The link stopped working, so linking again at the same level repairs it. */
  readonly canRelink: boolean;
}

const UNKNOWN = {
  value: null,
  grant: null,
  canForget: false,
  linked: false,
  expired: false,
  canRelink: false,
} as const;

export function linkPermissionRow(
  input: {
    readonly links: ReadonlyArray<PeerLinkSummary> | null;
    readonly listError: string | null;
    readonly sourceId: EnvironmentId;
    readonly targetId: EnvironmentId;
    readonly now: DateTime.Utc;
    readonly canLink: boolean;
    readonly canUnlink: boolean;
    readonly mayMint: boolean;
    readonly connected: boolean;
    readonly reachable: boolean;
    readonly sourceLabel: string;
    readonly targetLabel: string;
    /** The machines that can get a pairing code from the target for this app. */
    readonly intermediaries: ReadonlyArray<LinkIntermediary>;
  },
  resolve: MessageResolver,
): LinkPermissionRow {
  // A stale list could hide a link, so nothing changes until the source answers.
  if (input.listError !== null) {
    return {
      ...UNKNOWN,
      note: resolve(
        msg`Could not read ${{ source: input.sourceLabel }}'s links: ${{ error: input.listError }}`,
      ),
    };
  }
  if (input.links === null) return { ...UNKNOWN, note: null };
  const current = input.links.find((link) => link.environmentId === input.targetId) ?? null;
  const health = current === null ? null : peerLinkHealth(current, input.now);
  const live = current !== null && health?.kind !== "expired";
  const mintBlocker = !input.connected
    ? resolve(msg`Connect to ${{ target: input.targetLabel }} to change this.`)
    : !input.mayMint
      ? resolve(msg`This app may not grant access on ${{ target: input.targetLabel }}.`)
      : null;
  const intermediary = input.intermediaries.find(
    ({ environmentId }) => environmentId !== input.sourceId,
  );
  const route: LinkPairingRoute | null =
    mintBlocker === null
      ? DIRECT_LINK_PAIRING
      : intermediary === undefined
        ? null
        : { _tag: "Through", intermediary };
  const blocker = !input.canLink
    ? resolve(msg`This app may not change links on ${{ source: input.sourceLabel }}.`)
    : route === null
      ? mintBlocker
      : !input.reachable
        ? resolve(
            msg`To set access, add an address other machines can use to reach ${{ target: input.targetLabel }}.`,
          )
        : null;
  const grant = blocker === null ? route : null;
  const healthNote =
    health === null || (health.kind === "reachable" && health.expiresInDays === null)
      ? null
      : peerLinkHealthText(health, resolve);
  const routeNote =
    grant?._tag === "Through"
      ? resolve(
          msg`${{ intermediary: grant.intermediary.label }} links to ${{ target: input.targetLabel }} at full access, so it gets the pairing code.`,
        )
      : null;
  return {
    value: live ? current.access : LINK_OFF,
    note: blocker ?? healthNote ?? routeNote,
    grant,
    canForget: current !== null && input.canUnlink,
    linked: live,
    expired: current !== null && !live,
    canRelink: grant !== null && live && health?.kind === "failing",
  };
}
