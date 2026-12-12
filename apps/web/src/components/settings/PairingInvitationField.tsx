import { XIcon } from "@supaterm/icons";
import { relayName } from "@supaterm/shared/relay/name";
import { useGT } from "gt-react";
import { type KeyboardEventHandler, useId, useRef } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import type { RemotePairingForm } from "./remotePairingForm";

export function PairingInvitationField({
  value,
  pasted,
  wordsSupported,
  disabled,
  invalid,
  describedBy,
  onChange,
  onKeyDown,
}: {
  readonly value: string;
  readonly pasted: RemotePairingForm | null;
  readonly wordsSupported: boolean;
  readonly disabled: boolean;
  readonly invalid: boolean;
  readonly describedBy?: string | undefined;
  readonly onChange: (value: string) => void;
  readonly onKeyDown: KeyboardEventHandler<HTMLInputElement>;
}) {
  const gt = useGT();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const clear = () => {
    onChange("");
    input.current?.focus();
  };
  return (
    <div className="space-y-2">
      <label className="block text-sm text-muted-foreground" htmlFor={id}>
        {wordsSupported ? gt`Pairing words` : gt`Invitation`}
      </label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          ref={input}
          nativeInput
          autoFocus
          size="comfortable"
          aria-invalid={invalid}
          aria-describedby={describedBy}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          disabled={disabled}
          readOnly={Boolean(pasted)}
          placeholder={
            wordsSupported ? gt`Enter four words or paste an invitation` : gt`Paste an invitation`
          }
          value={pasted ? (relayName(pasted.host) ?? pasted.host) : value}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (pasted && (event.key === "Backspace" || event.key === "Delete")) {
              event.preventDefault();
              clear();
              return;
            }
            onKeyDown(event);
          }}
        />
        {pasted ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Clear invitation`}
            disabled={disabled}
            onClick={clear}
          >
            <XIcon aria-hidden />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
