import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  canShareOverRelay,
  GUEST_ACCESS_COPY,
  GUEST_ROUTE_COPY,
  GUEST_SEND_WARNING,
  guestShareLevels,
  guestsHereLabel,
} from "@supaterm/client-runtime/state/guest-share";
import {
  AuthOrchestrationOperateScope,
  type GuestShareAccess,
  type ScopedThreadRef,
  type ThreadGuestShare,
} from "@supaterm/contracts";
import { CheckIcon, CopyIcon } from "@supaterm/icons";
import { msg, T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { ensureLocalApi } from "~/localApi";
import { useQuietThreadProjection } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DialogWindow } from "../DialogWindow";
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
import { useGuestShareAccess, useGuestsHere } from "./GuestShareControls";
import { guestShareDialog } from "./guestShareDialogState";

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

function GuestShareDialog({
  threadRef,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  // Opened from the thread list, the thread loads only now. Until it does, a live link is unknown.
  const thread = useQuietThreadProjection(threadRef);
  const share = thread?.projection.thread.guestShare ?? null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Share thread</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Guests see the thread as you do, including command output and the agent&apos;s
              reasoning.
            </T>
          </DialogDescription>
        </DialogHeader>
        {share?.permission === undefined || share === null ? (
          <NewLink threadRef={threadRef} loading={thread === null} onClose={onClose} />
        ) : (
          <LiveLink key={share.id} threadRef={threadRef} share={share} onClose={onClose} />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function useGuestShareLevels(threadRef: ScopedThreadRef) {
  const canCreate = useAtomValue(
    serverEnvironment.createGuestShare.permissionAtom(threadRef.environmentId),
  );
  const mayOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const config = useAtomValue(serverEnvironment.configValueAtom(threadRef.environmentId));
  return guestShareLevels(canCreate, mayOperate, config ?? undefined);
}

/** Runs one change to the link at a time and keeps why the last one failed. */
function useLinkChange() {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async <Input,>(
    run: (input: Input) => Promise<Parameters<typeof isAtomCommandInterrupted>[0]>,
    input: Input,
  ) => {
    setBusy(true);
    setError(null);
    const result = await run(input);
    setBusy(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const cause = squashAtomCommandFailure(result);
    setError(cause instanceof Error ? cause.message : gt`Could not change the link.`);
  };
  return { busy, error, change };
}

function NewLink({
  threadRef: { environmentId, threadId },
  threadRef,
  loading,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly loading: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const levels = useGuestShareLevels(threadRef);
  const [access, setAccess] = useState<GuestShareAccess>("view");
  const relayAvailable = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    canShareOverRelay,
  );
  const [route, setRoute] = useState<"relay" | "tailnet">("relay");
  const viaRelay = relayAvailable && route === "relay";
  const createGuestShare = useAtomCommand(serverEnvironment.createGuestShare, {
    reportFailure: false,
  });
  const { busy, error, change } = useLinkChange();
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void change(createGuestShare, {
          environmentId,
          input: { threadId, access, ...(viaRelay ? { viaRelay: true } : {}) },
        });
      }}
    >
      <DialogPanel>
        <AccessChoice levels={levels} value={access} disabled={busy} onChange={setAccess} />
        {relayAvailable ? (
          <RadioGroup
            aria-label={gt`Connection`}
            value={route}
            disabled={busy}
            onValueChange={setRoute}
          >
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Radio value="relay" />
                {gt`Encrypted Relay`}
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Radio value="tailnet" />
                {gt`Tailscale HTTPS`}
              </label>
            </div>
          </RadioGroup>
        ) : null}
        <p className="text-pretty text-xs text-muted-foreground">
          {m(GUEST_ROUTE_COPY[viaRelay ? "relay" : "tailnet"])}
        </p>
        <LinkError error={error} />
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button size="sm" type="submit" disabled={loading || busy || levels.length === 0}>
          {busy ? gt`Creating…` : gt`Create link`}
        </Button>
      </DialogFooter>
    </form>
  );
}

function LiveLink({
  threadRef: { environmentId, threadId },
  threadRef,
  share,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly share: ThreadGuestShare;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const target = { threadId, shareId: share.id };
  const levels = useGuestShareLevels(threadRef);
  const access = useGuestShareAccess(share) ?? "view";
  const guests = useGuestsHere(environmentId, target);
  const link = useEnvironmentQuery(
    levels.length === 0 ? null : serverEnvironment.guestShareLink({ environmentId, input: target }),
  );
  const resetGuestShare = useAtomCommand(serverEnvironment.resetGuestShare, {
    reportFailure: false,
  });
  const setGuestShareAccess = useAtomCommand(serverEnvironment.setGuestShareAccess, {
    reportFailure: false,
  });
  const closeGuestShare = useOrchestrationCommand(threadEnvironment.closeGuestShare, {
    label: "stop guest share",
  });
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "guest link",
      unavailableMessage: msg("Clipboard API is unavailable while copying guest link."),
      failureMessage: msg("Failed to copy guest link to the clipboard."),
    },
  });
  const { busy, error, change } = useLinkChange();
  const url = link.data?.url;

  const reset = async () => {
    const confirmed = await ensureLocalApi().dialogs.confirm(
      gt`Reset the link? The current link stops working and everyone using it has to join again with the new one.`,
      { variant: "destructive" },
    );
    if (confirmed) await change(resetGuestShare, { environmentId, input: target });
  };
  const allow = async (next: GuestShareAccess) => {
    if (next === "send") {
      const confirmed = await ensureLocalApi().dialogs.confirm(
        [gt`Let guests send messages?`, m(GUEST_SEND_WARNING)].join("\n"),
      );
      if (!confirmed) return;
    }
    await change(setGuestShareAccess, { environmentId, input: { ...target, access: next } });
  };

  return (
    <>
      <DialogPanel>
        <div className="flex items-center gap-2">
          <Input
            data-broadcast-field
            readOnly
            aria-label={gt`Guest link`}
            placeholder={gt`Loading link…`}
            value={url ?? ""}
            onFocus={(event) => event.currentTarget.select()}
          />
          <Button
            type="button"
            size="sm"
            disabled={url === undefined}
            onClick={() => {
              if (url !== undefined) copyToClipboard(url);
            }}
          >
            {isCopied ? <CheckIcon /> : <CopyIcon />}
            {isCopied ? gt`Copied` : gt`Copy link`}
          </Button>
        </div>
        <AccessChoice
          levels={levels.includes(access) ? levels : [...levels, access]}
          value={access}
          disabled={busy || levels.length === 0}
          onChange={(next) => void allow(next)}
        />
        <div className="flex flex-col gap-1 text-sm">
          <p className="tabular-nums" aria-live="polite">
            {guests.length === 0 ? gt`No one is here yet` : m(guestsHereLabel(guests.length))}
          </p>
          {guests.length === 0 ? null : (
            <p
              dir="auto"
              className="max-h-24 overflow-y-auto text-muted-foreground [overflow-wrap:anywhere]"
            >
              {guests.map((guest) => guest.name).join(", ")}
            </p>
          )}
        </div>
        <LinkError error={error ?? link.error} />
      </DialogPanel>
      <DialogFooter className="sm:justify-between">
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="ghost-destructive"
            disabled={busy}
            onClick={() => void closeGuestShare({ environmentId, input: { threadId } })}
          >
            <T>Stop sharing</T>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy || levels.length === 0}
            onClick={() => void reset()}
          >
            {gt`Reset link`}
          </Button>
        </div>
        <Button size="sm" variant="outline" onClick={onClose}>
          <T context="button that closes the dialog">Done</T>
        </Button>
      </DialogFooter>
    </>
  );
}

function AccessChoice({
  levels,
  value,
  disabled,
  onChange,
}: {
  readonly levels: ReadonlyArray<GuestShareAccess>;
  readonly value: GuestShareAccess;
  readonly disabled: boolean;
  readonly onChange: (access: GuestShareAccess) => void;
}) {
  const m = useMessages();
  const labelId = useId();
  return (
    <RadioGroup
      aria-labelledby={labelId}
      value={value}
      disabled={disabled}
      onValueChange={onChange}
    >
      <span id={labelId} className="text-sm font-medium">
        <T>Anyone with the link</T>
      </span>
      <div className="divide-y divide-border overflow-hidden rounded-xl border">
        {levels.map((level) => (
          <label
            key={level}
            className="flex cursor-pointer items-center gap-3 px-3.5 py-2.5 hover:bg-muted/50 has-checked:bg-primary/5 has-disabled:cursor-default has-disabled:opacity-60"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{m(GUEST_ACCESS_COPY[level].label)}</span>
              <span className="block text-pretty text-xs leading-5 text-muted-foreground">
                {m(GUEST_ACCESS_COPY[level].description)}
              </span>
            </span>
            <Radio value={level} />
          </label>
        ))}
      </div>
      {value === "send" ? (
        <p className="text-pretty text-xs leading-5 text-warning-foreground">
          {m(GUEST_SEND_WARNING)}
        </p>
      ) : null}
    </RadioGroup>
  );
}

function LinkError({ error }: { readonly error: string | null }) {
  return error === null ? null : (
    <p role="alert" className="text-destructive text-xs">
      {error}
    </p>
  );
}
