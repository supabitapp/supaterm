import type { AuthMcpClientAccess } from "@supaterm/contracts/auth";
import type { PeerLinkCreateInput, PeerLinkSummary } from "@supaterm/contracts/peerLink";
import { mSource, msg, type M } from "gt-i18n";

import { linkBatchFailureLabel, linkFailure } from "./linkBatch.ts";
import { ANOTHER_ADDRESS, machineLinkInput, type LinkableMachine } from "./linkRequest.ts";

export interface LinkDraft {
  readonly choice: string | null;
  readonly address: string;
  readonly access: AuthMcpClientAccess;
  readonly renews?: Pick<PeerLinkSummary, "environmentId" | "label" | "urls" | "irohRelayUrls">;
}

export const EMPTY_LINK_DRAFT: LinkDraft = {
  choice: null,
  address: "",
  access: "approval-required",
};

export function linkFormTarget<Machine extends LinkableMachine>(
  machines: ReadonlyArray<Machine>,
  draft: Pick<LinkDraft, "choice" | "address">,
) {
  const selected = draft.choice ?? (machines.length === 0 ? ANOTHER_ADDRESS : null);
  const machine = machines.find((candidate) => candidate.environmentId === selected) ?? null;
  const needsAddress = selected !== null && (machine === null || machine.urls.length === 0);
  return {
    selected,
    machine,
    needsAddress,
    key: `${selected ?? ""}\n${needsAddress ? draft.address.trim() : ""}`,
  };
}

export function linkFormInput(
  { machine, needsAddress }: Pick<ReturnType<typeof linkFormTarget>, "machine" | "needsAddress">,
  draft: Pick<LinkDraft, "address" | "access" | "renews">,
  pairingCode: string,
): PeerLinkCreateInput | null {
  const address = draft.address.trim();
  const renews = machine === null && draft.renews?.urls[0] === address ? draft.renews : null;
  const known = machine !== null && !needsAddress ? machine : renews;
  const code = pairingCode.trim();
  if (!code) return null;
  if (known) return machineLinkInput(known, code, draft.access);
  return address ? { url: address, pairingCode: code, access: draft.access } : null;
}

export function linkFailureMessage(failure: unknown, resolve: M = mSource): string {
  const { failure: kind, detail } = linkFailure(failure);
  return detail ?? linkBatchFailureLabel(kind, resolve);
}

export function linkableMachineStatus(
  machine: Pick<LinkableMachine, "linked" | "connected">,
  resolve: M = mSource,
): string | null {
  if (machine.linked) return resolve(msg("Linked"));
  if (machine.connected) return null;
  return resolve(msg("Not connected"));
}

export function renewLinkDraft(
  link: Pick<PeerLinkSummary, "environmentId" | "label" | "urls" | "access" | "irohRelayUrls">,
  known: boolean,
): LinkDraft {
  return known
    ? { choice: link.environmentId, address: "", access: link.access }
    : {
        choice: ANOTHER_ADDRESS,
        address: link.urls[0] ?? "",
        access: link.access,
        renews: {
          environmentId: link.environmentId,
          label: link.label,
          urls: link.urls,
          ...(link.irohRelayUrls === undefined ? {} : { irohRelayUrls: link.irohRelayUrls }),
        },
      };
}
