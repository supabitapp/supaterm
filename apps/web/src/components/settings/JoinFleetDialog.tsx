import { fleetConsentText } from "@supaterm/client-runtime/state/fleet";
import {
  atomCommandFailureMessage,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import type { FleetInvitationPreview } from "@supaterm/contracts/fleet";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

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

const MAX_INVITATION_LENGTH = 4_096;

/** Puts one computer in a fleet, once the person has seen which computers it joins. */
export function JoinFleetDialog({
  computer,
  previewInvitation,
  join,
  open,
  onOpenChange,
}: {
  readonly computer: string;
  readonly previewInvitation: (
    invitation: string,
  ) => Promise<AtomCommandResult<FleetInvitationPreview, unknown>>;
  readonly join: (invitation: string) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const formId = useId();
  const fieldId = useId();
  const errorId = useId();
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<FleetInvitationPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const invitation = text.trim();
  const close = () => {
    setText("");
    setPreview(null);
    setError(null);
    onOpenChange(false);
  };
  const submit = async () => {
    if (busy || invitation === "") return;
    setBusy(true);
    setError(null);
    if (preview === null) {
      const read = await previewInvitation(invitation);
      setBusy(false);
      if (read._tag === "Success") setPreview(read.value);
      else setError(atomCommandFailureMessage(read, m));
      return;
    }
    const joined = await join(invitation);
    setBusy(false);
    if (joined._tag === "Failure") return setError(atomCommandFailureMessage(joined, m));
    close();
    toastManager.add({ type: "success", title: gt`${{ computer }} joined the fleet` });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (next) onOpenChange(true);
        else close();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {preview === null
              ? gt`Join a fleet`
              : gt`${plural(
                  { count: preview.computers.length },
                  {
                    one: part`Join ${{ count: preview.computers.length }} computer?`,
                    other: part`Join ${{ count: preview.computers.length }} computers?`,
                  },
                )}`}
          </DialogTitle>
          <DialogDescription>
            {preview === null
              ? gt`On a computer that is already in the fleet, choose Add computer in Settings → Environments → Fleet, or run supaterm fleet invite.`
              : fleetConsentText("computer", m)}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id={formId}
            className="space-y-4"
            autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            {preview === null ? (
              <div className="grid gap-1.5">
                <Label htmlFor={fieldId}>
                  <T>Invitation link or four words</T>
                </Label>
                <Input
                  data-broadcast-field
                  id={fieldId}
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value);
                    setError(null);
                  }}
                  disabled={busy}
                  maxLength={MAX_INVITATION_LENGTH}
                  aria-invalid={error !== null}
                  aria-describedby={error === null ? undefined : errorId}
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoFocus
                  nativeInput
                  dir="ltr"
                  spellCheck={false}
                />
              </div>
            ) : (
              <ul
                aria-label={gt`Computers in the fleet`}
                className="max-h-60 divide-y overflow-y-auto rounded-lg border"
              >
                {numbered(preview.computers).map(({ key, label }) => (
                  <li key={key} dir="auto" className="truncate px-3 py-2 text-sm">
                    {label}
                  </li>
                ))}
              </ul>
            )}
            {error === null ? null : (
              <p id={errorId} role="alert" className="text-xs text-destructive wrap-anywhere">
                {error}
              </p>
            )}
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          {preview === null ? (
            <DialogClose disabled={busy} render={<Button variant="outline" type="button" />}>
              <T>Cancel</T>
            </DialogClose>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setPreview(null);
                setError(null);
              }}
            >
              <T context="returns to the previous step">Back</T>
            </Button>
          )}
          <Button form={formId} type="submit" disabled={busy || invitation === ""} aria-busy={busy}>
            {busy ? <Spinner size="sm" aria-hidden /> : null}
            {preview === null
              ? busy
                ? gt`Checking…`
                : gt`Continue`
              : busy
                ? gt`Joining…`
                : gt`Join fleet`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Two computers can share a name. */
function numbered(labels: ReadonlyArray<string>) {
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const earlier = seen.get(label) ?? 0;
    seen.set(label, earlier + 1);
    return { key: `${label}:${earlier}`, label };
  });
}
