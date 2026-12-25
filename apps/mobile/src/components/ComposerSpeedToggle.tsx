import {
  getSpeedToggle,
  getSpeedToggleNextValue,
  SPEED_TOGGLE_LABELS,
} from "@supaterm/client-runtime/provider-speed-toggle";
import type { ProviderOptionDescriptor, ProviderOptionSelection } from "@supaterm/contracts/model";
import { getProviderOptionCurrentValue } from "@supaterm/shared/model";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { Platform, Pressable } from "react-native";
import { Zap, ZapFilled } from "@supaterm/icons/nodes";
import Svg, { G } from "react-native-svg";
import { withUniwind } from "uniwind";

import { applyProviderOptionSelection } from "../lib/providerOptions";
import { Menu } from "./ui/Menu";
import { NodePaths } from "./ui/NodeIcon";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

const ThemedSvg = withUniwind(Svg);

export function ComposerSpeedToggle(props: {
  readonly descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly disabled?: boolean;
  readonly onChange: (options: ReadonlyArray<ProviderOptionSelection>) => void;
}) {
  const messages = useMessages();
  const { scale } = useAndroidControlSizing();
  const gt = useGT();
  const speedToggle = getSpeedToggle(props.descriptors);
  if (!speedToggle) {
    return null;
  }

  const size = Math.round(18 * scale);
  const on = speedToggle.level !== "off";
  const selectValue = (value: string | boolean) => {
    const options = applyProviderOptionSelection(props.descriptors, {
      id: speedToggle.descriptorId,
      value,
    });
    if (options) {
      void Haptics.selectionAsync();
      props.onChange(options);
    }
  };

  const descriptor = props.descriptors.find(({ id }) => id === speedToggle.descriptorId);
  const offersTierChoice = descriptor?.type === "select" && !props.disabled;
  const button = (
    <Pressable
      accessibilityLabel={messages(SPEED_TOGGLE_LABELS[speedToggle.level])}
      accessibilityHint={offersTierChoice ? gt`Hold to choose a service tier` : undefined}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled, selected: on }}
      className="size-[44px] shrink-0 items-center justify-center android:size-[48px] rounded-xl active:bg-subtle disabled:opacity-50"
      disabled={props.disabled}
      onPress={() => selectValue(getSpeedToggleNextValue(speedToggle))}
    >
      <ThemedSvg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
        stroke="none"
        colorClassName={on ? "accent-yellow-500" : "accent-icon-muted"}
      >
        {speedToggle.level === "ultrafast" ? (
          <>
            <G transform="translate(4.6 1.8) scale(0.85)" opacity={0.4}>
              <NodePaths node={ZapFilled} />
            </G>
            <G transform="translate(-2.4 1.8) scale(0.85)">
              <NodePaths node={ZapFilled} />
            </G>
          </>
        ) : (
          <NodePaths node={on ? ZapFilled : Zap} />
        )}
      </ThemedSvg>
    </Pressable>
  );
  if (!offersTierChoice) {
    return button;
  }

  const currentValue = getProviderOptionCurrentValue(descriptor);
  return (
    <Menu
      accessibilityLabel={gt`Choose a service tier`}
      title={descriptor.label}
      shouldOpenOnLongPress
      preservesKeyboard
      style={{ borderRadius: 10.5, overflow: "hidden" }}
      onOpenMenu={() => {
        if (Platform.OS === "ios") {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        }
      }}
      actions={descriptor.options.map((option) => ({
        id: option.id,
        title: option.label,
        subtitle: option.description,
        state: option.id === currentValue ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) => selectValue(nativeEvent.event)}
    >
      {button}
    </Menu>
  );
}
