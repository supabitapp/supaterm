import { faviconUrlForOrigin } from "@supaterm/shared/favicon";
import { CircleIcon, GlobeIcon } from "@supaterm/icons";
import { Children, memo, useState, type ReactNode } from "react";

import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";

import { useAtomValue } from "@effect/atom-react";
import { observedIssueAtom } from "@supaterm/client-runtime/state/issues";
import type { EnvironmentId, ThreadIssueKey } from "@supaterm/contracts";
import { issueStatePresentation } from "../issue/issuePresentation";
import { useMessages } from "gt-react";
import { type InlinePullRequestTarget, useInlinePullRequestState } from "../../state/pullRequests";
import { PULL_REQUEST_STATE_PRESENTATION, PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { cn } from "../../lib/utils";
import { sourceControlIcon } from "../../sourceControlPresentation";

// Inline-level and selectable: triple-click selection stops at block-level and select-none boxes.
const MARKDOWN_LINK_FAVICON_CLASS_NAME = "inline-block size-[14px] [vertical-align:-0.125em]";

const failedFaviconHosts = new Set<string>();

function sourceControlHostIcon(host: string): ReactNode {
  const definition = sourceControlClients.findByPublicDomain(host);
  if (definition === undefined) return null;
  const Icon = sourceControlIcon(definition);
  return <Icon className={MARKDOWN_LINK_FAVICON_CLASS_NAME} />;
}

const MarkdownLinkFavicon = memo(function MarkdownLinkFavicon({ host }: { host: string }) {
  const [failedHost, setFailedHost] = useState<string | null>(null);
  const brandIcon = sourceControlHostIcon(host);
  const faviconUrl = brandIcon ? null : faviconUrlForOrigin(`https://${host}`);
  return (
    <span className="ms-[0.25em] me-[0.2em]" aria-hidden>
      {brandIcon ? (
        brandIcon
      ) : faviconUrl === null || failedHost === host || failedFaviconHosts.has(host) ? (
        <GlobeIcon className={MARKDOWN_LINK_FAVICON_CLASS_NAME} />
      ) : (
        <img
          src={faviconUrl}
          alt=""
          loading="lazy"
          draggable={false}
          className={cn(MARKDOWN_LINK_FAVICON_CLASS_NAME, "rounded-sm")}
          onError={() => {
            failedFaviconHosts.add(host);
            setFailedHost(host);
          }}
        />
      )}
    </span>
  );
});

function leadingExternalLinkTextLength(text: string): number {
  const protocol = /^(?:https?:\/\/)/i.exec(text)?.[0];
  if (protocol) return protocol.length;
  // A whole code point, so a surrogate pair is not split across elements.
  return Array.from(text.slice(0, 2))[0]?.length ?? 0;
}

// Keep short labels such as PR numbers intact in narrow table columns.
function breakableExternalLinkText(text: string): ReactNode[] {
  return Array.from(text.matchAll(/\s+|\S+/g), ({ 0: word, index: start }) =>
    word.length <= 16 ? (
      word
    ) : (
      <span key={start} className="[overflow-wrap:anywhere]">
        {word}
      </span>
    ),
  );
}

const statusClass = "me-1 inline-block size-4 align-text-bottom";
const unknownClass = `${statusClass} text-muted-foreground`;
type InlineIssueTarget = { environmentId: EnvironmentId; input: ThreadIssueKey };

function MarkdownIssueIcon({
  target,
  ambiguous,
  href,
}: {
  target: InlineIssueTarget;
  ambiguous: boolean;
  href: string;
}) {
  const issue = useAtomValue(observedIssueAtom(target.environmentId, target.input, href));
  if (!issue) return ambiguous ? null : <CircleIcon aria-hidden className={unknownClass} />;
  const { Icon, toneClassName, label } = issueStatePresentation(issue.state);
  return <Icon role="img" aria-label={label} className={cn(statusClass, toneClassName)} />;
}

function MarkdownPullRequestIcon({
  target,
  fallback,
}: {
  target: InlinePullRequestTarget;
  fallback: ReactNode;
}) {
  const state = useInlinePullRequestState(target);
  const messages = useMessages();
  if (!state) return fallback;
  const { Icon, toneClassName, label } = PULL_REQUEST_STATE_PRESENTATION[state];
  return (
    <Icon role="img" aria-label={messages(label)} className={cn(statusClass, toneClassName)} />
  );
}

export function markdownLinkIcon({
  host,
  href,
  environmentId,
  ambiguous,
  isPullRequest,
  pullRequest,
  issue,
}: {
  host: string;
  href: string;
  environmentId: EnvironmentId | null;
  ambiguous: boolean;
  isPullRequest: boolean;
  pullRequest: InlinePullRequestTarget | null;
  issue: ThreadIssueKey | undefined;
}) {
  let fallback: ReactNode = null;
  if (issue && environmentId) {
    fallback = (
      <MarkdownIssueIcon
        target={{ environmentId, input: issue }}
        href={href}
        ambiguous={ambiguous}
      />
    );
  } else if (!ambiguous) {
    if (isPullRequest)
      fallback = <PullRequestGlyph.pullRequest aria-hidden className={unknownClass} />;
    else if (issue) fallback = <CircleIcon aria-hidden className={unknownClass} />;
    else fallback = <MarkdownLinkFavicon host={host} />;
  }
  return pullRequest ? (
    <MarkdownPullRequestIcon target={pullRequest} fallback={fallback} />
  ) : (
    fallback
  );
}

export function MarkdownExternalLinkContent({
  icon,
  plainText,
  children,
}: {
  icon: ReactNode;
  plainText: string | null;
  children: ReactNode;
}) {
  if (plainText) {
    const leadingLength = leadingExternalLinkTextLength(plainText);
    return (
      <>
        <span className="whitespace-nowrap">
          {icon}
          {plainText.slice(0, leadingLength)}
        </span>
        {breakableExternalLinkText(plainText.slice(leadingLength))}
      </>
    );
  }

  const childNodes = Children.toArray(children);
  const firstChild = childNodes[0];

  if (typeof firstChild === "string" && firstChild.length > 0) {
    const leadingLength = leadingExternalLinkTextLength(firstChild);
    return (
      <>
        <span className="whitespace-nowrap">
          {icon}
          {firstChild.slice(0, leadingLength)}
        </span>
        {breakableExternalLinkText(firstChild.slice(leadingLength))}
        {childNodes.slice(1)}
      </>
    );
  }

  return (
    <>
      <span className="[overflow-wrap:anywhere]">
        {icon}
        {firstChild}
      </span>
      {childNodes.slice(1)}
    </>
  );
}
