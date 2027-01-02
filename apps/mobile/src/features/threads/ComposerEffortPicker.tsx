import { useNavigation } from "@react-navigation/native";
import type { ProviderOptionDescriptor, ProviderOptionChoice } from "@supaterm/contracts/model";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import { getProviderOptionCurrentValue } from "@supaterm/shared/model";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  BackHandler,
  Dimensions,
  Keyboard,
  Platform,
  Pressable,
  View,
  type ViewInstance,
} from "react-native";
import { runOnJS, useAnimatedReaction, type DerivedValue } from "react-native-reanimated";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { cn } from "../../lib/cn";
import { applyProviderOptionSelection, quickEffortOptions } from "../../lib/providerOptions";
import { useHardwareKeyboardCommand } from "../keyboard/hardwareKeyboardCommands";

type Placement = { x: number; bottom: number; width: number; room: number };

function focusControl(view: ViewInstance | null) {
  if (!view) return;
  AccessibilityInfo.sendAccessibilityEvent(
    view,
    Platform.OS === "android" ? "viewHoverEnter" : "focus",
  );
}

export function useComposerEffortPicker(input: {
  readonly owner: string | null;
  readonly descriptors: readonly ProviderOptionDescriptor[];
  readonly model: ModelSelection;
  readonly reportedModel: ModelSelection | null;
  readonly prompt: string;
  readonly maxHeight: DerivedValue<number>;
  readonly openSheet: () => void;
  readonly onSelect: (selection: ModelSelection) => void;
}) {
  const anchor = useRef<ViewInstance>(null);
  const trigger = useRef<ViewInstance>(null);
  const [placement, setPlacement] = useState<
    (Placement & { owner: string; model: ModelSelection; prompt: string }) | null
  >(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const options = placement && quickEffortOptions(input.descriptors, input.prompt);
  if (
    placement &&
    (!options ||
      input.owner !== placement.owner ||
      placement.prompt !== input.prompt ||
      placement.model.instanceId !== input.model.instanceId ||
      placement.model.model !== input.model.model)
  ) {
    setPlacement(null);
  }
  const selected = getProviderOptionCurrentValue(
    options?.descriptor,
    input.model,
    input.reportedModel,
  );
  const initial = options?.choices.findIndex((choice) => choice.id === selected) ?? -1;
  const close = () => setPlacement(null);
  const cancel = () => {
    close();
    requestAnimationFrame(() => focusControl(trigger.current));
  };
  const fallback = () => {
    close();
    input.openSheet();
  };
  const open = () => {
    const rect = anchor.current?.getBoundingClientRect();
    const room = input.maxHeight.get();
    if (
      !rect ||
      !input.owner ||
      room <= 0 ||
      !quickEffortOptions(input.descriptors, input.prompt)
    ) {
      fallback();
      return;
    }
    setCursor(null);
    setPlacement({
      x: rect.x,
      bottom: rect.y - 8,
      width: rect.width,
      room,
      owner: input.owner,
      model: input.model,
      prompt: input.prompt,
    });
  };
  const select = (index: number) => {
    cancel();
    const choice = options?.choices[index];
    if (!options || !choice) return;
    const next = applyProviderOptionSelection(input.descriptors, {
      id: options.descriptor.id,
      value: choice.id,
    });
    if (!next) return;
    void Haptics.selectionAsync();
    input.onSelect({ ...input.model, options: next });
  };
  return {
    anchor,
    trigger,
    open,
    submit: placement ? () => select(cursor ?? initial) : null,
    panel:
      placement && options ? (
        <EffortGrid
          placement={placement}
          maxHeight={input.maxHeight}
          choices={options.choices}
          selected={selected}
          initial={initial}
          cursor={cursor}
          onMove={setCursor}
          onSelect={select}
          onCancel={cancel}
          onFallback={fallback}
        />
      ) : null,
  };
}

function EffortGrid(props: {
  readonly placement: Placement;
  readonly maxHeight: DerivedValue<number>;
  readonly choices: readonly ProviderOptionChoice[];
  readonly selected: string | boolean | undefined;
  readonly initial: number;
  readonly cursor: number | null;
  readonly onMove: (index: number) => void;
  readonly onSelect: (index: number) => void;
  readonly onCancel: () => void;
  readonly onFallback: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const [height, setHeight] = useState(0);
  const { placement, choices, onCancel, maxHeight } = props;
  const room = placement.room;
  useAnimatedReaction(
    () => maxHeight.get(),
    (height) => {
      if (Math.abs(height - room) > 1) runOnJS(onCancel)();
    },
  );
  const columns = choices.length <= 3 ? choices.length : Math.ceil(choices.length / 2);
  const rows = [choices.slice(0, columns), choices.slice(columns)].filter((row) => row.length);
  const first = useRef<ViewInstance>(null);
  useHardwareKeyboardCommand(
    ["back", "paletteDismiss", "paletteNext", "palettePrevious"],
    (command) => {
      if (command === "back" || command === "paletteDismiss") return onCancel();
      const delta = command === "paletteNext" ? 1 : -1;
      const current = props.cursor ?? props.initial;
      props.onMove(
        current < 0
          ? delta > 0
            ? 0
            : choices.length - 1
          : (current + delta + choices.length) % choices.length,
      );
    },
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a window-relative menu must close when its anchor moves or the route loses focus
  useEffect(() => {
    const blur = navigation.addListener("blur", onCancel);
    const resize = Dimensions.addEventListener("change", onCancel);
    const hide = Keyboard.addListener("keyboardDidHide", onCancel);
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onCancel();
      return true;
    });
    return () => {
      blur();
      resize.remove();
      hide.remove();
      back.remove();
    };
  }, [navigation, onCancel]);
  return (
    <OverlayPortal>
      <View className="absolute inset-0" accessibilityViewIsModal onAccessibilityEscape={onCancel}>
        <Pressable
          className="absolute inset-0"
          accessibilityRole="button"
          accessibilityLabel={gt`Cancel`}
          onPress={onCancel}
        />
        <View
          className="absolute gap-1 rounded-[22px] border border-border bg-card-alt p-[7px] shadow-lg"
          style={{
            left: placement.x,
            top: placement.bottom - height,
            width: placement.width,
            opacity: height ? 1 : 0,
          }}
          onLayout={(event) => {
            const measured = event.nativeEvent.layout.height;
            if (measured > placement.room) return props.onFallback();
            setHeight(measured);
            if (!height) requestAnimationFrame(() => focusControl(first.current));
          }}
        >
          {rows.map((row, r) => (
            <View className="flex-row gap-1" key={row[0]?.id}>
              {row.map((choice, c) => {
                const index = r * columns + c;
                const checked = choice.id === props.selected;
                return (
                  <Pressable
                    key={choice.id}
                    ref={index === Math.max(0, props.initial) ? first : undefined}
                    accessibilityRole="radio"
                    accessibilityState={{ checked }}
                    accessibilityLabel={
                      choice.isDefault ? [choice.label, gt`Default`].join(", ") : choice.label
                    }
                    style={row.length === 4 && choice.isDefault ? { flexGrow: 1.4 } : undefined}
                    onPress={() => props.onSelect(index)}
                    className={cn(
                      "min-h-[50px] flex-1 items-center justify-center rounded-[14px] px-1 py-1 active:opacity-70",
                      checked ? "bg-foreground" : "bg-subtle",
                      props.cursor === index && "border-2 border-focus",
                    )}
                  >
                    <View className="flex-row items-center justify-center gap-1">
                      {checked ? (
                        <SymbolView
                          name="checkmark"
                          size={13}
                          type="monochrome"
                          tintColorClassName="accent-screen"
                        />
                      ) : null}
                      <Text
                        className={cn(
                          "shrink text-center text-sm font-supaterm-medium",
                          checked && "text-screen",
                        )}
                      >
                        {choice.label}
                      </Text>
                    </View>
                    {choice.isDefault ? (
                      <Text
                        className={cn(
                          "text-center text-xs",
                          checked ? "text-screen" : "text-foreground-muted",
                        )}
                      >{gt`Default`}</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      </View>
    </OverlayPortal>
  );
}
