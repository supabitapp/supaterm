import type { ComposerContextClipboardFragment } from "@supaterm/contracts/composerContextClipboard";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ThreadPullRequestLink } from "@supaterm/contracts/threadPullRequest";
import {
  formatComposerContextReference,
  threadContextRecord,
} from "@supaterm/shared/composerContextReferences";

import { resolveThreadCurrentPullRequestLink } from "./threadPullRequests.ts";
import { msg, mSource } from "gt-i18n";
import type { M } from "gt-i18n";

export interface ThreadReferenceCopyTarget {
  readonly kind: "pull-request" | "thread";
  /** The plain text: a PR URL, or a thread chip's reference link. */
  readonly value: string;
  /** What a toast or palette row shows for the copy. */
  readonly description: string;
  /** Supaterm's clipboard format, which pastes a thread back into a composer as a chip. */
  readonly fragment?: ComposerContextClipboardFragment;
  readonly clipboardTarget: string;
  readonly successTitle: string;
  readonly failureTitle: string;
}

/** A thread chip pastes into any composer whose agent reads that thread's machine. */
export function threadChipCopyTarget(
  threadRef: ScopedThreadRef,
  title: string,
  resolve: M = mSource,
): ThreadReferenceCopyTarget {
  const record = threadContextRecord(threadRef, title);
  return {
    kind: "thread",
    value: formatComposerContextReference(record),
    description: record.title,
    fragment: { version: 1, source: { environmentId: threadRef.environmentId }, records: [record] },
    clipboardTarget: "thread",
    successTitle: resolve(msg("Thread copied")),
    failureTitle: resolve(msg("Failed to copy thread")),
  };
}

export function resolveThreadReferenceCopyTarget(
  input: {
    readonly threadRef: ScopedThreadRef;
    readonly title: string;
    /** Undefined means no PR panel; null means its URL is not available yet. */
    readonly openPanelPullRequestUrl?: string | null | undefined;
    readonly pullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
    readonly linkedPullRequestUrl?: string | null;
  },
  resolve: M = mSource,
): ThreadReferenceCopyTarget | null {
  if (input.openPanelPullRequestUrl === null) return null;
  const pullRequestUrl =
    input.openPanelPullRequestUrl ??
    resolveThreadCurrentPullRequestLink(input.pullRequests ?? [])?.url ??
    input.linkedPullRequestUrl;
  return pullRequestUrl
    ? {
        kind: "pull-request",
        value: pullRequestUrl,
        description: pullRequestUrl,
        clipboardTarget: "pull request link",
        successTitle: resolve(msg("PR link copied")),
        failureTitle: resolve(msg("Failed to copy PR link")),
      }
    : threadChipCopyTarget(input.threadRef, input.title, resolve);
}
