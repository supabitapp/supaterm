import { SearchIcon, XIcon } from "@supaterm/icons";
import { useGT } from "gt-react";
import type { ComponentProps, KeyboardEvent } from "react";

import { isImeComposing } from "~/lib/imeComposition";
import { Button } from "./button";
import type { InputProps } from "./input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./input-group";

/** An inline filter for the list under it. Escape clears the text before it reaches the page. */
export function SearchField({
  label,
  placeholder = label,
  value,
  onValueChange,
  variant,
  className,
  ...props
}: Omit<InputProps, "value" | "onValueChange" | "onChange" | "onKeyDown" | "type" | "className"> &
  Pick<ComponentProps<typeof InputGroup>, "variant" | "className"> & {
    readonly label: string;
    readonly value: string;
    readonly onValueChange: (value: string) => void;
  }) {
  const gt = useGT();
  const clearOnEscape = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const composing = isImeComposing(event);
    if (!composing && !value && !event.repeat) return;
    event.stopPropagation();
    if (composing) return;
    event.preventDefault();
    if (value) onValueChange("");
  };
  return (
    <InputGroup variant={variant} className={className}>
      <InputGroupAddon>
        <SearchIcon aria-hidden />
      </InputGroupAddon>
      {/* Native search inputs clear on Escape even during IME composition. */}
      <InputGroupInput
        spellCheck={false}
        autoComplete="off"
        enterKeyHint="search"
        {...props}
        type="text"
        role="searchbox"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onValueChange(event.currentTarget.value)}
        onKeyDown={clearOnEscape}
      />
      {value && !props.disabled ? (
        <InputGroupAddon align="inline-end">
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Clear search`}
            onClick={(event) => {
              const input = event.currentTarget
                .closest("[data-slot=input-group]")
                ?.querySelector("input");
              onValueChange("");
              input?.focus();
            }}
          >
            <XIcon />
          </Button>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
}
