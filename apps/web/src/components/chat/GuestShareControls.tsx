import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadStructure } from "@supaterm/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  GUEST_ACCESS_COPY,
  GUEST_CONTROL_WARNING,
  GUEST_DURATION_COPY,
  GUEST_DURATIONS,
  guestLinkPause,
  guestShareLevels,
  isCreatedGuestShareLive,
  resolveGuestShareChoice,
} from "@supaterm/client-runtime/state/guest-share";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId, GuestShareId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  type GuestShareAccess,
  type GuestShareDuration,
  type ThreadGuestShare,
  guestShareAccess,
} from "@supaterm/contracts/guestShare";
import { msg, T, useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, LinkIcon, SmartphoneIcon, TriangleAlertIcon } from "@supaterm/icons";
import { useId, useRef, useState } from "react";
import * as Atom from "effect/reactivity/Atom";

import { type ClipboardTarget, useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { cn } from "~/lib/utils";
import { useQuietThreadProjection, useThreadUpdatedAt } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DialogWindow } from "../DialogWindow";
import { Alert, AlertDescription } from "../ui/alert";
import { showAnchoredCopyErrorToast } from "../ui/anchoredCopyToast";
import { Button, InlineButton } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { guestShareDialog } from "./guestShareDialogState";

const NO_THREAD = Atom.make(null);
const selectGuestShare = (thread: EnvironmentThreadStructure | null) =>
  thread?.projection.thread.guestShare ?? null;

function useThreadGuestShare(threadRef: ScopedThreadRef | null): ThreadGuestShare | null {
  return useAtomValue(
    threadRef === null ? NO_THREAD : environmentThreadDetails.quietThreadAtom(threadRef),
    selectGuestShare,
  );
}

const GUEST_LINK_CLIPBOARD_TARGET: ClipboardTarget = {
  target: "guest link",
  unavailableMessage: msg("Clipboard API is unavailable while copying the link."),
  failureMessage: msg("Failed to copy the link to the clipboard."),
};

function useGuestShareLevels(environmentId: EnvironmentId) {
  const canCreate = useAtomValue(serverEnvironment.createGuestShare.permissionAtom(environmentId));
  const mayOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  return guestShareLevels(canCreate, mayOperate, config ?? undefined);
}

export function GuestShareDialogHost() {
  const request = useAtomValue(guestShareDialog.atom);
  if (request === null) return null;
  const close = () => guestShareDialog.close(request);
  return (
    <DialogWindow key={request.id} onWindowClosed={close}>
      <GuestShareDialog threadRef={request.threadRef} onClose={close} />
    </DialogWindow>
  );
}

type CreateState =
  | { readonly status: "idle" }
  | { readonly status: "creating" }
  | { readonly status: "created"; readonly url: string; readonly share: ThreadGuestShare }
  | { readonly status: "failed"; readonly message: string };

function GuestShareDialog({
  threadRef,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  // Opened from the thread list, the thread loads only now. Until it does, a live link is unknown
  // and a new link would end it unannounced.
  const thread = useQuietThreadProjection(threadRef)?.projection.thread ?? null;
  const updatedAt = useThreadUpdatedAt(threadRef);
  const share = thread?.guestShare ?? null;
  const expired = useDeadlinePassed(share === null ? null : Date.parse(share.expiresAt));
  const activeShare = expired ? null : share;
  const levels = useGuestShareLevels(threadRef.environmentId);
  const accessLabelId = useId();
  const durationLabelId = useId();
  const [picked, setPicked] = useState<GuestShareAccess | null>(null);
  const [pickedDuration, setPickedDuration] = useState<GuestShareDuration | null>(null);
  const picksDuration =
    useAtomValue(serverEnvironment.configValueAtom(threadRef.environmentId))?.environment
      .capabilities.guestLinkDurations === true;
  const { access, duration, replaces } = resolveGuestShareChoice({
    share: activeShare,
    picked,
    pickedDuration,
    levels,
  });
  const createGuestShare = useAtomCommand(serverEnvironment.createGuestShare, {
    reportFailure: false,
  });
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: GUEST_LINK_CLIPBOARD_TARGET,
  });
  const [requested, setState] = useState<CreateState>({ status: "idle" });
  // Another device can end the link while this dialog shows it.
  const state =
    requested.status === "created" && !isCreatedGuestShareLive(requested.share, share, updatedAt)
      ? ({ status: "idle" } as const)
      : requested;
  const creating = state.status === "creating";
  const creatable = levels.length > 0 && thread !== null && !creating;

  const create = async () => {
    setState({ status: "creating" });
    const result = await createGuestShare({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        access,
        ...(picksDuration ? { duration } : {}),
      },
    });
    if (result._tag === "Success") {
      setState({ status: "created", url: result.value.url, share: result.value.share });
      return;
    }
    if (isAtomCommandInterrupted(result)) {
      setState({ status: "idle" });
      return;
    }
    const error = squashAtomCommandFailure(result);
    setState({
      status: "failed",
      message: error instanceof Error ? error.message : gt`Could not create the link.`,
    });
  };
  const pick = (next: GuestShareAccess) => {
    setPicked(next);
    setState({ status: "idle" });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !creating) onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (state.status === "created") copyToClipboard(state.url);
            else if (creatable) void create();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Open on another device</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Use this link to open the thread in a browser on your phone or another computer.
                Anyone who has the link sees the whole thread, including command output and the
                agent&apos;s reasoning.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <RadioGroup
                aria-labelledby={accessLabelId}
                value={access}
                disabled={creating}
                onValueChange={(next) => pick(next)}
              >
                <span id={accessLabelId} className="sr-only">
                  <T>What the link allows</T>
                </span>
                <div className="divide-y divide-border overflow-hidden rounded-xl border">
                  {levels.map((level) => (
                    <label
                      key={level}
                      className="flex cursor-pointer items-center gap-3 px-3.5 py-2.5 hover:bg-muted/50 has-checked:bg-primary/5 has-disabled:cursor-default has-disabled:opacity-60"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">
                          {m(GUEST_ACCESS_COPY[level].label)}
                        </span>
                        <span className="block text-pretty text-xs leading-5 text-muted-foreground">
                          {m(GUEST_ACCESS_COPY[level].description)}
                        </span>
                      </span>
                      <Radio value={level} />
                    </label>
                  ))}
                </div>
              </RadioGroup>
              {picksDuration ? (
                <div className="flex items-center justify-between gap-4">
                  <span id={durationLabelId} className="text-sm font-medium">
                    <T>Expires after</T>
                  </span>
                  <ToggleGroup
                    aria-labelledby={durationLabelId}
                    value={[duration]}
                    disabled={creating}
                    onValueChange={(next) => {
                      const value = GUEST_DURATIONS.find((option) => option === next[0]);
                      if (value === undefined) return;
                      setPickedDuration(value);
                      setState({ status: "idle" });
                    }}
                  >
                    {GUEST_DURATIONS.map((option) => (
                      <Toggle key={option} value={option}>
                        {m(GUEST_DURATION_COPY[option])}
                      </Toggle>
                    ))}
                  </ToggleGroup>
                </div>
              ) : null}
              {access === "send" ? (
                <Alert variant="warning">
                  <TriangleAlertIcon />
                  <AlertDescription>{m(GUEST_CONTROL_WARNING)}</AlertDescription>
                </Alert>
              ) : null}
              {state.status === "created" ? (
                <Input
                  data-broadcast-field
                  readOnly
                  aria-label={gt({ context: "noun, the field holding the link" })`Link`}
                  value={state.url}
                  onFocus={(event) => event.currentTarget.select()}
                />
              ) : null}
              {state.status === "failed" ? (
                <p role="alert" className="text-destructive text-sm">
                  {state.message}
                </p>
              ) : (
                <p className="text-muted-foreground text-xs text-pretty">
                  {thread === null
                    ? gt`Checking for an active link…`
                    : replaces && state.status !== "created"
                      ? gt`A new link ends the current one.`
                      : gt`The link works while your computer is on.`}
                </p>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={creating}>
              {state.status === "created" ? (
                <T context="button that closes the dialog">Done</T>
              ) : (
                <T>Cancel</T>
              )}
            </Button>
            {state.status === "created" ? (
              <Button size="sm" type="submit">
                {isCopied ? <CheckIcon /> : <CopyIcon />}
                {isCopied ? gt`Copied` : gt`Copy link`}
              </Button>
            ) : (
              <Button size="sm" type="submit" disabled={!creatable}>
                {creating
                  ? gt`Creating link…`
                  : activeShare === null || replaces
                    ? gt`Create link`
                    : gt`Get link`}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

export function GuestShareIndicator({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const share = useThreadGuestShare(threadRef);
  if (share === null) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 text-muted-foreground text-xs">
      <GuestShareStatus key={share.id} threadRef={threadRef} share={share} />
      <InlineButton
        tone="muted"
        touchTarget="padded"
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
        <T>Turn off link</T>
      </InlineButton>
    </div>
  );
}

export function StopSharingButton({
  threadRef,
  shareId,
  onStopped,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly shareId: GuestShareId;
  readonly onStopped?: () => void;
}) {
  const gt = useGT();
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const closeGuestShare = useOrchestrationCommand(threadEnvironment.closeGuestShare, {
    label: "stop guest share",
  });
  const [closing, setClosing] = useState(false);
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      disabled={closing || !canOperate}
      onClick={async () => {
        setClosing(true);
        const result = await closeGuestShare({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId, shareId },
        });
        setClosing(false);
        if (result._tag === "Success") onStopped?.();
        else if (!isAtomCommandInterrupted(result)) {
          toastManager.add(
            stackedThreadToast({ type: "error", title: gt`Could not stop sharing` }),
          );
        }
      }}
    >
      <T>Stop sharing</T>
    </Button>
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
  const expired = useDeadlinePassed(Date.parse(share.expiresAt));
  const levels = useGuestShareLevels(threadRef.environmentId);
  const access = guestShareAccess(share);
  // The share stays on the thread after it expires, until the owner clears it.
  const config = useAtomValue(serverEnvironment.configValueAtom(threadRef.environmentId));
  const pause = guestLinkPause(config ?? undefined);
  const label = expired
    ? gt`Link expired`
    : pause !== null
      ? gt`Link paused`
      : gt`Link on: ${{ access: m(GUEST_ACCESS_COPY[access].label) }}`;
  if (!expired && pause === null && levels.includes(access)) {
    return <CopyGuestLinkButton threadRef={threadRef} share={share} label={label} />;
  }
  return (
    <>
      <SmartphoneIcon aria-hidden className="size-3.5" />
      {!expired && pause !== null ? (
        <SharedTooltipTrigger
          side="bottom"
          label={m(pause)}
          render={<span tabIndex={0} aria-description={m(pause)} />}
        >
          {label}
        </SharedTooltipTrigger>
      ) : (
        <span>{label}</span>
      )}
    </>
  );
}

function CopyGuestLinkButton({
  threadRef,
  share,
  label,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly share: ThreadGuestShare;
  readonly label: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const ref = useRef<HTMLButtonElement>(null);
  const createGuestShare = useAtomCommand(serverEnvironment.createGuestShare, {
    reportFailure: false,
  });
  const { copyPendingTextToClipboard, isCopied } = useCopyToClipboard({
    target: GUEST_LINK_CLIPBOARD_TARGET,
    onError: (error) => showAnchoredCopyErrorToast(ref, error, m),
  });
  // Clients never hold the link itself. Asked for by id, the server returns it and never makes one.
  const readLink = async () => {
    const result = await createGuestShare({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, access: guestShareAccess(share), shareId: share.id },
    });
    if (result._tag === "Success") return result.value.url;
    const error = squashAtomCommandFailure(result);
    throw error instanceof Error ? error : new Error(gt`Could not get the link.`);
  };
  return (
    <SharedTooltipTrigger
      render={
        <Button
          ref={ref}
          size="xs"
          variant="ghost"
          aria-label={isCopied ? gt`Copied` : gt`${{ status: label }}. Copy link`}
          onClick={() => {
            if (!isCopied) copyPendingTextToClipboard(readLink());
          }}
        />
      }
      label={isCopied ? gt`Copied` : gt`Copy link`}
    >
      {isCopied ? <CheckIcon /> : <LinkIcon />}
      <span className="grid text-start">
        <span className={cn("col-start-1 row-start-1", isCopied && "invisible")}>{label}</span>
        {isCopied ? <span className="col-start-1 row-start-1">{gt`Copied`}</span> : null}
      </span>
    </SharedTooltipTrigger>
  );
}
