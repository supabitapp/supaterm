import { ASSISTANT_CITATION_MAX_COMMENT_LENGTH, type AssistantCitation } from "@supaterm/contracts";
import { withAssistantCitationComment } from "@supaterm/shared/assistantCitations";
import { msg } from "gt-react-native";

import type { AnnotationRejection } from "../state/annotationDrafts";
import { m } from "../i18n/messages";
import { rootNavigationRef, whenRootNavigationReady } from "../lib/rootNavigation";

export interface AssistantAnnotationRequest {
  readonly id: number;
  readonly citation: AssistantCitation;
  readonly mode: "add" | "edit";
  /** Returns why the annotated quote cannot be kept, or null once it is. */
  readonly save: (citation: AssistantCitation) => AnnotationRejection | null;
}

let pending: AssistantAnnotationRequest | null = null;
let nextRequestId = 0;

export function promptAssistantAnnotation(
  citation: AssistantCitation,
  mode: AssistantAnnotationRequest["mode"],
  save: AssistantAnnotationRequest["save"],
): void {
  const request = { id: ++nextRequestId, citation, mode, save };
  pending = request;
  whenRootNavigationReady(() =>
    rootNavigationRef.navigate("AssistantAnnotation", { requestId: request.id }),
  );
}

export function assistantAnnotationRequest(id: number): AssistantAnnotationRequest | null {
  return pending?.id === id ? pending : null;
}

export function submitAssistantAnnotation(
  request: AssistantAnnotationRequest,
  comment: string,
): AnnotationRejection | null {
  if (comment.trim().length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH) {
    return {
      title: m(msg("Comment is too long")),
      message: m(
        msg`Comments can contain up to ${{ count: ASSISTANT_CITATION_MAX_COMMENT_LENGTH.toLocaleString() }} characters.`,
      ),
      retryable: true,
    };
  }
  const rejection = request.save(withAssistantCitationComment(request.citation, comment));
  if (rejection === null && pending === request) pending = null;
  return rejection;
}
