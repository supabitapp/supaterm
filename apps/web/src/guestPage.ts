import { GUEST_PAGE_PATH } from "@supaterm/contracts";

/** Whether this is the page a guest link opens, in a browser with no Supaterm session. */
export function isGuestPage(): boolean {
  return window.location.pathname === GUEST_PAGE_PATH;
}
