import { T, useGT, useMessages } from "gt-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  resolveLatestMergeBackRun,
  sideChatBringBackBlockedReason,
} from "@supaterm/client-runtime/state/thread-workflows";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { AtSignIcon, MaximizeIcon, TrashIcon } from "@supaterm/icons";
import { threadContextRecord } from "@supaterm/shared/composerContextReferences";
import { useState } from "react";

import { useChatPaneStore } from "../../chatPanes/store";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useClientSettings } from "../../hooks/useSettings";
import { releaseComposerDraftUploads } from "../../lib/composerDraftUploads";
import {
  useQuietThreadProjection,
  useQuietThreadShell,
  waitForSideChatPromotion,
} from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { InlineConfirmButton } from "../InlineConfirm";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** Bring back, Add to chat, Promote and Delete for a side chat, in its pane's header. */
export function SideChatHeaderActions(props: {
  readonly threadRef: ScopedThreadRef;
  readonly parentRef: ScopedThreadRef;
}) {
  const { threadRef, parentRef } = props;
  const gt = useGT();
  const messages = useMessages();
  const shell = useQuietThreadShell(threadRef);
  const parent = useQuietThreadShell(parentRef);
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const mergeRun = projection === null ? null : resolveLatestMergeBackRun(projection);
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const promoteSideChat = useAtomCommand(threadEnvironment.promoteSideChat, {
    reportFailure: false,
  });
  const mergeBack = useAtomCommand(threadEnvironment.mergeBack, { reportFailure: false });
  const confirmThreadDelete = useClientSettings((settings) => settings.confirmThreadDelete);
  const [busy, setBusy] = useState(false);
  // Closing an unused side chat deletes it, which would leave the link unreadable.
  const canAddToChat = shell !== null && shell.latestUserMessageAt !== null;
  const bringBackBlockedReason = sideChatBringBackBlockedReason(
    { canOperate, parentRuntime: parent?.runtime, mergeRun },
    messages,
  );

  const failureToast = (title: string, result: Parameters<typeof squashAtomCommandFailure>[0]) => {
    toastManager.add({
      type: "error",
      title,
      description: thrownErrorMessage(squashAtomCommandFailure(result), messages),
    });
  };

  const addToChat = () => {
    if (!canAddToChat) return;
    useComposerDraftStore
      .getState()
      .addReferenceContexts(parentRef, [threadContextRecord(threadRef, shell.title)], {
        insertAtCaret: false,
      });
  };

  const bringBack = async () => {
    if (bringBackBlockedReason !== null || mergeRun === null || busy) return;
    setBusy(true);
    const result = await mergeBack({
      environmentId: threadRef.environmentId,
      input: {
        sourceThreadId: threadRef.threadId,
        targetThreadId: parentRef.threadId,
        runId: mergeRun.id,
      },
    });
    setBusy(false);
    if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: gt`Brought back`,
        description: gt`The main thread gets this side chat with your next message there.`,
      });
    } else if (!isAtomCommandInterrupted(result)) {
      failureToast(gt`Could not bring back the side chat`, result);
    }
  };

  const promote = async () => {
    if (!canOperate || busy) return;
    setBusy(true);
    const result = await promoteSideChat({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    });
    if (result._tag === "Success") await waitForSideChatPromotion(threadRef);
    setBusy(false);
    if (result._tag === "Success") {
      useChatPaneStore.getState().promoteSideChat(threadRef);
    } else if (!isAtomCommandInterrupted(result)) {
      failureToast(gt`Could not promote the side chat`, result);
    }
  };

  const deleteSideChat = async () => {
    if (!canOperate || shell === null || busy) return;
    setBusy(true);
    const result = await deleteThread({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    });
    setBusy(false);
    if (result._tag === "Success") {
      useChatPaneStore.getState().forgetThread({ kind: "server", threadRef });
      releaseComposerDraftUploads(threadRef);
      useComposerDraftStore.getState().clearDraftThread(threadRef);
    } else if (!isAtomCommandInterrupted(result)) {
      failureToast(gt`Could not delete the side chat`, result);
    }
  };

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size="xs"
              aria-disabled={bringBackBlockedReason !== null || busy || undefined}
              onClick={() => void bringBack()}
            >
              <T context="verb, hands the side chat back to its main thread">Bring back</T>
            </Button>
          }
        />
        <TooltipPopup side="bottom">
          {bringBackBlockedReason ??
            gt`Passes context from this side chat to the main thread's next message.`}
        </TooltipPopup>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="xs"
              aria-disabled={!canAddToChat || undefined}
              onClick={addToChat}
            >
              <AtSignIcon aria-hidden className="hidden @max-[28rem]/chat-header:block" />
              <span className="@max-[28rem]/chat-header:sr-only">
                <T>Add to chat</T>
              </span>
            </Button>
          }
        />
        <TooltipPopup side="bottom">
          {canAddToChat
            ? gt`Adds this side chat to the main thread's next message.`
            : gt`Available after the first message.`}
        </TooltipPopup>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="xs"
              disabled={!canOperate || busy}
              onClick={() => void promote()}
            >
              <MaximizeIcon aria-hidden className="hidden @max-[28rem]/chat-header:block" />
              <span className="@max-[28rem]/chat-header:sr-only">
                <T context="verb, turns the side chat into a full thread">Promote</T>
              </span>
            </Button>
          }
        />
        <TooltipPopup side="bottom">
          <T>Make this a full thread: it shows in the sidebar and can be forked.</T>
        </TooltipPopup>
      </Tooltip>
      <InlineConfirmButton
        key={scopedThreadKey(threadRef)}
        size="icon-xs"
        variant="ghost-destructive"
        side="bottom"
        disabled={!canOperate || shell === null || busy}
        required={confirmThreadDelete}
        icon={<TrashIcon />}
        label={gt`Delete side chat`}
        confirmLabel={gt`Confirm delete side chat`}
        tooltip={gt`Delete side chat`}
        confirmTooltip={gt`Click again to delete this side chat and its conversation history`}
        onConfirm={() => void deleteSideChat()}
      />
    </div>
  );
}
