import {
  ASSISTANT_CITATION_MAX_COMMENT_LENGTH,
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
} from "@supaterm/contracts/assistantCitations";
import {
  type EnvironmentId,
  type ThreadId,
  type TurnItemId,
  MessageId,
} from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { StackActions } from "@react-navigation/native";
import { withAssistantCitationComment } from "@supaterm/shared/assistantCitations";
import { getMessages, msg, mSource, type M } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { assistantCitationFromSelection } from "../../lib/assistantAnnotation";
import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import type { MarkdownTextSelection } from "../../native/SelectableMarkdownText.types";
import {
  addDraftQuote,
  replaceDraftQuote,
  type AnnotationRejection,
} from "../../state/annotationDrafts";

export type AssistantAnnotation =
  | {
      readonly kind: "add";
      readonly draftKey: string;
      readonly citation: AssistantCitation;
    }
  | {
      readonly kind: "edit";
      readonly draftKey: string;
      readonly citation: AssistantCitation;
      readonly token: { readonly source: string; readonly start: number; readonly end: number };
      /** The thread the draft is for; null for a new one. */
      readonly threadRef: ScopedThreadRef | null;
    };

export function openAssistantAnnotation(annotation: AssistantAnnotation): void {
  whenRootNavigationReady(() =>
    rootNavigationRef.dispatch(StackActions.push("AssistantAnnotation", annotation)),
  );
}

/** Returns why the annotated quote cannot be kept, or null once it is. */
export function saveAssistantAnnotation(
  annotation: AssistantAnnotation,
  comment: string,
  m: M = mSource,
  locale?: string,
): AnnotationRejection | null {
  if (comment.trim().length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH) {
    return {
      title: m(msg("Comment is too long")),
      message: m(
        msg`Comments can contain up to ${{ count: ASSISTANT_CITATION_MAX_COMMENT_LENGTH.toLocaleString(locale) }} characters.`,
      ),
      retryable: true,
    };
  }
  const citation = withAssistantCitationComment(annotation.citation, comment);
  return annotation.kind === "edit"
    ? replaceDraftQuote(annotation.draftKey, annotation.token, citation, m)
    : addDraftQuote(annotation.draftKey, citation, m);
}

export function annotateAssistantText(input: {
  readonly source: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
  };
  readonly draftKey: string;
  readonly selection: MarkdownTextSelection;
  readonly locale?: string;
}): void {
  const citation = assistantCitationFromSelection(input.source, input.selection);
  if (citation === "empty") return;
  if (citation === "too-long") {
    void getMessages().then((m) =>
      Dialog.alert(
        m(msg("Selection is too long")),
        m(
          msg`Annotate up to ${{ count: ASSISTANT_CITATION_MAX_TEXT_LENGTH.toLocaleString(input.locale) }} characters at a time.`,
        ),
      ),
    );
    return;
  }
  openAssistantAnnotation({ kind: "add", draftKey: input.draftKey, citation });
}

/** What an HTML render needs to quote its text into the thread's composer. */
export interface HtmlRenderAnnotation {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly itemId: TurnItemId;
  readonly draftKey: string;
}

/** A render is cited by its turn item id in the message slot, as web does. */
export function annotateHtmlRenderText(
  render: HtmlRenderAnnotation,
  text: string,
  locale: string,
): void {
  annotateAssistantText({
    source: {
      environmentId: render.environmentId,
      threadId: render.threadId,
      messageId: MessageId.make(render.itemId),
    },
    draftKey: render.draftKey,
    selection: { text, start: 0 },
    locale,
  });
}
