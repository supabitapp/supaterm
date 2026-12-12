import type {
  AuthPairingCredentialResult,
  RelayConnectionInfo,
  RelayPairingWords,
} from "@supaterm/contracts";
import { parseRelayAddress } from "@supaterm/shared/relay/protocol";
import { buildPairingUrl, type PairingRouteHints } from "@supaterm/shared/remote";
import { isLoopbackHostname } from "../../environments/primary/target";

export type DeviceInvitation =
  | RelayPairingWords
  | (AuthPairingCredentialResult & { readonly relay?: RelayConnectionInfo });

export type PairingShare =
  | ReturnType<typeof resolvePairingShareValue>
  | {
      readonly kind: "words";
      readonly value: string;
      readonly qrUrl: string | undefined;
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
