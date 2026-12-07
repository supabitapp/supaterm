const PULL_REQUEST_GENERATED_ID_PREFIXES = [
  "pull-request-context",
  "pull-request-finding",
  "pull-request-guide-stop",
  "pr-comment",
  "pr-reference",
] as const;

const PULL_REQUEST_USER_SELECTION_ID_PREFIX = "pull-request-selection";

function hasProducerIdPrefix(id: string, prefix: string): boolean {
  return id.startsWith(`${prefix}:`) || id.startsWith(`${prefix}-`);
}

/**
 * Whether a review comment's text was typed by the user rather than generated from PR metadata,
 * a review guide stop, or an imported PR review comment.
 */
export function isUserAuthoredReviewComment(comment: {
  readonly id?: string | undefined;
  readonly contextId?: string | undefined;
  readonly sectionId: string;
  readonly diff: string;
  readonly pullRequest?: unknown;
}): boolean {
  if (comment.pullRequest !== undefined) return false;
  if (!comment.sectionId.startsWith("pull-request:")) return true;
  const rawId = comment.id ?? comment.contextId ?? "";
  const normalizedId = rawId.startsWith("review-comment_")
    ? rawId.slice("review-comment_".length)
    : rawId;
  if (
    PULL_REQUEST_GENERATED_ID_PREFIXES.some((prefix) => hasProducerIdPrefix(normalizedId, prefix))
  ) {
    return false;
  }
  if (hasProducerIdPrefix(normalizedId, PULL_REQUEST_USER_SELECTION_ID_PREFIX)) {
    return true;
  }
  return comment.diff.trim().length > 0;
}
