import { numberedPairingWords } from "@supaterm/client-runtime/pairingWords";
import { formatExpiresInLabel } from "@supaterm/client-runtime/relative-time";
import type { FleetInvitation } from "@supaterm/contracts/fleet";
import { CheckIcon, CopyIcon } from "@supaterm/icons";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import { type RefObject, useRef } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useNowSecond } from "~/hooks/useNowSecond";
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
import { QRCodeSvg } from "../ui/qr-code";
import { toastManager } from "../ui/toast";
import { CopyRelayInvitation } from "./CopyRelayInvitation";

/** One invitation into the Fleet: its QR code and four words, until it is used or expires. */
export function FleetInvitationDialog({
  invitation,
  joined,
  onClose,
  finalFocus,
}: {
  readonly invitation: FleetInvitation;
  /** The device that joined with this invitation, once one has. */
  readonly joined: string | null;
  readonly onClose: () => void;
  readonly finalFocus: RefObject<HTMLButtonElement | null>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const now = useNowSecond();
  const copyButtonRef = useRef<HTMLButtonElement | null>(null);
  const expired = joined === null && now >= invitation.expiresAt.epochMilliseconds;
  const ended = expired || joined !== null;
  const showWordGrid = !invitation.words.includes("@");
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "Fleet invitation words",
      unavailableMessage: gt`Clipboard API is unavailable while copying the invitation.`,
      failureMessage: gt`Failed to copy the invitation to the clipboard.`,
    },
    onError: () =>
      toastManager.add({
        type: "error",
        title: gt`Could not copy`,
        description: gt`Select and copy the words shown above.`,
      }),
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-md" finalFocus={finalFocus} initialFocus={copyButtonRef}>
        <DialogHeader>
          <DialogTitle>
            {joined !== null
              ? gt`${{ device: joined }} joined your Fleet`
              : expired
                ? gt`Invitation expired`
                : gt`Add a device to your Fleet`}
          </DialogTitle>
          <DialogDescription>
            {joined !== null
              ? gt`It can open every Fleet computer now, and they show up on it as it connects.`
              : expired
                ? gt`Close this and add the device again for a new invitation.`
                : gt`On the new device, choose Join a Fleet in Settings, then scan the code or enter the four words. On a server, run supaterm fleet join.`}
          </DialogDescription>
        </DialogHeader>
        {ended ? null : (
          <DialogPanel>
            <div className="mx-auto w-fit rounded-xl bg-white p-3">
              <QRCodeSvg
                value={invitation.invitationUrl}
                size={200}
                level="M"
                marginSize={2}
                title={gt`Fleet invitation QR code`}
              />
            </div>
            {showWordGrid ? (
              <ol
                data-broadcast-private
                aria-label={gt`Invitation words`}
                className="grid grid-cols-2 gap-2"
              >
                {numberedPairingWords(invitation.words).map(({ key, word, position }) => (
                  <li
                    key={key}
                    className="flex items-baseline gap-3 rounded-lg border border-border/70 bg-muted/40 px-3 py-2"
                  >
                    <span aria-hidden className="text-xs text-muted-foreground tabular-nums">
                      {position}
                    </span>
                    <span className="select-all font-mono text-lg">{word}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p data-broadcast-private className="select-all text-center font-mono text-sm">
                {invitation.words}
              </p>
            )}
            <p className="text-pretty text-sm text-muted-foreground">
              <T>
                Anyone who joins can control your Fleet computers and add or remove devices. Only
                share it with a device you own.
              </T>
            </p>
            <p className="text-center text-xs text-muted-foreground tabular-nums">
              {formatExpiresInLabel(DateTime.formatIso(invitation.expiresAt), now, messages)}
            </p>
          </DialogPanel>
        )}
        <DialogFooter variant="bare">
          <Button variant="outline" className={ended ? undefined : "sm:me-auto"} onClick={onClose}>
            <T context="closes the Fleet invitation dialog">Done</T>
          </Button>
          {ended ? null : (
            <>
              <CopyRelayInvitation
                value={invitation.invitationUrl}
                size="default"
                variant="outline"
                label={gt`Copy link`}
              />
              <Button
                ref={copyButtonRef}
                onClick={() => copyToClipboard(invitation.words, undefined)}
              >
                {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                <span aria-live="polite">{isCopied ? gt`Copied` : gt`Copy words`}</span>
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
