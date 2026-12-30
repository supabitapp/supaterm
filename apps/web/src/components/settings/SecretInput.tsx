import { DraftInput, type DraftInputProps } from "../ui/draft-input";
import { Input, type InputProps } from "../ui/input";
import { useGT } from "gt-react";

type SecretInputProps = Omit<InputProps, "type" | "autoComplete" | "defaultValue" | "value"> & {
  /** Pass only the replacement draft as `value`. */
  readonly configured?: boolean;
  readonly revealed?: boolean;
  readonly value: string;
  readonly onCommit?: DraftInputProps["onCommit"];
};

export function SecretInput({
  configured = false,
  revealed = false,
  placeholder,
  onCommit,
  ...props
}: SecretInputProps) {
  const gt = useGT();
  const shared = {
    ...props,
    type: revealed ? "text" : "password",
    autoComplete: "off",
    spellCheck: false,
    placeholder: configured ? gt`Saved, type to replace` : (placeholder ?? gt`Not set`),
  } satisfies InputProps;
  if (onCommit) {
    return (
      <DraftInput
        {...shared}
        onCommit={(next) => {
          if (configured && next.trim() === "") return;
          onCommit(next);
        }}
      />
    );
  }
  return <Input {...shared} />;
}
