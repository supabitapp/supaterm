import { StackActions, useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import { useAtomValue } from "@effect/atom-react";
import {
  sendSideChatFirstMessage,
  sideChatStartBlockedReason,
} from "@supaterm/client-runtime/state/side-chats";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import {
  CommandId,
  MessageId,
  ThreadId,
  type EnvironmentId,
} from "@supaterm/contracts/baseSchemas";
import type { OrchestrationMessageContext } from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { getMessages, msg, useMessages } from "gt-react-native";
import { useRef } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { makeQueuedMessageMetadata } from "../../lib/commandMetadata";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
} from "../../lib/modelOptions";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentServerConfig } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import { getComposerDraftSnapshot } from "../../state/use-composer-drafts";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { waitForThreadShellReady } from "./threadForkNavigation";

const NOT_PENDING_ATOM = Atom.make(false).pipe(Atom.withLabel("side-chat:worktree-not-pending"));

/** Why `parent` cannot start a side chat, or null when it can; a null parent is a draft. */
export function useSideChatDisabledReason(
  environmentId: EnvironmentId | null,
  parent: EnvironmentThreadShell | null,
): string | null {
  const messages = useMessages();
  const serverConfig = useEnvironmentServerConfig(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const worktreePending = useAtomValue(
    parent === null
      ? NOT_PENDING_ATOM
      : environmentThreadDetails.worktreePendingAtom(
          scopeThreadRef(parent.environmentId, parent.id),
        ),
  );
  return sideChatStartBlockedReason(
    {
      parent:
        parent === null
          ? { kind: "draft", sideChat: false }
          : {
              kind: "thread",
              lineage: parent.lineage,
              deletedAt: parent.deletedAt,
              worktreePending,
            },
      canOperate,
      supported:
        serverConfig === null ? null : serverConfig.environment.capabilities.sideChats === true,
    },
    messages,
  );
}

/** The attachments and context `/side` carries from the parent's composer. */
export interface SideChatComposerContent {
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly context: OrchestrationMessageContext | undefined;
}

/**
 * Sends a side chat's first message under `targetThreadId`, forking `parentThreadId` unless that
 * side chat exists. Resolves whether it has reached this device, or null after telling the user
 * why it did not start; a retry with the same id never forks twice. The message carries the mode
 * and model the parent's composer shows, which its thread gets only on its next send.
 */
export async function startSideChat(input: {
  readonly environmentId: EnvironmentId;
  readonly parentThreadId: ThreadId;
  readonly targetThreadId: ThreadId;
  readonly text: string;
  readonly content?: SideChatComposerContent;
}): Promise<"opened" | "queued" | null> {
  const m = await getMessages();
  const readThread = (ref: ScopedThreadRef) =>
    appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
  const targetRef = scopeThreadRef(input.environmentId, input.targetThreadId);
  const parentRef = scopeThreadRef(input.environmentId, input.parentThreadId);
  const parent = readThread(parentRef);
  const draft = getComposerDraftSnapshot(
    scopedThreadKey(input.environmentId, input.parentThreadId),
  );
  const modelSelection = draft.modelSelection ?? parent?.modelSelection;
  const serverConfig = appAtomRegistry.get(serverEnvironment.configValueAtom(input.environmentId));
  if (
    parent !== null &&
    modelSelection !== undefined &&
    isModelSelectionUnavailable(serverConfig, modelSelection, parent.projectId)
  ) {
    const { title, detail } = describeUnavailableModelSelection(
      serverConfig,
      modelSelection,
      parent.projectId,
      m,
    );
    Dialog.alert(title, detail);
    return null;
  }
  const result = await sendSideChatFirstMessage({
    resolve: m,
    registry: appAtomRegistry,
    forkSideChat: threadEnvironment.forkSideChat,
    readThread,
    waitForThread: (ref) => waitForThreadShellReady({ read: () => readThread(ref) !== null }),
    parentRef,
    targetThreadId: input.targetThreadId,
    creationSource: "mobile",
    newCommandId: () => CommandId.make(uuidv4()),
    enqueue: () => {
      const metadata = makeQueuedMessageMetadata();
      return enqueueThreadOutboxMessage({
        environmentId: input.environmentId,
        threadId: input.targetThreadId,
        messageId: MessageId.make(metadata.messageId),
        commandId: CommandId.make(metadata.commandId),
        text: input.text,
        attachments: input.content?.attachments ?? [],
        ...(input.content?.context ? { context: input.content.context } : {}),
        ...(draft.modelSelection ? { modelSelection: draft.modelSelection } : {}),
        ...(draft.runtimeMode ? { runtimeMode: draft.runtimeMode } : {}),
        createdAt: metadata.createdAt,
      });
    },
  });
  if (result.kind === "busy") return null;
  if (result.kind === "failed") {
    Dialog.alert(m(msg("Side chat not started")), result.reason);
    return null;
  }
  return readThread(targetRef) === null ? "queued" : "opened";
}

/** The side chat's message is queued, but the side chat has not reached this device yet. */
export function alertSideChatQueued() {
  void getMessages().then((m) =>
    Dialog.alert(
      m(msg("Side chat started")),
      m(msg("It opens from its thread once it reaches this device.")),
    ),
  );
}

const unsentSideChatIds = new Map<string, ThreadId>();

/**
 * Side chats of `parent`. `openDraft` pushes an empty side chat draft that forks on its first
 * send. `send` starts one with `prompt` and composer content at once and opens it. It resolves
 * true once the outbox holds the first message; until then the caller keeps that message, and
 * the next `send` from `parent` retries under the same thread id so it never forks twice.
 */
export function useSideChat(
  environmentId: EnvironmentId | null,
  parent: EnvironmentThreadShell | null,
) {
  const navigation = useNavigation();
  const pendingRef = useRef(false);
  const disabledReason = useSideChatDisabledReason(environmentId, parent);

  const pushDraft = (owner: EnvironmentThreadShell) =>
    navigation.dispatch(
      StackActions.push("SideChatDraft", {
        environmentId: owner.environmentId,
        threadId: owner.id,
        sideChatId: ThreadId.make(uuidv4()),
      }),
    );

  const openDraft = () => {
    if (parent === null || disabledReason !== null) return;
    pushDraft(parent);
  };

  const send = async (prompt: string, content?: SideChatComposerContent): Promise<boolean> => {
    if (parent === null || disabledReason !== null || pendingRef.current) return false;
    const text = prompt.trim();
    if (text === "" && content === undefined) {
      pushDraft(parent);
      return true;
    }
    const parentKey = scopedThreadKey(parent.environmentId, parent.id);
    const sideChatId = unsentSideChatIds.get(parentKey) ?? ThreadId.make(uuidv4());
    pendingRef.current = true;
    const started = await startSideChat({
      environmentId: parent.environmentId,
      parentThreadId: parent.id,
      targetThreadId: sideChatId,
      text,
      ...(content ? { content } : {}),
    }).finally(() => {
      pendingRef.current = false;
    });
    if (started === null) {
      unsentSideChatIds.set(parentKey, sideChatId);
      return false;
    }
    unsentSideChatIds.delete(parentKey);
    if (started === "queued") alertSideChatQueued();
    else {
      navigation.dispatch(
        StackActions.push("Thread", { environmentId: parent.environmentId, threadId: sideChatId }),
      );
    }
    return true;
  };

  return { disabledReason, openDraft, send };
}
