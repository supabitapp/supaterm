import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadStructure } from "@supaterm/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  GUEST_ACCESS_COPY,
  GUEST_FULL_ACCESS_WARNING,
  GUEST_VIA_COPY,
  guestShareLevels,
  guestShareVia,
  guestShareVias,
} from "@supaterm/client-runtime/state/guest-share";
import {
  AuthOrchestrationOperateScope,
  type GuestShareAccess,
  guestShareAccess,
  type GuestShareVia,
  type ScopedThreadRef,
  type ThreadGuestShare,
} from "@supaterm/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, TriangleAlertIcon, UserIcon } from "@supaterm/icons";
import { useId, useState } from "react";
import { Atom } from "effect/reactivity";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { useQuietThreadProjection } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DialogWindow } from "../DialogWindow";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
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
import { Radio, RadioGroup } from "../ui/radio-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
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
  | { readonly status: "created"; readonly url: string }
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
  const share = thread?.guestShare ?? null;
  const expired = useDeadlinePassed(share === null ? null : Date.parse(share.expiresAt));
  const activeShare = expired ? null : share;
  const canCreate = useAtomValue(
    serverEnvironment.createGuestShare.permissionAtom(threadRef.environmentId),
  );
  const mayOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const config = useAtomValue(serverEnvironment.configValueAtom(threadRef.environmentId));
  const levels = guestShareLevels(canCreate, mayOperate, config ?? undefined);
  const vias = guestShareVias(config ?? undefined);
  const accessLabelId = useId();
  const viaLabelId = useId();
  // Until the owner picks, the dialog shows the live link's settings.
  const [picked, setPicked] = useState<{
    readonly access?: GuestShareAccess;
    readonly via?: GuestShareVia;
  }>({});
  const liveAccess = activeShare === null ? "view" : guestShareAccess(activeShare);
  const liveVia = activeShare === null ? vias[0] : guestShareVia(activeShare);
  const access = picked.access ?? liveAccess;
  const via = picked.via ?? (liveVia !== undefined && vias.includes(liveVia) ? liveVia : vias[0]);
  const replaces = activeShare !== null && (access !== liveAccess || via !== liveVia);
  const createGuestShare = useAtomCommand(serverEnvironment.createGuestShare, {
    reportFailure: false,
  });
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "guest link",
      unavailableMessage: msg("Clipboard API is unavailable while copying guest link."),
      failureMessage: msg("Failed to copy guest link to the clipboard."),
    },
  });
  const [state, setState] = useState<CreateState>({ status: "idle" });
  const creating = state.status === "creating";
  const creatable = canCreate && thread !== null && !creating;

  const create = async () => {
    setState({ status: "creating" });
    const result = await createGuestShare({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, access, ...(via === undefined ? {} : { via }) },
    });
    if (result._tag === "Success") {
      setState({ status: "created", url: result.value.url });
      return;
    }
    if (isAtomCommandInterrupted(result)) {
      setState({ status: "idle" });
      return;
    }
    const error = squashAtomCommandFailure(result);
    setState({
      status: "failed",
      message: error instanceof Error ? error.message : gt`Could not create a share link.`,
    });
  };
  const pick = (next: typeof picked) => {
    setPicked({ ...picked, ...next });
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
              <T>Share thread</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Everyone with the link sees the whole thread, including command output and the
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
                onValueChange={(next) => pick({ access: next })}
              >
                <span id={accessLabelId} className="sr-only">
                  <T>What people with the link can do</T>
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
              {vias.length > 1 && via !== undefined ? (
                <div className="flex flex-col gap-1.5">
                  <span id={viaLabelId} className="text-sm font-medium">
                    <T>Who can open it</T>
                  </span>
                  <Select
                    value={via}
                    disabled={creating}
                    onValueChange={(next) => {
                      if (next !== null) pick({ via: next });
                    }}
                  >
                    <SelectTrigger aria-labelledby={viaLabelId}>
                      <SelectValue>{m(GUEST_VIA_COPY[via].label)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {vias.map((option) => (
                        <SelectItem key={option} value={option}>
                          {m(GUEST_VIA_COPY[option].label)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <p className="text-xs text-pretty text-muted-foreground">
                    {m(GUEST_VIA_COPY[via].description)}
                  </p>
                </div>
              ) : null}
              {access === "send" && thread?.runtimeMode === "full-access" ? (
                <Alert variant="warning">
                  <TriangleAlertIcon />
                  <AlertDescription>{m(GUEST_FULL_ACCESS_WARNING)}</AlertDescription>
                </Alert>
              ) : null}
              {state.status === "created" ? (
                <Input
                  data-broadcast-field
                  readOnly
                  aria-label={gt`Share link`}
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
                      : gt`The link works for 24 hours, while your computer is on.`}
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

/** Header status for a shared thread, with the way to end the share. */
export function GuestShareIndicator({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const share = useThreadGuestShare(threadRef);
  const closeGuestShare = useOrchestrationCommand(threadEnvironment.closeGuestShare, {
    label: "stop guest share",
  });
  const [closing, setClosing] = useState(false);
  if (share === null) return null;
  return (
    <div className="flex shrink-0 items-center gap-1 text-muted-foreground text-xs">
      <UserIcon aria-hidden className="size-3.5" />
      <GuestShareStatus share={share} />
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

function GuestShareStatus({ share }: { readonly share: ThreadGuestShare }) {
  const gt = useGT();
  const m = useMessages();
  const expired = useDeadlinePassed(Date.parse(share.expiresAt));
  // The share stays on the thread after it expires, until the owner clears it.
  return (
    <span>
      {expired
        ? gt`Share link expired`
        : gt`Shared: ${{ access: m(GUEST_ACCESS_COPY[guestShareAccess(share)].label) }}`}
    </span>
  );
}
