import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  PROMPT_LINK_ORIGIN,
  readThreadLinkWebOrigin,
  threadWebUrl,
} from "@supaterm/shared/promptLinks";
import { parseThreadLinkHref } from "@supaterm/shared/threadLinks";

import type { ConnectionCatalogEntry } from "./connection/catalog.ts";
import { connectionRoutes, routeHttpBaseUrl } from "./connection/routes.ts";

/**
 * The thread a web address names when it sits on a saved route of the very environment it names.
 * Any site can have a two-segment path, so the address and the environment must both be ours.
 */
export function savedThreadWebLinkRef(
  href: string,
  entries: Iterable<readonly [EnvironmentId, ConnectionCatalogEntry]>,
): ScopedThreadRef | null {
  for (const [environmentId, entry] of entries) {
    const origins = connectionRoutes(entry).flatMap((route) => routeHttpBaseUrl(route) ?? []);
    const link = parseThreadLinkHref(href, origins);
    if (link?.environmentId === environmentId) return { environmentId, threadId: link.threadId };
  }
  return null;
}

/**
 * Where a link says its thread can be read in a browser, for a client that lacks the environment.
 * Anyone may have written the address, so it is only ever shown and opened, never connected to.
 */
export function threadLinkWebFallback(input: {
  readonly webOrigin: string | null | undefined;
  readonly environmentId: string;
  readonly threadId: string;
  readonly ownOrigin?: string | null | undefined;
}): { readonly origin: string; readonly url: string } | null {
  const origin = readThreadLinkWebOrigin(input.webOrigin);
  if (origin === null || origin === PROMPT_LINK_ORIGIN || origin === input.ownOrigin) return null;
  return { origin, url: threadWebUrl(origin, input.environmentId, input.threadId) };
}
