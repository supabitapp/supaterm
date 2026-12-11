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
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import type { PairingShare } from "./pairingUrls";
import { type RefObject, useEffect, useRef } from "react";
import { msg, T, useGT, useMessages } from "gt-react";
import { m } from "~/i18n/messages";
import { useNowSecond } from "~/hooks/useNowSecond";
import { formatExpiresInLabel } from "../../timestampFormat";

/** The words in order, with keys that stay unique when a word repeats. */
function numberedWords(value: string) {
  const seen = new Map<string, number>();
  return value.split("-").map((word, index) => {
    const earlier = seen.get(word) ?? 0;
    seen.set(word, earlier + 1);
    return { key: `${word}:${earlier}`, word, position: index + 1 };
  });
}

function PairingWords({ share }: { readonly share: Extract<PairingShare, { kind: "words" }> }) {
  const gt = useGT();
  const messages = useMessages();
  const nowMs = useNowSecond();
  return (
    <div className="space-y-3">
      <ol aria-label={gt`Pairing words`} className="grid grid-cols-2 gap-2">
        {numberedWords(share.value).map(({ key, word, position }) => (
          <li
            key={key}
            className="flex items-baseline gap-3 rounded-lg border border-input bg-muted/40 px-3 py-2"
          >
            <span aria-hidden className="text-xs text-muted-foreground tabular-nums">
              {position}
            </span>
            <span className="font-mono text-lg">{word}</span>
          </li>
        ))}
      </ol>
      <p className="text-xs leading-5 text-muted-foreground">
        {formatExpiresInLabel(DateTime.formatIso(share.expiresAt), nowMs, messages)}
      </p>
    </div>
  );
}

export function PairingLinkCreatedDialog({
  result,
  connected,
  onClose,
  finalFocus,
}: {
  readonly result: PairingShare | null;
  readonly connected: boolean;
  readonly onClose: () => void;
  readonly finalFocus: RefObject<HTMLButtonElement | null>;
}) {
  const gt = useGT();
  const copyButtonRef = useRef<HTMLButtonElement | null>(null);
  const notifiedRef = useRef(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- closes the dialog and shows the success toast once, when the server reports the paired device connected
  useEffect(() => {
    if (!result || !connected || notifiedRef.current) return;
    notifiedRef.current = true;
    onClose();
    toastManager.add({ type: "success", title: m(msg("Device connected successfully")) });
  }, [connected, onClose, result]);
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
  const kind = result?.kind ?? "link";
  const copyLabel = { link: gt`Copy link`, code: gt`Copy code`, words: gt`Copy words` }[kind];
  const valueLabel = kind === "link" ? gt`Pairing link` : gt`Pairing code`;
  const qrShareable = result?.kind !== "words" && result?.qrShareable === true;

  return (
    <Dialog
      open={result !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-md" finalFocus={finalFocus} initialFocus={copyButtonRef}>
        <DialogHeader>
          <DialogTitle>
            {kind === "words" ? (
              <T>Your pairing words are ready</T>
            ) : kind === "link" ? (
              <T>Your pairing link is ready</T>
            ) : (
              <T>Your pairing code is ready</T>
            )}
          </DialogTitle>
          <DialogDescription>
            {kind === "words"
              ? gt`In the Supaterm desktop or mobile app on your other device, open Add environment and enter these words.`
              : qrShareable
                ? gt`Scan the QR code or open the link on your other device to connect.`
                : gt`Use this one-time link or code on a device that can reach this environment.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {result?.kind === "words" ? (
            <PairingWords share={result} />
          ) : (
            <>
              {qrShareable && result ? (
                <figure className="flex flex-col items-center gap-3 py-2">
                  <div className="pointer-events-none size-56 shrink-0 select-none rounded-xl bg-white p-4">
                    <QRCodeSvg
                      value={result.value}
                      size={192}
                      level="M"
                      marginSize={2}
                      title={gt`Pairing link QR code`}
                    />
                  </div>
                  <figcaption className="text-center text-xs text-muted-foreground">
                    <T>Scan with the camera on your other device.</T>
                  </figcaption>
                </figure>
              ) : null}
              <label className="block space-y-2">
                <span className="block text-xs font-medium">
                  {qrShareable ? gt`Or copy the pairing link` : valueLabel}
                </span>
                <Textarea
                  aria-label={valueLabel}
                  readOnly
                  value={result?.value ?? ""}
                  rows={3}
                  font="mono"
                  autoGrow={false}
                  spellCheck={false}
                  onFocus={(event) => event.currentTarget.select()}
                  onClick={(event) => event.currentTarget.select()}
                />
              </label>
            </>
          )}
          <p className="text-xs leading-5 text-muted-foreground">
            {kind === "words" ? (
              <T>
                These words work once. Until they are used or expire, you can revoke them in
                Authorized clients.
              </T>
            ) : (
              <T>This link or code works once. Create a new one for each device.</T>
            )}
          </p>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button size="comfortable" variant="outline" onClick={onClose}>
            <T context="closes the pairing dialog">Done</T>
          </Button>
          <Button
            ref={copyButtonRef}
            size="comfortable"
            className="w-full sm:w-36"
            onClick={() => {
              if (result) copyToClipboard(result.value, undefined);
            }}
          >
            {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
            <span aria-live="polite">{isCopied ? gt`Copied` : copyLabel}</span>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
