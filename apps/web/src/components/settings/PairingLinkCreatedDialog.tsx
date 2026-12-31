import { displayPairingWords } from "@supaterm/shared/iroh/protocol";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { CheckIcon, CopyIcon } from "@supaterm/icons";
import * as DateTime from "effect/DateTime";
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
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { CopyRelayInvitation } from "./CopyRelayInvitation";
import type { PairingShare } from "@supaterm/client-runtime/environment-access";
import { type RefObject, useEffect, useRef, useState } from "react";
import { msg, T, useGT, useMessages } from "gt-react";
import { useNowSecond } from "~/hooks/useNowSecond";
import { formatExpiresInLabel } from "@supaterm/client-runtime/relative-time";

/** The words in order, with keys that stay unique when a word repeats. */
export function numberedWords(value: string) {
  const seen = new Map<string, number>();
  return value.split("-").map((word, index) => {
    const earlier = seen.get(word) ?? 0;
    seen.set(word, earlier + 1);
    return { key: `${word}:${earlier}`, word, position: index + 1 };
  });
}

export function PairingLinkCreatedDialog({
  result,
  expiresAt,
  listed,
  redeemed,
  onClose,
  finalFocus,
}: {
  readonly result: PairingShare;
  readonly expiresAt: DateTime.Utc;
  readonly listed: boolean | undefined;
  readonly redeemed: boolean;
  readonly onClose: () => void;
  readonly finalFocus: RefObject<HTMLButtonElement | null>;
}) {
  const { kind, value } = result;
  const gt = useGT();
  const messages = useMessages();
  const now = useNowSecond();
  const [seen, setSeen] = useState(false);
  if (listed && !seen) setSeen(true);
  const expired = now >= expiresAt.epochMilliseconds;
  const ended = expired || (seen && listed === false);
  const copyButtonRef = useRef<HTMLButtonElement | null>(null);
  const notifiedRef = useRef(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- closes the dialog and shows the success toast once, when the server issues the paired device a session
  useEffect(() => {
    if (!redeemed || notifiedRef.current) return;
    notifiedRef.current = true;
    onClose();
    toastManager.add({ type: "success", title: messages(msg("Device paired")) });
  }, [redeemed, onClose, messages]);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "pairing link or code",
      unavailableMessage: msg("Clipboard API is unavailable while copying pairing link or code."),
      failureMessage: msg("Failed to copy pairing link or code to the clipboard."),
    },
    onError: () =>
      toastManager.add({
        type: "error",
        title: gt`Could not copy`,
        description: gt`Select and copy the value shown above.`,
      }),
  });
  const qrUrl = kind === "words" ? result.qrUrl : result.qrShareable ? value : undefined;
  const showWordGrid = kind === "words" && !value.includes("@");
  const invitation = kind === "words" ? displayPairingWords(value) : value;
  const fieldLabel =
    kind === "words" ? gt`Invitation` : kind === "link" ? gt`Pairing link` : gt`Pairing code`;
  const instructions = () => {
    if (ended) return gt`This invitation has been used or closed.`;
    if (showWordGrid) {
      return gt`In Connect an environment, scan the QR code, paste the link, or enter the four words.`;
    }
    if (kind === "relay" || kind === "words")
      return gt`In Supaterm, open Connect an environment and scan the QR code or paste the invitation.`;
    return gt`Use this one-time link or code on a device that can reach this environment.`;
  };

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
            {expired ? gt`Expired` : ended ? gt`Invitation closed` : gt`Pair a device`}
          </DialogTitle>
          <DialogDescription>{instructions()}</DialogDescription>
        </DialogHeader>
        {!ended ? (
          <DialogPanel>
            {qrUrl ? (
              <div className="mx-auto w-fit rounded-xl bg-white p-3">
                <QRCodeSvg
                  value={qrUrl}
                  size={200}
                  level="M"
                  marginSize={2}
                  title={gt`Pairing QR code`}
                />
              </div>
            ) : null}
            {showWordGrid ? (
              <ol
                data-broadcast-private
                aria-label={gt`Pairing words`}
                className="grid grid-cols-2 gap-2"
              >
                {numberedWords(value).map(({ key, word, position }) => (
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
            ) : kind !== "relay" ? (
              <label className="grid gap-1.5">
                <Label render={<span />}>{fieldLabel}</Label>
                <Textarea
                  data-broadcast-field
                  aria-label={fieldLabel}
                  readOnly
                  value={invitation}
                  rows={3}
                  font="mono"
                  autoGrow={false}
                  spellCheck={false}
                  onFocus={(event) => event.currentTarget.select()}
                  onClick={(event) => event.currentTarget.select()}
                />
              </label>
            ) : null}
            <p className="text-center text-xs text-muted-foreground tabular-nums">
              {formatExpiresInLabel(DateTime.formatIso(expiresAt), now, messages)}
            </p>
          </DialogPanel>
        ) : null}
        <DialogFooter variant="bare">
          <Button variant="outline" className={ended ? undefined : "sm:me-auto"} onClick={onClose}>
            <T context="closes the pairing dialog">Done</T>
          </Button>
          {ended ? null : kind === "relay" ? (
            <CopyRelayInvitation
              ref={copyButtonRef}
              value={value}
              size="default"
              variant="default"
              label={gt`Copy for Supaterm`}
            />
          ) : (
            <>
              {kind === "words" ? (
                <CopyRelayInvitation
                  value={result.qrUrl}
                  size="default"
                  variant="outline"
                  label={gt`Copy link`}
                />
              ) : null}
              <Button ref={copyButtonRef} onClick={() => copyToClipboard(invitation, undefined)}>
                {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                <span aria-live="polite">
                  {isCopied
                    ? gt`Copied`
                    : kind === "words"
                      ? gt`Copy words`
                      : kind === "code"
                        ? gt`Copy code`
                        : gt`Copy link`}
                </span>
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
