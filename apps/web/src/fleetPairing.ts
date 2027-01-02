import { resolveRemotePairingTarget } from "@supaterm/shared/remote";

const FLEET_PAIRING_KEY = "supaterm:fleet-pairing";

/**
 * A browser that opens a computer's own page signs in there with a cookie, which spends the
 * invitation. What it was for outlasts the reload, so the app can join the fleet once connected.
 */
export function rememberFleetPairing(pairingUrl: string): void {
  try {
    if (resolveRemotePairingTarget({ pairingUrl }).fleet?.kind !== "app") return;
    window.sessionStorage.setItem(FLEET_PAIRING_KEY, "1");
  } catch {
    // Without storage the browser stays paired with this computer, and Settings can still add it.
  }
}

export function hasFleetPairing(): boolean {
  try {
    return window.sessionStorage.getItem(FLEET_PAIRING_KEY) !== null;
  } catch {
    return false;
  }
}

/** True once. */
export function takeFleetPairing(): boolean {
  if (!hasFleetPairing()) return false;
  window.sessionStorage.removeItem(FLEET_PAIRING_KEY);
  return true;
}
