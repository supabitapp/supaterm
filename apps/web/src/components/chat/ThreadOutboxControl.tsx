import { msg, T, useGT, useMessages, plural, part } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { CircleAlertIcon, Clock3Icon, PencilIcon, RotateCwIcon, XIcon } from "@supaterm/icons";
import { type ReactNode, type Ref, useImperativeHandle, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { queuedMessagePreview } from "@supaterm/client-runtime/user-message";
import { settlePromise, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";

import { deliveryNotice, SLOW_MESSAGE_DELAY_MS } from "@supaterm/client-runtime/thread-outbox";
import { useDelayedStatus } from "../../hooks/useDelayedStatus";
import { cn, newThreadId } from "../../lib/utils";
import {
  DraftId,
  restoreFailedBackgroundDraftThread,
  useComposerDraftStore,
} from "../../composerDraftStore";
import {
  cancelThreadOutboxTurn,
  useThreadOutbox,
  webThreadOutbox,
  replaceThreadOutboxTurn,
  threadOutboxDeliverableAtom,
  type PendingThreadTurn,
} from "../../state/threadOutbox";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { QueuedMessageText } from "./QueuedMessageText";
import { resolveThreadOutboxStatus, type ThreadOutboxStatus } from "./ThreadOutboxControl.logic";
import { useThreadOutboxVisibility } from "./useThreadOutboxVisibility";
import { formatVoiceDuration } from "../../speech/formatVoiceDuration";
import { useDiscardExits } from "./useDiscardExits";

const STATUS_HEADERS = {
  unconfirmed: {
    icon: <CircleAlertIcon />,
    label: deliveryNotice.unconfirmed.label,
    variant: "default",
  },
  interrupted: {
    icon: <RotateCwIcon />,
    label: deliveryNotice.interrupted.label,
    variant: "default",
  },
  slow: { icon: <Spinner />, label: deliveryNotice.slow.label, variant: "default" },
  failed: {
    icon: <CircleAlertIcon className="text-error" />,
    label: msg("Not sent"),
    variant: "error",
  },
  editing: { icon: <PencilIcon />, label: msg("Paused while editing"), variant: "default" },
  offline: { icon: <Clock3Icon />, label: deliveryNotice.offline.label, variant: "default" },
  sending: { icon: <Spinner />, label: msg("Sending…"), variant: "default" },
  retrying: { icon: <RotateCwIcon />, label: deliveryNotice.timeout.label, variant: "default" },
  waiting: { icon: <Clock3Icon />, label: msg("Waiting to send"), variant: "default" },
} satisfies Record<
  ThreadOutboxStatus,
  { icon: ReactNode; label: string; variant: "default" | "error" }
>;

export interface ThreadOutboxControlHandle {
  editLatest: (repeat: boolean) => boolean;
}

export function ThreadOutboxControl({
  ref,
  ...props
}: {
  readonly ref?: Ref<ThreadOutboxControlHandle>;
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly scope: string;
  readonly committedIds: ReadonlySet<string>;
  readonly transcribingId: string | undefined;
  readonly onDiscard: (exit: Promise<boolean>) => void;
  readonly inlineIds: ReadonlySet<string>;
  readonly editingMessageId: string | null;
  readonly onEditMessage: (entry: PendingThreadTurn) => Promise<void>;
  readonly onCancelEdit: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const pending = useThreadOutbox().filter(
    (entry) =>
      entry.scope === props.scope &&
      entry.status !== "delivered" &&
      entry.id !== props.transcribingId &&
      !props.committedIds.has(entry.payload.input.message.messageId),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const deliverable = useAtomValue(threadOutboxDeliverableAtom(props.environmentId));
  const {
    listRef: outboxListRef,
    actionable,
    ...exits
  } = useDiscardExits(pending, pending, (entry) => entry.id);
  const status = resolveThreadOutboxStatus({
    head: actionable[0],
    editingMessageId: props.editingMessageId,
    deliverable,
    isSending: webThreadOutbox.isSending,
  });
  const slow = useDelayedStatus(
    actionable[0]?.id ?? "",
    status === "sending" ? true : null,
    SLOW_MESSAGE_DELAY_MS,
  );
  const header = STATUS_HEADERS[status === "sending" && slow ? "slow" : status];
  const open = useThreadOutboxVisibility(
    props.scope,
    exits.items.length > 0,
    !deliverable ||
      props.editingMessageId !== null ||
      pending.some((entry) => entry.status === "failed" || entry.error !== null),
  );

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    const result = await settlePromise(action);
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setError(cause instanceof Error ? cause.message : gt`Could not update the pending message.`);
    }
    setBusy(false);
    return result._tag !== "Failure";
  }

  // Takes the key while the last message is mid-send rather than editing an
  // older one.
  useImperativeHandle(ref, () => ({
    editLatest(repeat) {
      const latest = actionable.at(-1);
      if (!latest) return false;
      if (!repeat && !busy && canEditEntry(latest)) void act(() => props.onEditMessage(latest));
      return true;
    },
  }));

  const visible = open
    ? exits.items
    : exits.items.filter((entry) => !props.inlineIds.has(entry.id));
  if (!visible.length) return null;
  return (
    <section
      aria-label={gt`${plural({ count: actionable.length }, { one: part`${{ count: actionable.length }} pending message`, other: part`${{ count: actionable.length }} pending messages` })}`}
      className="relative mx-auto flex w-full max-w-(--chat-content-max-width) flex-col items-end gap-1 py-2"
    >
      <ol ref={outboxListRef} className="flex w-full flex-col items-end gap-2">
        {visible.map((entry) => {
          const attachmentNames = entry.payload.localAttachments
            .map((file) => file.name)
            .join(", ");
          const isEditing = props.editingMessageId === entry.id;
          const deliveryError = webThreadOutbox.isSending(entry.id)
            ? slow && entry.id === actionable[0]?.id
              ? m(deliveryNotice.slow.detail)
              : null
            : entry.issue
              ? m(deliveryNotice[entry.issue].detail)
              : entry.error;
          return (
            <li
              key={entry.id}
              aria-current={isEditing ? "true" : undefined}
              {...exits.presence(entry.id)}
              className="flex max-w-[80%] flex-col items-end gap-1 transition-[opacity,scale] duration-150 ease-in motion-reduce:transition-none data-ending-style:pointer-events-none data-ending-style:scale-[0.98] data-ending-style:opacity-0"
            >
              {!props.inlineIds.has(entry.id) ? (
                <div
                  className={cn(
                    "min-w-0 rounded-2xl border border-dashed px-3 py-2 text-sm text-muted-foreground",
                    isEditing ? "border-primary/60 text-foreground" : "border-muted-foreground/40",
                  )}
                >
                  {isEditing ? (
                    <span className="sr-only">
                      <T>Editing:</T>{" "}
                    </span>
                  ) : null}
                  <QueuedMessageText
                    threadRef={props.threadRef}
                    text={
                      [
                        queuedMessagePreview(entry.payload.input.message.text),
                        entry.payload.voice
                          ? gt`Voice message · ${{
                              duration: formatVoiceDuration(entry.payload.voice.durationMs),
                            }}`
                          : "",
                      ]
                        .filter(Boolean)
                        .join("\n") || gt`Attachment`
                    }
                  />
                  {attachmentNames ? (
                    <span dir="auto" className="block truncate text-muted-foreground">
                      {attachmentNames}
                    </span>
                  ) : null}
                </div>
              ) : entry.status === "failed" && attachmentNames ? (
                <span dir="auto" className="max-w-full truncate text-xs text-muted-foreground">
                  {attachmentNames}
                </span>
              ) : null}
              {deliveryError ? (
                <p className="text-xs text-muted-foreground">{deliveryError}</p>
              ) : null}
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                {open && entry.id === actionable[0]?.id ? (
                  <span
                    role="status"
                    className={cn(
                      "inline-flex items-center gap-1 [&_svg]:size-3",
                      header.variant === "error" && "text-error",
                    )}
                  >
                    {header.icon}
                    {m(header.label)}
                  </span>
                ) : null}
                {entry.status === "failed" && !isEditing ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      void act(async () => {
                        if (entry.issue === "unconfirmed") {
                          await webThreadOutbox.retryUnconfirmed(entry.id);
                          return;
                        }
                        const threadRef = await replaceThreadOutboxTurn(entry, entry.payload);
                        if (threadRef)
                          void navigate({
                            to: "/$environmentId/$threadId",
                            params: threadRef,
                            replace: true,
                          });
                      });
                    }}
                  >
                    <T context="verb, sends the message again">Retry</T>
                  </Button>
                ) : null}
                {isEditing ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={gt`Cancel editing pending message`}
                    disabled={busy}
                    onClick={() => props.onCancelEdit()}
                  >
                    <T>Cancel</T>
                  </Button>
                ) : canEditEntry(entry) ? (
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={
                      entry.payload.voice && entry.status === "failed"
                        ? gt`Edit text and remove recording`
                        : gt`Edit pending message`
                    }
                    disabled={busy || props.editingMessageId !== null}
                    onClick={() => {
                      void act(() => props.onEditMessage(entry));
                    }}
                  >
                    <PencilIcon />
                  </Button>
                ) : null}
                {!isEditing && canChangeEntry(entry) ? (
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Cancel pending message`}
                    disabled={busy}
                    onClick={() => {
                      const exit = exits.discard(entry, () =>
                        act(() => cancelThreadOutboxTurn(entry)),
                      );
                      props.onDiscard(exit);
                      void exit.then((cancelled) => {
                        if (!cancelled) return;
                        if (entry.payload.draftId) {
                          const draftId = DraftId.make(entry.payload.draftId);
                          const draft = useComposerDraftStore.getState().getDraftSession(draftId);
                          if (draft)
                            restoreFailedBackgroundDraftThread(
                              draftId,
                              draft,
                              entry.status === "failed" ? newThreadId() : draft.threadId,
                            );
                          void navigate({ to: "/draft/$draftId", params: { draftId } });
                        } else if (entry.payload.input.bootstrap?.createThread) {
                          void navigate({ to: "/" });
                        }
                      });
                    }}
                  >
                    <XIcon />
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {error ? (
        <p role="alert" className="px-2 text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function canChangeEntry(entry: PendingThreadTurn) {
  const { voice, provisionalWorkspace } = entry.payload;
  return (
    !entry.attempted ||
    entry.status === "failed" ||
    voice !== undefined ||
    provisionalWorkspace !== undefined
  );
}

function canEditEntry(entry: PendingThreadTurn) {
  const { voice, provisionalWorkspace, input } = entry.payload;
  return (
    canChangeEntry(entry) &&
    entry.issue !== "unconfirmed" &&
    // A recording sent on its own has no text to edit, and one being transcribed needs its text.
    (voice === undefined || input.message.text !== "") &&
    ((voice === undefined && provisionalWorkspace === undefined) ||
      !webThreadOutbox.isSending(entry.id))
  );
}
