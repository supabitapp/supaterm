import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import type { EnvironmentId, PairingCodeStatus } from "@supaterm/contracts";
import { CheckIcon, CopyIcon } from "@supaterm/icons";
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
import type { resolvePairingShareValue } from "./pairingUrls";
import { type RefObject, useEffect, useRef } from "react";
import { msg, T, useGT } from "gt-react";
import { m } from "~/i18n/messages";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";

/** A code's words, each keyed by the word and how many times it came before, since a word may repeat. */
function codeWords(code: string) {
  const seen = new Map<string, number>();
  return code.split("-").map((word) => {
    const earlier = seen.get(word) ?? 0;
    seen.set(word, earlier + 1);
    return { word, key: `${word}:${earlier}` };
  });
}

function PairingCode({ status }: { readonly status: PairingCodeStatus | null }) {
  return (
    <div className="space-y-2 text-center" aria-live="polite">
      <p className="text-xs font-medium">
        <T>Or type these secret words on your other device</T>
      </p>
      <div className="flex min-h-9 flex-wrap items-center justify-center gap-1.5">
        {status === null ? (
          <p className="text-xs text-muted-foreground">
            <T>Getting your secret words…</T>
          </p>
        ) : status.state === "waiting" ? (
          codeWords(status.code).map(({ word, key }) => (
            <span
              key={key}
              className="rounded-md border bg-muted/40 px-2 py-1 font-mono text-sm font-medium"
            >
              {word}
            </span>
          ))
        ) : (
          <p className="text-xs text-muted-foreground">
            {status.state === "claimed" ? (
              <T>Words accepted. Connecting your device…</T>
            ) : status.reason === "expired" ? (
              <T>These words expired. Create a new link to get new ones.</T>
            ) : status.reason === "wrong-code" ? (
              <T>
                Someone entered these words incorrectly, so they stopped working. Create a new link.
              </T>
            ) : (
              <T>The connection dropped while pairing. Create a new link to try again.</T>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

export function PairingLinkCreatedDialog({
  result,
  codeEnvironmentId,
  connected,
  onClose,
  finalFocus,
}: {
  readonly result: ReturnType<typeof resolvePairingShareValue> | null;
  /** The environment that can put this link behind a typed code, or null when it cannot. */
  readonly codeEnvironmentId: EnvironmentId | null;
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
  const isLink = result?.kind === "link";
  const codeQuery = useEnvironmentQuery(
    codeEnvironmentId === null || !result?.qrShareable
      ? null
      : serverEnvironment.pairingCode({
          environmentId: codeEnvironmentId,
          input: { link: result.value },
        }),
  );
  const codeStatus = codeQuery.data ?? null;
  const offersCode =
    codeEnvironmentId !== null &&
    result?.qrShareable === true &&
    codeQuery.error === null &&
    !(codeStatus?.state === "ended" && codeStatus.reason === "unavailable");
  const copyLabel = isLink ? gt`Copy link` : gt`Copy code`;
  const valueLabel = isLink ? gt`Pairing link` : gt`Pairing code`;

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
            {isLink ? <T>Your pairing link is ready</T> : <T>Your pairing code is ready</T>}
          </DialogTitle>
          <DialogDescription>
            {result?.qrShareable
              ? gt`Scan the QR code or open the link on your other device to connect.`
              : gt`Use this one-time link or code on a device that can reach this environment.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {result?.qrShareable ? (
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
          {offersCode ? (
            <PairingCode status={codeStatus} />
          ) : (
            <label className="block space-y-2">
              <span className="block text-xs font-medium">
                {result?.qrShareable ? gt`Or copy the pairing link` : valueLabel}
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
          )}
          <p className="text-xs leading-5 text-muted-foreground">
            <T>This link or code works once. Create a new one for each device.</T>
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
