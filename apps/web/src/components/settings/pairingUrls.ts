import type {
  AuthPairingCredentialResult,
  RelayConnectionInfo,
  RelayHostStatus,
  RelayPairingWords,
} from "@supaterm/contracts";
import { parseRelayAddress } from "@supaterm/shared/relay/protocol";
import {
  buildPairingUrl,
  resolveRemotePairingTarget,
  type PairingRouteHints,
} from "@supaterm/shared/remote";
import { isLoopbackHostname } from "../../environments/primary/target";

export type DeviceInvitation = AuthPairingCredentialResult &
  (
    | { readonly kind: "words"; readonly words: string; readonly qrUrl: string }
    | { readonly kind: "credential"; readonly relay?: RelayConnectionInfo }
  );

export function pairingMode(enabled: boolean, status: RelayHostStatus | null) {
  if (!enabled) return "direct";
  return status?.state === "registered" && !status.irohRelayUrls ? "relay" : "words";
}

export type PairingMode = ReturnType<typeof pairingMode>;

export function invitationFromWords(offer: RelayPairingWords): DeviceInvitation | null {
  if (!offer.pairingUrl) return null;
  const { credential } = resolveRemotePairingTarget({ pairingUrl: offer.pairingUrl });
  return { ...offer, kind: "words", credential, qrUrl: offer.pairingUrl };
}

export type PairingShare =
  | ReturnType<typeof resolvePairingShareValue>
  | {
      readonly kind: "words";
      readonly value: string;
      readonly qrUrl: string;
    };

export function resolvePairingShareValue(
  credential: string,
  endpointUrl: string | null | undefined,
  hints: PairingRouteHints = {},
) {
  if (!endpointUrl) return { value: credential, kind: "code" as const, qrShareable: false };
  const endpoint = new URL(endpointUrl);
  if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:")
    return { value: credential, kind: "code" as const, qrShareable: false };
  return {
    value: buildPairingUrl(endpointUrl, credential, hints),
    kind: parseRelayAddress(endpoint.origin) ? ("relay" as const) : ("link" as const),
    qrShareable: !isLoopbackHostname(endpoint.hostname),
  };
}
