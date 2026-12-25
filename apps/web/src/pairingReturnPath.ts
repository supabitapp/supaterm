const PAIRING_RETURN_PATH_KEY = "supaterm:pairing-return-path";

/** A path on this origin: `//host` and absolute URLs would leave it. */
export function isSameOriginPath(path: string): boolean {
  return /^\/(?![/\\])/.test(path);
}

/** Kept for the tab, so it survives the reload that follows pairing. */
export function rememberPairingReturnPath(path: string): void {
  if (!isSameOriginPath(path) || path === "/") return;
  try {
    window.sessionStorage.setItem(PAIRING_RETURN_PATH_KEY, path);
  } catch {
    // Private browsing may refuse storage; pairing then lands on the home screen.
  }
}

export function takePairingReturnPath(): string {
  try {
    const path = window.sessionStorage.getItem(PAIRING_RETURN_PATH_KEY);
    window.sessionStorage.removeItem(PAIRING_RETURN_PATH_KEY);
    return path !== null && isSameOriginPath(path) ? path : "/";
  } catch {
    return "/";
  }
}
