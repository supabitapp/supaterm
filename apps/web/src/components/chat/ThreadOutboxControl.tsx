import { msg, T, useGT, useMessages, plural, part } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@supaterm/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { CircleAlertIcon, Clock3Icon, PencilIcon, RotateCwIcon, XIcon } from "@supaterm/icons";
import { type ReactNode, type Ref, useImperativeHandle, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { replaceComposerContextReferences } from "@supaterm/shared/composerContextReferences";
import { settlePromise, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";

import { deliveryNotice, SLOW_MESSAGE_DELAY_MS } from "@supaterm/client-runtime/thread-outbox";
import { useDelayedStatus } from "../../hooks/useDelayedStatus";
import { cn, newThreadId } from "../../lib/utils";
import {
  DraftId,
  restoreFailedBackgroundDraftThread,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { useEnvironmentConnected } from "../../state/environments";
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
import { ComposerBanner, type ComposerBannerVariant } from "./ComposerBanner";
import { resolveThreadOutboxStatus, type ThreadOutboxStatus } from "./ThreadOutboxControl.logic";
import { useThreadOutboxVisibility } from "./useThreadOutboxVisibility";
import { formatVoiceDuration } from "../../speech/formatVoiceDuration";
import { AnimatedHeight } from "../AnimatedHeight";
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
  { icon: ReactNode; label: string; variant: ComposerBannerVariant }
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
  readonly threadId: ThreadId;
  readonly transcribingId: string | undefined;
  readonly editingMessageId: string | null;
  readonly onEditMessage: (entry: PendingThreadTurn) => Promise<void>;
  readonly onCancelEdit: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const entries = useThreadOutbox();
  const scope = scopedThreadKey(scopeThreadRef(props.environmentId, props.threadId));
  const pending = entries.filter(
    (entry) =>
      entry.scope === scope && entry.status !== "delivered" && entry.id !== props.transcribingId,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const connected = useEnvironmentConnected(props.environmentId);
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
    scope,
    exits.items.length > 0,
    !connected ||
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

  return (
    <ComposerBanner.Drawer open={open}>
      <ComposerBanner.Root
        role="region"
        aria-label={gt`${plural({ count: actionable.length }, { one: part`${{ count: actionable.length }} pending message`, other: part`${{ count: actionable.length }} pending messages` })}`}
        variant={header.variant}
      >
        <ComposerBanner.Row>
          <ComposerBanner.Icon>{header.icon}</ComposerBanner.Icon>
          <ComposerBanner.Content role="status" className="text-muted-foreground">
            {m(header.label)}
          </ComposerBanner.Content>
          {actionable.length > 1 ? (
            <ComposerBanner.Actions>
              <ComposerBanner.Count>{actionable.length}</ComposerBanner.Count>
            </ComposerBanner.Actions>
          ) : null}
        </ComposerBanner.Row>
        <ComposerBanner.Scroll className="max-h-56">
          <AnimatedHeight animateKey={exits.items.map((entry) => entry.id).join(" ")}>
            <ComposerBanner.Children render={<ol ref={outboxListRef} />}>
              {exits.items.map((entry) => {
                const isEditing = props.editingMessageId === entry.id;
                const deliveryError = webThreadOutbox.isSending(entry.id)
                  ? slow && entry.id === actionable[0]?.id
                    ? m(deliveryNotice.slow.detail)
                    : null
                  : entry.issue
                    ? m(deliveryNotice[entry.issue].detail)
                    : entry.error;
                return (
                  <ComposerBanner.Row
                    render={<li />}
                    key={entry.id}
                    aria-current={isEditing ? "true" : undefined}
                    {...exits.presence(entry.id)}
                    className={cn(
                      "transition-[opacity,scale] duration-150 ease-in motion-reduce:transition-none data-ending-style:pointer-events-none data-ending-style:scale-[0.98] data-ending-style:opacity-0",
                      isEditing && "rounded-sm bg-accent text-accent-foreground",
                    )}
                  >
                    <ComposerBanner.Icon />
                    <ComposerBanner.Content className="text-foreground/80">
                      <span className="min-w-0 flex-1">
                        <span dir="auto" className="block truncate">
                          {isEditing ? (
                            <span className="sr-only">
                              <T>Editing:</T>{" "}
                            </span>
                          ) : null}
                          {entry.payload.voice
                            ? gt`Voice message · ${{
                                duration: formatVoiceDuration(entry.payload.voice.durationMs),
                              }}`
                            : replaceComposerContextReferences(
                                entry.payload.input.message.text,
                                (reference) => reference.label,
                              ) || gt`Attachment`}
                        </span>
                        {deliveryError ? (
                          <span className="block text-muted-foreground">{deliveryError}</span>
                        ) : null}
                        {entry.payload.localAttachments.length > 0 ? (
                          <span dir="auto" className="block truncate text-muted-foreground">
                            {entry.payload.localAttachments
                              .map((attachment) => attachment.name)
                              .join(", ")}
                          </span>
                        ) : null}
                      </span>
                    </ComposerBanner.Content>
                    <ComposerBanner.Actions>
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
                      ) : (
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt`Edit pending message`}
                          disabled={busy || !canEditEntry(entry) || props.editingMessageId !== null}
                          onClick={() => {
                            void act(() => props.onEditMessage(entry));
                          }}
                        >
                          <PencilIcon />
                        </Button>
                      )}
                      {!isEditing ? (
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt`Cancel pending message`}
                          disabled={busy || !canCancelEntry(entry)}
                          onClick={() => {
                            void exits
                              .discard(entry, () => act(() => cancelThreadOutboxTurn(entry)))
                              .then((cancelled) => {
                                if (!cancelled) return;
                                if (entry.payload.draftId) {
                                  const draftId = DraftId.make(entry.payload.draftId);
                                  const draft = useComposerDraftStore
                                    .getState()
                                    .getDraftSession(draftId);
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
                    </ComposerBanner.Actions>
                  </ComposerBanner.Row>
                );
              })}
            </ComposerBanner.Children>
          </AnimatedHeight>
        </ComposerBanner.Scroll>
        {error ? (
          <p role="alert" className="px-2 text-destructive">
            {error}
          </p>
        ) : null}
      </ComposerBanner.Root>
    </ComposerBanner.Drawer>
  );
}

function canChangeEntry(entry: PendingThreadTurn) {
  return !entry.attempted || entry.status === "failed";
}

function canCancelEntry(entry: PendingThreadTurn) {
  return canChangeEntry(entry) || entry.payload.voice !== undefined;
}

function canEditEntry(entry: PendingThreadTurn) {
  return (
    canChangeEntry(entry) && entry.issue !== "unconfirmed" && entry.payload.voice === undefined
  );
}
