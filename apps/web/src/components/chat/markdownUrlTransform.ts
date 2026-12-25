import { parseUrl } from "@supaterm/shared/url";
import { parseAssistantCitationHref } from "@supaterm/shared/assistantCitations";
import { parseComposerContextHref } from "@supaterm/shared/composerContextReferences";
import {
  isWindowsDrivePathHref,
  parseMarkdownSandboxFileLink,
} from "@supaterm/shared/markdownLinks";
import { parseThreadLinkHref } from "@supaterm/shared/threadLinks";

import { isLocalEditorFileHref, rewriteMarkdownFileUriHref } from "../../markdown-links";

// react-markdown's defaultUrlTransform: relative URLs, and absolute ones with a safe protocol.
const SAFE_PROTOCOL = /^(?:https?|ircs?|mailto|xmpp)$/i;
// remark-rehype also escapes the brackets delimiting an IPv6 host. Restore only those, not URL data.
const restoreIpv6Host = (href: string) => {
  const restored = href.replace(
    /^(https?:\/\/)%5B([\da-f:.]+)%5D(?=(?::\d+)?(?:[/?#]|$))/i,
    "$1[$2]",
  );
  return restored !== href && parseUrl(restored) ? restored : href;
};

function safeUrl(value: string): string {
  const colon = value.indexOf(":");
  const before = (character: string) => {
    const at = value.indexOf(character);
    return at !== -1 && colon > at;
  };
  return colon === -1 ||
    before("/") ||
    before("?") ||
    before("#") ||
    SAFE_PROTOCOL.test(value.slice(0, colon))
    ? value
    : "";
}

/** The URL ChatMarkdown may load or open for `href`, empty for an unsafe protocol. */
export function markdownUrlTransform(href: string) {
  if (parseAssistantCitationHref(href)) return href;
  if (parseComposerContextHref(href)) return href;
  if (parseThreadLinkHref(href)) return href;
  if (isWindowsDrivePathHref(href)) return href;
  if (isLocalEditorFileHref(href)) return href;
  if (parseMarkdownSandboxFileLink(href)) return href;
  return rewriteMarkdownFileUriHref(href) ?? safeUrl(restoreIpv6Host(href));
}
