import { MACHINE_SYMBOLS } from "@supaterm/client-runtime/machine-symbols";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import { SymbolView } from "./ui/AppSymbol";
import { msg, useMessages, type Msg } from "gt-react-native";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "./environmentMachineSymbols";

export { ENVIRONMENT_MACHINE_SYMBOLS };

const ENVIRONMENT_MACHINE_KIND_LABELS: Record<EnvironmentMachineKind, string | Msg> = {
  server: msg({ context: "machine type" })`Server`,
  cloud: msg("Cloud VM"),
  linux: msg("Linux/WSL"),
  desktop: msg({ context: "machine type" })`Desktop`,
  laptop: msg("Laptop"),
  "mac-mini": "Mac mini",
  "mac-studio": "Mac Studio",
};

export function EnvironmentMachineSymbol(props: {
  readonly kind: EnvironmentMachineKind;
  readonly size: number;
  readonly tintColorClassName: string;
}) {
  const m = useMessages();
  return (
    <SymbolView
      accessibilityLabel={m(ENVIRONMENT_MACHINE_KIND_LABELS[props.kind])}
      name={ENVIRONMENT_MACHINE_SYMBOLS[props.kind]}
      size={props.size}
      tintColorClassName={props.tintColorClassName}
      type="monochrome"
    />
  );
}
