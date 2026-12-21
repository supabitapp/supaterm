import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadStructure } from "@supaterm/client-runtime/state/shell";
import {
  GUEST_ACCESS_COPY,
  guestMessagePreview,
  guestsHereLabel,
} from "@supaterm/client-runtime/state/guest-share";
import {
  AuthOrchestrationOperateScope,
  type ChatAttachment,
  type EnvironmentId,
  type GuestMessageId,
  type GuestShareAccess,
  guestShareAccess,
  type GuestShareGuest,
  type GuestShareTarget,
  type ScopedThreadRef,
  type ThreadGuestShare,
} from "@supaterm/contracts";
import { T, useGT, useMessages, plural, part } from "gt-react";
import { UserIcon } from "@supaterm/icons";
import { useState } from "react";
import { Atom } from "effect/reactivity";

import { useDeadlinePassed } from "~/hooks/useDeadline";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { cn } from "~/lib/utils";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { Button } from "../ui/button";
import { useAssetUrls } from "~/assets/assetUrls";
import { type ChatFileAttachment, isImageAttachment } from "../../types";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "./ExpandedImagePreview";
import { GuestMessageAttachments } from "./GuestMessageAttachments";
import { GuestMessageName, guestBubbleClassName } from "./guestMessageStyle";
import { openGuestShareDialog } from "./guestShareDialogState";

const NOBODY: ReadonlyArray<GuestShareGuest> = [];
const NO_THREAD = Atom.make(null);
const selectGuestShare = (thread: EnvironmentThreadStructure | null) =>
  thread?.projection.thread.guestShare ?? null;

function useThreadGuestShare(threadRef: ScopedThreadRef | null): ThreadGuestShare | null {
  return useAtomValue(
    threadRef === null ? NO_THREAD : environmentThreadDetails.quietThreadAtom(threadRef),
    selectGuestShare,
  );
}

/** What the thread's link lets guests do right now, or null when nobody can open it. */
export function useGuestShareAccess(share: ThreadGuestShare | null): GuestShareAccess | null {
  const sendUntil = share?.sendUntil === undefined ? null : Date.parse(share.sendUntil);
  const sendEnded = useDeadlinePassed(sendUntil);
  return guestShareAccess(share, sendEnded ? Number.POSITIVE_INFINITY : 0);
}

export function useGuestsHere(
  environmentId: EnvironmentId,
  target: GuestShareTarget | null,
): ReadonlyArray<GuestShareGuest> {
  const { data } = useEnvironmentQuery(
    target === null ? null : serverEnvironment.guestSharePresence({ environmentId, input: target }),
  );
  return data?.guests ?? NOBODY;
}

/** Header status for a shared thread. It opens the link's settings, beside a way to end it. */
export function GuestShareIndicator({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const share = useThreadGuestShare(threadRef);
  const closeGuestShare = useOrchestrationCommand(threadEnvironment.closeGuestShare, {
    label: "stop guest share",
  });
  const [closing, setClosing] = useState(false);
  if (share === null) return null;
  return (
    <div className="flex shrink-0 items-center gap-1 text-muted-foreground text-xs">
      {share.permission === undefined ? (
        <span>
          <T>Guest link expired</T>
        </span>
      ) : (
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label={gt`Sharing settings`}
          onClick={() => openGuestShareDialog(threadRef)}
        >
          <UserIcon />
          <GuestShareStatus threadRef={threadRef} share={share} />
        </Button>
      )}
      <Button
        size="xs"
        variant="ghost-muted"
        disabled={closing}
        onClick={async () => {
          setClosing(true);
          await closeGuestShare({
            environmentId: threadRef.environmentId,
            input: { threadId: threadRef.threadId },
          });
          setClosing(false);
        }}
      >
        <T>Stop sharing</T>
      </Button>
    </div>
  );
}

function GuestShareStatus({
  threadRef,
  share,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly share: ThreadGuestShare;
}) {
  const gt = useGT();
  const m = useMessages();
  const access = useGuestShareAccess(share);
  const { length: count } = useGuestsHere(threadRef.environmentId, {
    threadId: threadRef.threadId,
    shareId: share.id,
  });
  return (
    <span className="tabular-nums">
      {count === 0 ? gt`Shared` : m(guestsHereLabel(count))}
      {access === null ? null : <> · {m(GUEST_ACCESS_COPY[access].label)}</>}
    </span>
  );
}

/**
 * A guest's messages wait at the end of the timeline until the owner sends or dismisses each one.
 * Sent ones then show in the timeline as normal user messages with the guest's name.
 */
export function GuestPendingMessages({
  threadRef,
  onImageExpand,
  onFileOpen,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
  readonly onFileOpen: (attachment: ChatFileAttachment) => void;
}) {
  const gt = useGT();
  const share = useThreadGuestShare(threadRef);
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const resolveGuestMessage = useOrchestrationCommand(threadEnvironment.resolveGuestMessage, {
    label: "resolve guest message",
  });
  const [busyIds, setBusyIds] = useState<ReadonlySet<GuestMessageId>>(new Set());
  // A long message shows its start. The owner opens it before it can be sent, so nothing
  // reaches the agent unread.
  const [openedIds, setOpenedIds] = useState<ReadonlySet<GuestMessageId>>(new Set());
  const pending = share?.messages.filter((message) => message.status === "pending") ?? [];
  // The files are the thread's attachments, which the owner's environment serves like any other.
  const images = pending.flatMap((message) => message.attachments ?? []).filter(isImageAttachment);
  const imageUrls = useAssetUrls(
    threadRef.environmentId,
    images.map((image) => ({ _tag: "attachment" as const, attachmentId: image.id })),
  );
  const imageUrlById = new Map(
    images.flatMap((image, index) => {
      const url = imageUrls[index];
      return url ? [[image.id, url] as const] : [];
    }),
  );
  if (share === null || pending.length === 0) return null;
  const openImage = (attachment: ChatAttachment) => {
    const preview = buildExpandedImagePreview(
      images.map((image) => ({ ...image, previewUrl: imageUrlById.get(image.id) ?? "" })),
      attachment.id,
    );
    if (preview) onImageExpand(preview);
  };

  const resolve = async (guestMessageId: GuestMessageId, decision: "send" | "dismiss") => {
    setBusyIds((ids) => new Set(ids).add(guestMessageId));
    await resolveGuestMessage({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, guestMessageId, decision },
    });
    setBusyIds((ids) => {
      const next = new Set(ids);
      next.delete(guestMessageId);
      return next;
    });
  };

  return (
    <ol
      className="chat-content-lane flex flex-col gap-4 pb-4"
      aria-label={gt`${plural(
        { count: pending.length },
        {
          one: part`${{ count: pending.length }} guest message waiting`,
          other: part`${{ count: pending.length }} guest messages waiting`,
        },
      )}`}
      aria-live="polite"
    >
      {pending.map((message) => {
        const busy = busyIds.has(message.id);
        const preview = openedIds.has(message.id) ? null : guestMessagePreview(message.text);
        const guestName = message.guest?.name ?? share.guestName ?? gt`Guest`;
        return (
          <li key={message.id} className="flex flex-col items-end gap-1">
            <GuestMessageName name={guestName} />
            <div
              className={cn(
                "flex min-w-0 max-w-[80%] flex-col gap-2 rounded-2xl p-3 text-foreground",
                guestBubbleClassName(true),
              )}
            >
              <GuestMessageAttachments
                attachments={message.attachments ?? []}
                imageUrl={(attachment) => imageUrlById.get(attachment.id)}
                onOpenImage={openImage}
                onOpenFile={onFileOpen}
              />
              {message.text ? (
                <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {preview ?? message.text}
                </p>
              ) : null}
            </div>
            {canOperate ? (
              <div className="flex items-center gap-1 pe-1">
                <Button
                  size="xs"
                  variant="ghost-muted"
                  disabled={busy}
                  aria-label={gt`Dismiss message from ${{ guestName }}`}
                  onClick={() => void resolve(message.id, "dismiss")}
                >
                  <T>Dismiss</T>
                </Button>
                {preview === null ? (
                  <Button
                    size="xs"
                    disabled={busy}
                    aria-label={gt`Send message from ${{ guestName }}`}
                    onClick={() => void resolve(message.id, "send")}
                  >
                    <T>Send</T>
                  </Button>
                ) : (
                  <Button
                    size="xs"
                    onClick={() => setOpenedIds((ids) => new Set(ids).add(message.id))}
                  >
                    {gt`Show all`}
                  </Button>
                )}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
