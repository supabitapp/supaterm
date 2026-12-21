/** The page a guest link opens. It shows one shared thread to a browser with no Supaterm session. */
export const GUEST_PAGE_PATH = "/guest";

export function isGuestPage(): boolean {
  return (
    window.location.pathname === GUEST_PAGE_PATH ||
    document.documentElement.hasAttribute("data-guest-viewer")
  );
}
