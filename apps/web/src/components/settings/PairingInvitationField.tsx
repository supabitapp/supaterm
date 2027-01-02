import type { DesktopBridge } from "@supaterm/contracts/ipc";
import { connectionAddressLabel } from "@supaterm/client-runtime/connection";
import { PAIRING_WORDS_FAILURE_MESSAGES } from "@supaterm/client-runtime/pairingWords";
import { fleetConsentText } from "@supaterm/client-runtime/state/fleet";
import { joinPairingWords, pairingWordsIn } from "../../connection/pairingWords";
import { XIcon } from "@supaterm/icons";
import { looksLikePairingWords } from "@supaterm/shared/iroh/protocol";
import { useGT, useMessages } from "gt-react";
import { type KeyboardEventHandler, useId, useRef, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { type InvitationInput, invitationFleet, parsePairingUrlFields } from "./remotePairingForm";

export function usePairingInvitation(bridge: DesktopBridge | undefined) {
  const gt = useGT();
  const m = useMessages();
  const [value, setValue] = useState<InvitationInput>("");
  const joining = useRef(false);

  const resolve = async () => {
    const form = parsePairingUrlFields(value, window.location.origin);
    if (form) {
      setValue(form);
      return { pairingUrl: form.pairingUrl };
    }
    const words = typeof value === "string" ? pairingWordsIn(value, bridge) : null;
    if (!bridge || !words) {
      return {
        error:
          bridge && typeof value === "string" && !value.includes("://")
            ? m(PAIRING_WORDS_FAILURE_MESSAGES["invalid-words"])
            : gt`Paste a complete invitation.`,
      };
    }
    joining.current = true;
    const joined = await joinPairingWords(bridge, words);
    joining.current = false;
    return joined._tag === "Failed"
      ? { error: m(PAIRING_WORDS_FAILURE_MESSAGES[joined.reason]) }
      : { pairingUrl: joined.pairingUrl };
  };
  const reset = () => {
    if (joining.current) void bridge?.cancelPairingWordsJoin();
    setValue("");
  };
  return { value, setValue, empty: typeof value === "string" && !value.trim(), resolve, reset };
}

export function PairingInvitationField({
  value,
  wordsSupported,
  disabled,
  invalid,
  describedBy,
  size = "comfortable",
  onChange,
  onKeyDown,
}: {
  readonly value: InvitationInput;
  readonly wordsSupported: boolean;
  readonly disabled: boolean;
  readonly invalid: boolean;
  readonly describedBy?: string | undefined;
  readonly size?: "default" | "comfortable";
  readonly onChange: (value: InvitationInput, error?: string) => void;
  readonly onKeyDown: KeyboardEventHandler<HTMLInputElement>;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const pasted = typeof value !== "string";
  const label = wordsSupported && !pasted ? gt`Pairing words` : gt`Invitation`;
  const input = useRef<HTMLInputElement>(null);
  const clear = () => {
    onChange("");
    input.current?.focus();
  };
  return (
    <div className={size === "default" ? "grid gap-1.5" : "space-y-2"}>
      {size === "default" ? (
        <Label htmlFor={id}>{label}</Label>
      ) : (
        <label className="block text-sm text-muted-foreground" htmlFor={id}>
          {label}
        </label>
      )}
      <div className="flex items-center gap-2">
        <Input
          data-broadcast-field
          id={id}
          ref={input}
          nativeInput
          autoFocus
          size={size}
          aria-invalid={invalid}
          aria-readonly={pasted}
          aria-describedby={describedBy}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          disabled={disabled}
          placeholder={
            wordsSupported ? gt`Enter four words or paste an invitation` : gt`Paste an invitation`
          }
          value={pasted ? connectionAddressLabel(value.host) : value}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text/plain");
            const invitation = parsePairingUrlFields(text, window.location.origin);
            if (!invitation && !pasted) return;
            event.preventDefault();
            if (invitation) onChange(invitation);
            else if (wordsSupported && looksLikePairingWords(text)) onChange(text);
            else onChange("", gt`Paste a complete invitation.`);
          }}
          onChange={(event) => {
            if (!pasted) onChange(event.currentTarget.value);
          }}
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
      {invitationFleet(value)?.kind === "app" ? (
        <p className="text-xs text-pretty text-muted-foreground">{fleetConsentText("app", m)}</p>
      ) : null}
    </div>
  );
}
