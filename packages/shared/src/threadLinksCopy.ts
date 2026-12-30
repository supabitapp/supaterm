import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";

import {
  relabelThreadLinks as relabelThreadLinksWith,
  type ThreadLink,
  type ParsedThreadLinks,
} from "./threadLinks.ts";
import { msg, mSource } from "gt-i18n";
import type { M } from "gt-i18n";

/** @public */
export function unknownThreadLinkLabel(
  link: ThreadLink,
  messageEnvironmentId: EnvironmentId,
  resolve: M = mSource,
): string {
  return link.environmentId === null || link.environmentId === messageEnvironmentId
    ? resolve(msg("Thread no longer available"))
    : resolve(msg("Thread on another machine"));
}

/**
 * Writes each link with its thread's current title. A link `title` cannot resolve becomes plain
 * text, its written label or a neutral one, except a labeled v1 link, which may open elsewhere.
 */
export function relabelThreadLinks(
  markdown: string | ParsedThreadLinks,
  messageEnvironmentId: EnvironmentId,
  title: (ref: ScopedThreadRef, label: string | undefined) => string | undefined,
  resolve: M = mSource,
): string {
  return relabelThreadLinksWith(markdown, messageEnvironmentId, title, (link, environmentId) =>
    unknownThreadLinkLabel(link, environmentId, resolve),
  );
}
