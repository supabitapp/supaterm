import { getMessages, msg } from "gt-react-native";
import * as Dialog from "../components/ui/Dialog";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  ComposerContextId,
  type ComposerContextRecord,
  type PullRequestContextMetadata,
} from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { linkReferenceContext } from "@supaterm/client-runtime/message-reference";
import {
  formatComposerContextReference,
  threadContextRecord,
} from "@supaterm/shared/composerContextReferences";
import { serializeComposerFileLink } from "@supaterm/shared/composerTrigger";
import { scopedThreadKey } from "../lib/scopedEntities";
import { uuidv4 } from "../lib/uuid";
import { pullRequestComposerContext } from "../lib/composerContext";
import { visibleComposerDraftKey } from "./queued-run-edit";
import { captureComposerDraftInsertion, insertComposerDraftContext } from "./use-composer-drafts";

type Route = { readonly name: string; readonly params?: object };

export function selectedThreadKey(state: {
  readonly index: number;
  readonly routes: readonly Route[];
}) {
  const params = state.routes
    .slice(0, state.index + 1)
    .findLast((route) => route.name.startsWith("Thread"))?.params;
  if (
    !params ||
    !("environmentId" in params) ||
    !("threadId" in params) ||
    typeof params.environmentId !== "string" ||
    typeof params.threadId !== "string"
  ) {
    return null;
  }
  try {
    return scopedThreadKey(
      EnvironmentId.make(params.environmentId),
      ThreadId.make(params.threadId),
    );
  } catch {
    return null;
  }
}

type MessageReference =
  | { type: "thread"; ref: ScopedThreadRef; title: string }
  | { type: "file"; path: string }
  | { type: "link"; url: string; title: string }
  | { type: "pull-request"; pullRequest: PullRequestContextMetadata };

function recordFor(
  reference: Exclude<MessageReference, { type: "file" }>,
): ComposerContextRecord | null {
  switch (reference.type) {
    case "thread":
      return threadContextRecord(reference.ref, reference.title);
    case "pull-request":
      return pullRequestComposerContext(reference.pullRequest, uuidv4());
    case "link": {
      const fields = linkReferenceContext(reference.url, reference.title);
      if (!fields) return null;
      return {
        ...fields,
        version: 1,
        kind: "review-comment",
        contextId: ComposerContextId.make(uuidv4()),
        label: fields.rangeLabel,
      };
    }
  }
}

function insertMessageReference(draftKey: string, reference: MessageReference) {
  const key = visibleComposerDraftKey(draftKey);
  const target = captureComposerDraftInsertion(key);
  if (reference.type === "file") {
    return insertComposerDraftContext(
      key,
      { text: serializeComposerFileLink(reference.path), context: { version: 1, records: [] } },
      target,
    );
  }
  const record = recordFor(reference);
  if (!record) return false;
  return insertComposerDraftContext(
    key,
    { text: formatComposerContextReference(record), context: { version: 1, records: [record] } },
    target,
  );
}

export function addMessageReference(draftKey: string, reference: MessageReference) {
  if (!insertMessageReference(draftKey, reference)) {
    void getMessages().then((m) => Dialog.alert(m(msg("Unable to add to chat"))));
  }
}
