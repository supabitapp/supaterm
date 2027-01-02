import { splitTriageMessage } from "@supaterm/shared/triagePrompt";
import { CommandId, type EnvironmentId, type ThreadId } from "@supaterm/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@supaterm/contracts/chatAttachment";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import * as Atom from "effect/reactivity/Atom";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import { findRevertCheckpoint } from "@supaterm/client-runtime/state/thread-checkpoints";
import { toastManager } from "../ui/toast";
import { type ChatMessage } from "../../types";
import { randomUUID } from "~/lib/utils";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type DraftId,
  terminalContextDedupKey,
  useComposerDraftStore,
} from "../../composerDraftStore";
import {
  formatOutgoingPrompt,
  getAntigravitySendBlockReason,
  prepareRevertedMessageAttachments,
  waitForRevertedMessage,
} from "../ChatView.logic";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@supaterm/shared/composerContextReferences";
import { createModelSelection } from "@supaterm/shared/model";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { getComposerPromptInjectionState, getComposerProviderState } from "./composerProviderState";
import { readPreparedConnection } from "../../state/session";
import { recallComposerMessage } from "./composerPromptHistory";
import { msg, plural, part, type M, getMessages } from "gt-react";
import {
  asKnownContextRecord,
  fileContextReference,
  imageContextReference,
  isResponseContextRecord,
  previewAnnotationContextId,
  previewAnnotationContextReference,
  previewAnnotationFromRecord,
  reviewCommentContextId,
  reviewCommentContextReference,
  reviewCommentFromRecord,
  terminalContextDraftFromRecord,
  terminalContextReference,
} from "../../lib/composerContextRecords";
import type { TerminalContextDraft } from "../../lib/terminalContext";
import type { ReviewCommentContext } from "../../reviewCommentContext";
import { formatInlineContextReference } from "@supaterm/client-runtime/composer-editor/inline-context-references";

// Kept per route so a send in flight, and the multiple-model selections, survive
// ChatView remounting while the user navigates.
export const draftFanoutSelectionsAtom = Atom.family((_routeKey: string) =>
  Atom.make<ReadonlyArray<ModelSelection> | null>(null).pipe(Atom.keepAlive),
);
const draftSendStateByRouteKey = new Map<
  string,
  {
    readonly sendInFlight: { current: boolean };
    readonly checkingDestination: { current: boolean };
  }
>();
export function draftSendState(routeKey: string) {
  let state = draftSendStateByRouteKey.get(routeKey);
  if (!state) {
    state = { sendInFlight: { current: false }, checkingDestination: { current: false } };
    draftSendStateByRouteKey.set(routeKey, state);
  }
  return state;
}

/**
 * Reverts the thread to before `message` and puts that message's text, mentions
 * and attachments back in the composer draft. Returns the restored prompt, or the
 * error to show; on error the draft is untouched.
 */
export async function rewindToMessage(input: {
  readonly message: ChatMessage;
  readonly environmentId: EnvironmentId;
  readonly routeThreadRef: ScopedThreadRef;
  readonly threadId: ThreadId;
  readonly turnCount: number;
  readonly restoreFiles: boolean;
  readonly checkpoint: ReturnType<typeof findRevertCheckpoint>;
  readonly draftTarget: ScopedThreadRef | DraftId;
  readonly composerHasPendingAttachments: boolean;
  readonly createAssetUrl: Parameters<
    typeof prepareRevertedMessageAttachments
  >[0]["createAssetUrl"];
  readonly revertThreadCheckpoint: (value: {
    environmentId: EnvironmentId;
    input: {
      commandId: CommandId;
      threadId: ThreadId;
      turnCount: number;
      restoreFiles: boolean;
      checkpointId?: string;
      scopeId?: string;
    };
  }) => Promise<AtomCommandResult<unknown, unknown>>;
}): Promise<
  | { readonly error: string; readonly prompt?: never }
  | { readonly error: null; readonly prompt: string }
> {
  const m = await getMessages();
  const { message, environmentId, draftTarget } = input;
  try {
    if (input.composerHasPendingAttachments) {
      throw new Error(m(msg("Wait for attachments to finish preparing before rewinding.")));
    }
    const connection = readPreparedConnection(environmentId);
    if (!connection) throw new Error(m(msg("The environment is not connected.")));
    const files = await prepareRevertedMessageAttachments({
      message,
      environmentId,
      httpBaseUrl: connection.httpBaseUrl,
      createAssetUrl: input.createAssetUrl,
    });
    const store = useComposerDraftStore.getState();
    const draft = store.getComposerDraft(draftTarget);
    if (
      (draft?.images.length ?? 0) + (draft?.files.length ?? 0) + files.length >
      PROVIDER_SEND_TURN_MAX_ATTACHMENTS
    ) {
      throw new Error(
        m(msg("Make room for this message's attachments in the composer before rewinding.")),
      );
    }
    const commandId = CommandId.make(randomUUID());
    const unrestored = await waitForRevertedMessage(
      input.routeThreadRef,
      input.turnCount,
      commandId,
      async () => {
        const result = await input.revertThreadCheckpoint({
          environmentId,
          input: {
            commandId,
            threadId: input.threadId,
            turnCount: input.turnCount,
            restoreFiles: input.restoreFiles,
            ...(input.checkpoint === undefined
              ? {}
              : { checkpointId: input.checkpoint.id, scopeId: input.checkpoint.scopeId }),
          },
        });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      },
    );
    if (unrestored.length > 0) {
      toastManager.add({
        type: "warning",
        title: m(msg("Some repositories were not rewound")),
        description: m(
          msg`${plural(
            { count: unrestored.length },
            {
              one: part`${{ repositories: unrestored.join(", ") }} had no snapshot from before these turns, so it keeps the changes. Check the uncommitted changes there.`,
              other: part`${{ repositories: unrestored.join(", ") }} had no snapshot from before these turns, so they keep the changes. Check the uncommitted changes there.`,
            },
          )}`,
        ),
      });
    }
    const records = message.context?.records ?? [];
    // Page annotations go back as drafts; the store replaces by id, so a held id gets a fresh one.
    const heldAnnotations = store.getComposerDraft(draftTarget)?.previewAnnotations ?? [];
    const annotationChips = new Map<string, string>();
    const annotationIdByScreenshot = new Map<string, string>();
    const previewAnnotations = records.flatMap((candidate) => {
      const record = asKnownContextRecord(candidate);
      if (record?.kind !== "preview-annotation") return [];
      const imported = previewAnnotationFromRecord(record);
      const restored = heldAnnotations.some((entry) => entry.id === imported.id)
        ? { ...imported, id: randomUUID() }
        : imported;
      annotationChips.set(
        record.contextId,
        formatInlineContextReference(previewAnnotationContextReference(restored)),
      );
      const screenshot = records.find((entry) => entry.contextId === record.screenshotContextId);
      if (screenshot && "attachmentId" in screenshot) {
        annotationIdByScreenshot.set(screenshot.attachmentId, restored.id);
      }
      return [restored];
    });
    const images: ComposerImageAttachment[] = [];
    const restoredFiles: ComposerFileAttachment[] = [];
    const chipsByAttachmentId = new Map<string, string>();
    files.forEach((file, index) => {
      const attachment = {
        // An annotation finds its screenshot by sharing its id.
        id: annotationIdByScreenshot.get(message.attachments?.[index]?.id ?? "") ?? randomUUID(),
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        file,
      };
      const original = message.attachments?.[index];
      let reference;
      if (original?.type === "image") {
        const image = {
          ...attachment,
          type: "image" as const,
          ...("source" in original && original.source ? { source: original.source } : {}),
          previewUrl: URL.createObjectURL(file),
        };
        images.push(image);
        reference = imageContextReference(image);
      } else {
        const restoredFile = {
          ...attachment,
          type: "file" as const,
          ...(original?.type === "file" && "source" in original && original.source
            ? { source: original.source }
            : {}),
        };
        restoredFiles.push(restoredFile);
        reference = fileContextReference(restoredFile);
      }
      if (original) chipsByAttachmentId.set(original.id, formatInlineContextReference(reference));
    });
    // The sent text names attachments by their old chip ids; point those chips at the copies.
    const attachmentChips = new Map([
      ...annotationChips,
      ...records.flatMap((record) => {
        const chip =
          (record.kind === "image" || record.kind === "file") && "attachmentId" in record
            ? chipsByAttachmentId.get(record.attachmentId)
            : undefined;
        return chip === undefined ? [] : [[record.contextId, chip] as const];
      }),
    ]);
    // Terminal excerpts go back as drafts; one the draft already holds keeps its chip.
    const heldTerminalContexts = store.getComposerDraft(draftTarget)?.terminalContexts ?? [];
    const terminalContexts: TerminalContextDraft[] = [];
    for (const candidate of message.context?.records ?? []) {
      const record = asKnownContextRecord(candidate);
      if (record?.kind !== "terminal") continue;
      const held = [...heldTerminalContexts, ...terminalContexts];
      const imported = terminalContextDraftFromRecord(record, input.threadId);
      const kept = held.find(
        (entry) => terminalContextDedupKey(entry) === terminalContextDedupKey(imported),
      );
      const restored =
        kept ??
        (held.some((entry) => entry.id === imported.id)
          ? { ...imported, id: randomUUID() }
          : imported);
      if (!kept) terminalContexts.push(restored);
      attachmentChips.set(
        record.contextId,
        formatInlineContextReference(terminalContextReference(restored)),
      );
    }
    // Diff comments go back as drafts; the store replaces by id, so a held id gets a fresh one.
    const heldReviewComments = store.getComposerDraft(draftTarget)?.reviewComments ?? [];
    const reviewComments: ReviewCommentContext[] = [];
    for (const candidate of message.context?.records ?? []) {
      const record = asKnownContextRecord(candidate);
      if (record?.kind !== "review-comment") continue;
      const imported = reviewCommentFromRecord(record);
      const restored = [...heldReviewComments, ...reviewComments].some(
        (entry) => entry.id === imported.id,
      )
        ? { ...imported, id: randomUUID() }
        : imported;
      reviewComments.push(restored);
      attachmentChips.set(
        record.contextId,
        formatInlineContextReference(reviewCommentContextReference(restored)),
      );
    }
    const currentPrompt = store.getComposerDraft(draftTarget)?.prompt ?? "";
    const triage = splitTriageMessage(message.text);
    const { prompt: restoredPrompt, mentions } = recallComposerMessage(
      triage ? { ...message, text: triage.text } : message,
      attachmentChips,
    );
    const nextPrompt =
      restoredPrompt.length === 0
        ? currentPrompt
        : currentPrompt.length > 0
          ? `${currentPrompt}\n\n${restoredPrompt}`
          : restoredPrompt;
    store.setPrompt(draftTarget, nextPrompt);
    if (triage) store.setTriagePrompt(draftTarget, triage.triagePrompt);
    // The restored prompt already carries the chips; these add only their records.
    store.addReferenceContexts(draftTarget, mentions.referenceContexts, {
      appendReference: false,
    });
    store.addTerminalContexts(
      draftTarget,
      terminalContexts.filter((context) =>
        restoredPrompt.includes(terminalContextReference(context).contextId),
      ),
      { appendReference: false },
    );
    for (const comment of reviewComments) {
      if (restoredPrompt.includes(reviewCommentContextId(comment.id))) {
        store.addReviewComment(draftTarget, comment, { appendReference: false });
      }
    }
    for (const annotation of previewAnnotations) {
      if (restoredPrompt.includes(previewAnnotationContextId(annotation.id))) {
        store.addPreviewAnnotation(draftTarget, annotation, { appendReference: false });
      }
    }
    // The reply shows above the composer, not in the text. One picked since then wins.
    const reply = records
      .filter(isResponseContextRecord)
      .find((record) => message.text.includes(record.contextId));
    if (reply && !store.getComposerDraft(draftTarget)?.replyTo) {
      store.setReplyTo(draftTarget, reply);
    }
    store.addImages(draftTarget, images, { allowDuplicates: true });
    store.addFiles(draftTarget, restoredFiles, { allowDuplicates: true });
    return { error: null, prompt: nextPrompt };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : m(msg("Failed to revert thread state.")),
    };
  }
}

export interface MultipleModelTarget {
  readonly selection: ModelSelection;
  readonly text: string;
}

/**
 * The thread each selected model starts for a multiple-model send, in
 * selection order, or why that model cannot take the message.
 */
export function resolveMultipleModelTargets(
  input: {
    readonly selections: ReadonlyArray<ModelSelection>;
    readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
    readonly messageText: string;
  },
  m: M,
): Array<MultipleModelTarget | { readonly error: string }> {
  const { messageText } = input;
  return input.selections.map((selection) => {
    const provider = input.providerInstanceEntries.find(
      (entry) => entry.instanceId === selection.instanceId,
    );
    if (!provider?.enabled || !provider.isAvailable || provider.status !== "ready") {
      return { error: m(msg`Provider for ${{ model: selection.model }} is unavailable.`) };
    }
    const providerBlockReason = getAntigravitySendBlockReason(
      provider.snapshot,
      selection.model,
      m,
    );
    if (providerBlockReason) return { error: providerBlockReason };
    const providerState = getComposerProviderState({
      provider: provider.driverKind,
      model: selection.model,
      models: provider.models,
      modelOptions: selection.options,
      promptInjectionState: getComposerPromptInjectionState(messageText),
    });
    return {
      selection: createModelSelection(
        selection.instanceId,
        selection.model,
        providerState.modelOptionsForDispatch,
      ),
      text: formatOutgoingPrompt({
        provider: provider.driverKind,
        model: selection.model,
        models: provider.models,
        effort: providerState.promptEffort,
        text: messageText || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
      }),
    };
  });
}
