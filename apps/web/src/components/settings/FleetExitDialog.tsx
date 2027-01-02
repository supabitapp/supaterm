import { type FleetExit, fleetExitText } from "@supaterm/client-runtime/state/fleet";
import { T, useMessages } from "gt-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

export interface FleetExitRequest {
  readonly exit: FleetExit;
  readonly label: string;
  /** Resolves to why it did not happen, or null once it has. */
  readonly run: () => Promise<string | null>;
}

/** Asks before a computer or app leaves, and stays open with the reason when it could not. */
export function FleetExitDialog({
  request,
  open,
  onOpenChange,
}: {
  readonly request: FleetExitRequest;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { title, description, action } = fleetExitText(request.exit, request.label, m);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    const failure = await request.run();
    setBusy(false);
    setError(failure);
    if (failure === null) onOpenChange(false);
  };
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
          {error === null ? null : (
            <p role="alert" className="text-sm text-destructive wrap-anywhere">
              {error}
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose disabled={busy} render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant="destructive"
            disabled={busy}
            aria-busy={busy}
            onClick={() => void confirm()}
          >
            {busy ? <Spinner size="sm" aria-hidden /> : null}
            {action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
