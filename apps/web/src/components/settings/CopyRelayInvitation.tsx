import { CheckIcon, CopyIcon } from "@supaterm/icons";
import { T, useGT } from "gt-react";
import { type Ref, useRef, useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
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

export function CopyRelayInvitation({
  value,
  size,
  alongsideWords = false,
  ref,
}: {
  readonly value: string;
  readonly size: "xs" | "comfortable";
  readonly alongsideWords?: boolean;
  readonly ref?: Ref<HTMLButtonElement>;
}) {
  const gt = useGT();
  const [manual, setManual] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard({ onError: () => setManual(true) });
  const label = gt`Supaterm invitation`;
  return (
    <>
      <Button
        ref={ref}
        size={size}
        variant={size === "xs" || alongsideWords ? "outline" : "default"}
        onClick={() => copyToClipboard(value, undefined)}
      >
        {isCopied ? (
          <CheckIcon aria-hidden />
        ) : size === "comfortable" ? (
          <CopyIcon aria-hidden />
        ) : null}
        <span aria-live="polite">
          {isCopied ? gt`Copied` : alongsideWords ? gt`Copy link` : gt`Copy for Supaterm`}
        </span>
      </Button>
      <Dialog open={manual} onOpenChange={setManual}>
        <DialogPopup className="max-w-md" initialFocus={field}>
          <DialogHeader>
            <DialogTitle>{gt`Clipboard copy unavailable`}</DialogTitle>
            <DialogDescription>
              <T>
                Use the Copy command on the selected field to copy the full invitation. Then paste
                it in Supaterm.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Input
              ref={field}
              aria-label={label}
              readOnly
              value={label}
              onFocus={(event) => event.currentTarget.select()}
              onClick={(event) => event.currentTarget.select()}
              onCopy={(event) => {
                event.preventDefault();
                event.clipboardData.setData("text/plain", value);
              }}
            />
          </DialogPanel>
          <DialogFooter variant="bare">
            <Button variant="outline" onClick={() => setManual(false)}>
              <T>Done</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
