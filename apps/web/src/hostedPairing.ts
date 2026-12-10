import { readHostedPairingRequest as readSharedHostedPairingRequest } from "@supaterm/shared/remote";
import type { HostedPairingRequest as SharedHostedPairingRequest } from "@supaterm/shared/remote";

export interface HostedPairingRequest extends SharedHostedPairingRequest {
  readonly pairingUrl: string;
}

export function readHostedPairingRequest(url: URL = new URL(window.location.href)) {
  const request = readSharedHostedPairingRequest(url);
  return request === null
    ? null
    : ({
        ...request,
        pairingUrl: url.toString(),
      } satisfies HostedPairingRequest);
}

export function hasHostedPairingRequest(url: URL = new URL(window.location.href)): boolean {
  return readHostedPairingRequest(url) !== null;
}
