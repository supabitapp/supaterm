import type { RelayPairingWords } from "@supaterm/contracts";
import { buildPairingUrl, type PairingRouteHints } from "@supaterm/shared/remote";
import { isLoopbackHostname } from "../../environments/primary/target";

/** What a host hands to a new device: a link or code to send it, or words to read to it. */
export type PairingShare =
  | ReturnType<typeof resolvePairingShareValue>
  | {
      readonly kind: "words";
      readonly value: string;
      readonly expiresAt: RelayPairingWords["expiresAt"];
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
    kind: "link" as const,
    qrShareable: !isLoopbackHostname(endpoint.hostname),
  };
}
