import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { cn } from "../../../lib/cn";
import { ConnectionStatusDot } from "../../connection/ConnectionStatusDot";
import { useGT } from "gt-react-native";

/**
 * One integration in a settings list: its mark with a status dot, what state it is in, an
 * optional switch, and its own page behind the row. The layout of the Environments list's rows.
 */
export function SettingsProviderRow(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly detail?: string | null;
  readonly description: string;
  readonly ready: boolean;
  readonly separated: boolean;
  /** Opens the integration's page; a row without one only reports. */
  readonly onPress?: () => void;
  readonly toggle?: {
    readonly accessibilityLabel: string;
    readonly value: boolean;
    readonly disabled: boolean;
    readonly onValueChange: (value: boolean) => void;
  };
}) {
  const gt = useGT();
  const summary = (
    <View className="min-w-0 flex-1 gap-0.5">
      <View className="flex-row items-center gap-2 overflow-hidden">
        <View className="size-5 items-center justify-center">{props.icon}</View>
        <Text className="shrink text-base font-supaterm-medium leading-snug text-foreground">
          {props.label}
        </Text>
        <ConnectionStatusDot
          state={props.ready ? "connected" : "available"}
          pulse={false}
          size={7}
        />
        {props.detail ? (
          <Text
            className="min-w-0 shrink font-mono text-xs text-foreground-muted"
            numberOfLines={1}
          >
            {props.detail}
          </Text>
        ) : null}
      </View>
      <Text textRole="footnote" className="text-foreground-muted">
        {props.description}
      </Text>
    </View>
  );
  return (
    <View
      className={cn(
        "flex-row items-center gap-3 bg-grouped-card px-4 py-3.5",
        props.separated && "border-t border-border-subtle",
      )}
    >
      {props.onPress ? (
        <Pressable
          className="min-h-[44px] min-w-0 flex-1 justify-center active:opacity-70 android:min-h-[48px]"
          accessibilityRole="button"
          accessibilityLabel={gt`Manage ${{ provider: props.label }}`}
          accessibilityHint={props.description}
          onPress={props.onPress}
        >
          {summary}
        </Pressable>
      ) : (
        summary
      )}
      {props.onPress && props.toggle ? (
        <View className="h-6 w-px bg-icon-muted opacity-60" />
      ) : null}
      {props.toggle ? (
        <ThemedSwitch
          accessibilityLabel={props.toggle.accessibilityLabel}
          style={{ alignSelf: "center" }}
          disabled={props.toggle.disabled}
          onValueChange={props.toggle.onValueChange}
          value={props.toggle.value}
        />
      ) : null}
      {props.onPress && !props.toggle ? (
        <Pressable
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onPress={props.onPress}
          style={{ minWidth: 24, minHeight: 44, alignItems: "center", justifyContent: "center" }}
        >
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-icon-subtle"
            type="monochrome"
          />
        </Pressable>
      ) : null}
    </View>
  );
}
