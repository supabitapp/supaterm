import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { deriveThreadTitleSeed } from "@supaterm/client-runtime/operations";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import {
  sendSideChatFirstMessage,
  sideChatStartBlockedReason,
} from "@supaterm/client-runtime/state/side-chats";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import { CommandId, type EnvironmentId, type ThreadId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationMessageContext } from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { clampManagedRuntimeMode } from "@supaterm/contracts/managedPolicy";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";

import { newDraftId, newMessageId, newThreadId, randomUUID } from "~/lib/utils";
import { showSideChatNoRoom } from "../../chatPanes/sideChatFeedback";
import { openSideChatBeside } from "../../chatPanes/actions";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { usePaneThreadNavigation } from "../../chatPanes/paneScope";
import { useChatPaneStore } from "../../chatPanes/store";
import type { DraftId } from "../../draftId";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  markPromotedDraftThreadByRef,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { readThreadShell, useServerConfigs, waitForThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { readManagedPolicy } from "../../state/managedPolicy";
import { enqueueThreadOutboxTurn } from "../../state/threadOutbox";
import {
  captureOutboxAttachments,
  releaseSentComposerDraft,
} from "../../state/threadOutboxEditing";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { getMessages, useMessages } from "gt-react";

const NOT_PENDING_ATOM = Atom.make(false).pipe(Atom.withLabel("side-chat:worktree-not-pending"));

/** Why `thread` cannot start a side chat, or null when it can. */
export function useSideChatBlockedReason(input: {
  readonly environmentId: EnvironmentId | null;
  /** The server thread, or null while the thread is a draft on this client. */
  readonly thread: Pick<EnvironmentThreadShell, "id" | "lineage" | "deletedAt"> | null;
  readonly sideChatDraft?: boolean;
}): string | null {
  const messages = useMessages();
  const { environmentId, thread } = input;
  const serverConfig = useServerConfigs().get(environmentId ?? ("" as EnvironmentId)) ?? null;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const worktreePending = useAtomValue(
    environmentId !== null && thread !== null
      ? environmentThreadDetails.worktreePendingAtom(scopeThreadRef(environmentId, thread.id))
      : NOT_PENDING_ATOM,
  );
  return sideChatStartBlockedReason(
    {
      parent:
        thread === null
          ? { kind: "draft", sideChat: input.sideChatDraft === true }
          : {
              kind: "thread",
              lineage: thread.lineage,
              deletedAt: thread.deletedAt,
              worktreePending,
            },
      canOperate,
      supported:
        serverConfig === null ? null : serverConfig.environment.capabilities.sideChats === true,
    },
    messages,
  );
}

/** Sends a side chat draft's first message; see `sendSideChatFirstMessage`. */
export async function sendSideChatDraftMessage<A>(input: {
  readonly parentRef: ScopedThreadRef;
  readonly draftId: DraftId | null;
  readonly targetThreadId: ThreadId;
  readonly enqueue: () => Promise<A>;
}) {
  const { draftId, ...send } = input;
  const result = await sendSideChatFirstMessage({
    resolve: await getMessages(),
    registry: appAtomRegistry,
    forkSideChat: threadEnvironment.forkSideChat,
    readThread: readThreadShell,
    waitForThread: waitForThreadShell,
    creationSource: "web",
    newCommandId: () => CommandId.make(randomUUID()),
    ...send,
  });
  if (result.kind === "queued" && draftId !== null) {
    const threadRef = scopeThreadRef(input.parentRef.environmentId, input.targetThreadId);
    useChatPaneStore.getState().promoteParkedDraft(draftId, threadRef);
  }
  return result;
}

/**
 * The attachments and context `/side` carries from the composer in `from`. They move into the
 * side chat's draft, so a first message that fails keeps them there for the retry.
 */
export interface SideChatComposerContent {
  readonly from: ComposerThreadTarget;
  readonly text: string;
  readonly context: OrchestrationMessageContext | undefined;
  readonly titleSeed: string;
  readonly attachments: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment>;
}

/**
 * Side chats of `parent`, or none when it is null. Each opens as a draft beside its parent with
 * the parent composer's settings, holding its thread id and first message so a failed start is
 * retried from the draft. `openDraft` leaves a prompt unsent there; `send` also starts sending a
 * prompt or composer content, and resolves false when nothing opened.
 */
export function useSideChat(input: {
  readonly parent: Pick<
    EnvironmentThreadShell,
    | "environmentId"
    | "id"
    | "projectId"
    | "branch"
    | "worktreePath"
    | "modelSelection"
    | "runtimeMode"
  > | null;
  /** The parent composer's settings; the parent's own fill any it leaves out. */
  readonly readSettings: () => {
    readonly runtimeMode: RuntimeMode | undefined;
    readonly modelSelection: ModelSelection | undefined;
  };
  readonly onError: (message: string) => void;
}) {
  const messages = useMessages();
  const openPaneThread = usePaneThreadNavigation();

  const openDraft = (prompt = "", from?: ComposerThreadTarget) => {
    const { parent } = input;
    if (!parent) return null;
    const settings = input.readSettings();
    const inheritedMode = settings.runtimeMode ?? parent.runtimeMode;
    const runtimeMode =
      clampManagedRuntimeMode(readManagedPolicy(parent.environmentId), inheritedMode) ??
      inheritedMode;
    const modelSelection = settings.modelSelection ?? parent.modelSelection;
    const draftId = newDraftId();
    const threadId = newThreadId();
    const target = { kind: "draft", draftId } as const;
    const parentRef = scopeThreadRef(parent.environmentId, parent.id);
    const opened = openSideChatBeside({
      open: "child",
      parent: { kind: "server", threadRef: parentRef },
      sideChat: target,
    });
    if (opened === "blocked") {
      void showSideChatNoRoom();
      return null;
    }
    const store = useComposerDraftStore.getState();
    store.createSideChatDraft({
      draftId,
      threadId,
      parent: { ...parent, runtimeMode, modelSelection },
    });
    if (from !== undefined) store.moveComposerContent(from, draftId);
    if (prompt !== "" || from !== undefined) store.setPrompt(draftId, prompt);
    if (opened === "main") void openPaneThread(target);
    return { parent, draftId, threadId, runtimeMode, modelSelection };
  };

  const send = async (prompt: string, content?: SideChatComposerContent) => {
    const text = prompt.trim();
    const draft = openDraft(text, content?.from);
    if (draft === null) return false;
    if (text === "" && content === undefined) return true;
    void sendFirstMessage(draft, text, content);
    return true;
  };

  const sendFirstMessage = async (
    {
      parent,
      draftId,
      threadId,
      runtimeMode,
      modelSelection,
    }: NonNullable<ReturnType<typeof openDraft>>,
    text: string,
    content: SideChatComposerContent | undefined,
  ) => {
    const sent = useComposerDraftStore.getState().getComposerDraft(draftId);
    const result = await sendSideChatDraftMessage({
      parentRef: scopeThreadRef(parent.environmentId, parent.id),
      draftId,
      targetThreadId: threadId,
      enqueue: () => {
        return enqueueThreadOutboxTurn({
          environmentId: parent.environmentId,
          input: {
            threadId,
            message: {
              messageId: newMessageId(),
              role: "user",
              text: content?.text ?? text,
              attachments: [],
              ...(content?.context ? { context: content.context } : {}),
            },
            modelSelection,
            titleSeed:
              content?.titleSeed ?? deriveThreadTitleSeed({ text, attachments: [] }, messages),
            runtimeMode,
            dispatchMode: "auto",
            createdAt: new Date().toISOString(),
          },
          ...(content
            ? {
                localAttachments: captureOutboxAttachments(
                  parent.environmentId,
                  content.attachments,
                ),
              }
            : {}),
          draftId,
        });
      },
    });
    if (result.kind === "failed") input.onError(result.reason);
    if (result.kind === "queued") {
      releaseSentComposerDraft({ target: draftId, sent, attachments: content?.attachments ?? [] });
      markPromotedDraftThreadByRef(scopeThreadRef(parent.environmentId, threadId));
    }
  };

  return {
    available: input.parent !== null,
    openDraft: useStableCallback((prompt?: string) => openDraft(prompt) !== null),
    send: useStableCallback(send),
  };
}
