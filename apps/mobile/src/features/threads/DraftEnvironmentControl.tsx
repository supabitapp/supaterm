import { Pressable } from "react-native";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";

import {
  ConnectionStatusDot,
  type ConnectionStatusDotState,
} from "../connection/ConnectionStatusDot";
import { T, Var, useGT } from "gt-react-native";

export function DraftEnvironmentControl(props: {
  readonly label: string;
  readonly connectionState: ConnectionStatusDotState;
  /** False while the opened app connects, which is not worth a mark yet. */
  readonly showsOffline: boolean;
  readonly machineKind: EnvironmentMachineKind;
  readonly disabled: boolean;
  /** Shows the machine without offering another. */
  readonly locked: boolean;
  /** Omitted when the draft cannot move to another environment. */
  readonly onChooseEnvironment?: () => void;
}) {
  const gt = useGT();
  const disconnected = props.showsOffline;
  const pickable = props.onChooseEnvironment !== undefined;
  return (
    <Pressable
      accessibilityRole={pickable ? "button" : undefined}
      accessibilityLabel={
        pickable
          ? disconnected
            ? gt`Choose environment, ${{ label: props.label }}, Offline`
            : props.connectionState === "connected"
              ? gt`Choose environment, ${{ label: props.label }}, Connected`
              : undefined
          : disconnected
            ? gt`Environment, ${{ label: props.label }}, Offline`
            : props.connectionState === "connected"
              ? gt`Environment, ${{ label: props.label }}, Connected`
              : undefined
      }
      disabled={props.disabled || !pickable}
      onPress={props.onChooseEnvironment}
      className="-my-[5.5px] flex-row items-center gap-1.5 rounded-xl px-3 py-[12.5px] active:opacity-65 android:-my-[7.5px] android:py-[14.5px]"
    >
      <EnvironmentMachineSymbol
        kind={props.machineKind}
        size={13}
        tintColorClassName="accent-icon-muted"
      />
      <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
        <T>
          on <Var>{props.label}</Var>
        </T>
      </Text>
      {pickable ? (
        <SymbolView name="chevron.down" size={11} tintColorClassName="accent-icon-muted" />
      ) : null}
      {props.showsOffline ? (
        <ConnectionStatusDot state={props.connectionState} pulse={false} size={6} />
      ) : null}
    </Pressable>
  );
}
