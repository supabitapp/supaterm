import { linkableMachine } from "@supaterm/client-runtime/link-request";
import {
  fleetConsentText,
  fleetInvitationUrl,
  fleetJoinCommand,
} from "@supaterm/client-runtime/state/fleet";
import { atomCommandFailureMessage } from "@supaterm/client-runtime/state/runtime";
import { formatExpiresInLabel } from "@supaterm/client-runtime/relative-time";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetEnrollmentId, FleetInvitation, FleetState } from "@supaterm/contracts/fleet";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { displayPairingWords } from "@supaterm/shared/iroh/protocol";
import { CheckIcon, CopyIcon } from "@supaterm/icons";
import * as DateTime from "effect/DateTime";
import { msg, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowSecond } from "~/hooks/useNowSecond";
import type { EnvironmentPresentation } from "~/state/environments";
import { fleetEnvironment } from "~/state/fleet";
import { useAtomCommand } from "~/state/use-atom-command";
import { CommandBlock } from "../CommandBlock";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";

const quiet = { reportFailure: false, reportDefect: false } as const;

/** Adds computers to `inviter`'s fleet: the ones this app is connected to, or any other. */
export function AddFleetComputerDialog({
  inviter,
  fleet,
  candidates,
  open,
  onOpenChange,
}: {
  readonly inviter: EnvironmentPresentation;
  readonly fleet: FleetState;
  /** Connected computers that are in no fleet and may join one. */
  readonly candidates: ReadonlyArray<EnvironmentPresentation>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const invite = useAtomCommand(fleetEnvironment.invite, quiet);
  const join = useAtomCommand(fleetEnvironment.join, quiet);
  const [adding, setAdding] = useState<EnvironmentId | null>(null);
  const [failures, setFailures] = useState<ReadonlyMap<EnvironmentId, string>>(new Map());
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<{
    readonly value: FleetInvitation;
    readonly url: string;
    readonly members: ReadonlySet<FleetEnrollmentId>;
  } | null>(null);
  const busy = adding !== null || inviting;
  const unreachable = gt`No other computer can reach ${{ computer: inviter.label }}. Turn on Encrypted Relay in Sharing & access, or connect it through Tailscale or HTTPS.`;
  const joined =
    invitation === null
      ? undefined
      : fleet.members.find(
          ({ enrollmentId, kind, status }) =>
            kind === "computer" && status === "active" && !invitation.members.has(enrollmentId),
        );

  /** A link for one more computer, or why there is none. */
  const makeInvitation = async () => {
    const invited = await invite({
      environmentId: inviter.environmentId,
      input: { kind: "computer", words: true },
    });
    if (invited._tag === "Failure") return { error: atomCommandFailureMessage(invited, m) };
    const url = fleetInvitationUrl(invited.value, linkableMachine(inviter));
    return url === null ? { error: unreachable } : { value: invited.value, url };
  };
  const add = async ({ environmentId, label }: EnvironmentPresentation) => {
    setAdding(environmentId);
    setInvitation(null);
    setFailures((current) => new Map([...current].filter(([id]) => id !== environmentId)));
    const made = await makeInvitation();
    const result =
      made.error === undefined
        ? await join({ environmentId, input: { invitation: made.url } })
        : null;
    const error =
      made.error ?? (result?._tag === "Failure" ? atomCommandFailureMessage(result, m) : null);
    setAdding(null);
    if (error !== null) setFailures((current) => new Map(current).set(environmentId, error));
    else toastManager.add({ type: "success", title: gt`${{ computer: label }} joined the fleet` });
  };
  const createInvitation = async () => {
    setInviting(true);
    setInviteError(null);
    const made = await makeInvitation();
    setInviting(false);
    if (made.error !== undefined) return setInviteError(made.error);
    setInvitation({
      value: made.value,
      url: made.url,
      members: new Set(fleet.members.map(({ enrollmentId }) => enrollmentId)),
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (!next) {
          setFailures(new Map());
          setInviteError(null);
          setInvitation(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Add a computer</T>
          </DialogTitle>
          <DialogDescription>{fleetConsentText("computer", m)}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-5">
            {candidates.length > 0 ? (
              <section className="space-y-1.5">
                <Label render={<h3 />}>
                  <T>Connected computers</T>
                </Label>
                <ul className="divide-y rounded-lg border">
                  {candidates.map((environment) => {
                    const { environmentId, label, serverConfig } = environment;
                    const failure = failures.get(environmentId);
                    return (
                      <li key={environmentId} className="px-3 py-2">
                        <div className="flex items-center gap-2.5">
                          <EnvironmentMachineIcon
                            aria-hidden
                            kind={resolveEnvironmentMachineKind(serverConfig)}
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                          <span dir="auto" className="min-w-0 flex-1 truncate text-sm font-medium">
                            {label}
                          </span>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={busy}
                            aria-busy={adding === environmentId}
                            aria-label={gt`Add ${{ computer: label }}`}
                            onClick={() => void add(environment)}
                          >
                            {adding === environmentId ? <Spinner size="sm" aria-hidden /> : null}
                            {adding === environmentId
                              ? gt({ context: "progress: a computer is joining a fleet" })`Adding…`
                              : gt({ context: "verb, adds a computer to a fleet" })`Add`}
                          </Button>
                        </div>
                        {failure === undefined ? null : (
                          <p role="alert" className="mt-1 text-xs text-destructive wrap-anywhere">
                            {failure}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
            <section className="space-y-3">
              <div className="space-y-1">
                <Label render={<h3 />}>
                  <T>Another computer</T>
                </Label>
                <p className="text-xs text-pretty text-muted-foreground">
                  <T>
                    Make an invitation, then join with it in Settings → Environments → Fleet on that
                    computer, or in its terminal. It works once.
                  </T>
                </p>
              </div>
              <NextComputer
                invitation={invitation}
                joined={joined?.label}
                primary={candidates.length === 0}
                busy={busy}
                inviting={inviting}
                onCreate={() => void createInvitation()}
              />
              {inviteError === null ? null : (
                <p role="alert" className="text-xs text-destructive wrap-anywhere">
                  {inviteError}
                </p>
              )}
            </section>
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <DialogClose disabled={busy} render={<Button variant="outline" type="button" />}>
            <T context="closes a dialog">Done</T>
          </DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** The invitation while it works, and otherwise the button for one with what became of the last. */
function NextComputer({
  invitation,
  joined,
  primary,
  busy,
  inviting,
  onCreate,
}: {
  readonly invitation: { readonly value: FleetInvitation; readonly url: string } | null;
  readonly joined: string | undefined;
  readonly primary: boolean;
  readonly busy: boolean;
  readonly inviting: boolean;
  readonly onCreate: () => void;
}) {
  const gt = useGT();
  const now = useNowSecond();
  const expired = invitation !== null && now >= invitation.value.expiresAt.epochMilliseconds;
  if (invitation !== null && joined === undefined && !expired)
    return <ComputerInvitation invitation={invitation.value} url={invitation.url} now={now} />;
  return (
    <>
      {joined !== undefined ? (
        <p role="status" className="flex items-center gap-2 text-sm wrap-anywhere">
          <CheckIcon aria-hidden className="size-4 shrink-0 text-success" />
          {gt`${{ computer: joined }} joined the fleet`}
        </p>
      ) : expired ? (
        <p role="status" className="text-sm text-muted-foreground">
          <T>That invitation expired.</T>
        </p>
      ) : null}
      <Button
        type="button"
        variant={primary && joined === undefined ? "default" : "outline"}
        disabled={busy}
        aria-busy={inviting}
        onClick={onCreate}
      >
        {inviting ? <Spinner size="sm" aria-hidden /> : null}
        {inviting ? gt`Creating invitation…` : gt`Create invitation`}
      </Button>
    </>
  );
}

function ComputerInvitation({
  invitation,
  url,
  now,
}: {
  readonly invitation: FleetInvitation;
  readonly url: string;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const { relay, expiresAt } = invitation;
  return (
    <div className="space-y-3">
      <CopyField label={gt`Invitation link`} value={url} copyLabel={gt`Copy link`} />
      {relay === undefined ? null : (
        <CopyField
          label={gt`Or these four words`}
          value={displayPairingWords(relay.words)}
          copyLabel={gt`Copy words`}
        />
      )}
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">
          <T>In a terminal on that computer</T>
        </p>
        <div data-broadcast-private>
          <CommandBlock wrap command={fleetJoinCommand(invitation, url)} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {formatExpiresInLabel(DateTime.formatIso(expiresAt), now, m)}
      </p>
    </div>
  );
}

function CopyField({
  label,
  value,
  copyLabel,
}: {
  readonly label: string;
  readonly value: string;
  readonly copyLabel: string;
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "fleet invitation",
      unavailableMessage: msg("Clipboard API is unavailable while copying the invitation."),
      failureMessage: msg("Failed to copy the invitation to the clipboard."),
    },
  });
  return (
    <div className="grid gap-1.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="flex items-center gap-2">
        <Input
          data-broadcast-field
          aria-label={label}
          readOnly
          dir="ltr"
          value={value}
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label={isCopied ? gt`Copied` : copyLabel}
          onClick={() => copyToClipboard(value, undefined)}
        >
          {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
        </Button>
      </div>
    </div>
  );
}
