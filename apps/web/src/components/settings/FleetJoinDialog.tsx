import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { type RefObject, useState } from "react";

import { fleet } from "~/state/fleet";
import { useAtomCommand } from "~/state/use-atom-command";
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
import { Label } from "../ui/label";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";

/** Joins `environmentId` to the Fleet another computer invited it to, with its words or link. */
export function FleetJoinDialog({
  environmentId,
  computerLabel,
  onClose,
  finalFocus,
}: {
  readonly environmentId: EnvironmentId;
  readonly computerLabel: string;
  readonly onClose: () => void;
  readonly finalFocus: RefObject<HTMLButtonElement | null>;
}) {
  const gt = useGT();
  const m = useMessages();
  const join = useAtomCommand(fleet.join, { reportFailure: false });
  const [invitation, setInvitation] = useState("");
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const value = invitation.trim();
    if (value === "" || joining) return;
    setJoining(true);
    setError(null);
    const result = await join({ environmentId, input: { invitationUrl: value } });
    setJoining(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) setError(atomCommandFailureMessage(result, m));
      return;
    }
    toastManager.add({
      type: "success",
      title: gt`${{ computer: computerLabel }} joined the Fleet`,
    });
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !joining) onClose();
      }}
    >
      <DialogPopup className="max-w-md" finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>{gt`Join a Fleet`}</DialogTitle>
          <DialogDescription>
            {gt`On a computer already in the Fleet, open Fleet and choose Add device. Enter its four words or paste its link here to add ${{ computer: computerLabel }}.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <label className="grid gap-1.5">
            <Label render={<span />}>
              <T>Four words or invitation link</T>
            </Label>
            <Input
              data-broadcast-field
              autoFocus
              value={invitation}
              disabled={joining}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={error !== null}
              onChange={(event) => setInvitation(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
          </label>
          {error === null ? null : (
            <p role="alert" className="text-sm text-destructive-foreground">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" className="sm:me-auto" disabled={joining} onClick={onClose}>
            <T context="closes the join Fleet dialog">Cancel</T>
          </Button>
          <Button disabled={joining || invitation.trim() === ""} onClick={() => void submit()}>
            {joining ? <Spinner aria-hidden /> : null}
            {joining ? gt`Joining…` : gt`Join Fleet`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
