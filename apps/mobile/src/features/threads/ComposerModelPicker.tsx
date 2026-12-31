import { LegendList } from "@legendapp/list/react-native";
import { BlurView } from "expo-blur";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useHardwareBack } from "../../lib/backHandler";
import { cn } from "../../lib/cn";
import { MOBILE_MOTION } from "../../lib/designTokens";
import { useReduceMotion } from "../../lib/useReducedMotionPreference";
import { usePageKeyboardHeight } from "../keyboard/usePageKeyboardHeight";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ComposerEffortSlider } from "./ComposerEffortSlider";
import { useThreadSettingsSession } from "./ThreadSettingsSheet";
import { hasAvailableSubProvider, visibleCatalogModels } from "./thread-settings-sheet-state";

const ROW_HEIGHT = 48;

type Effort = {
  id: string;
  label: string;
  choices: ReadonlyArray<{ id: string; label: string }>;
  selected: number;
};

export function ComposerModelPicker(props: {
  page: "models" | "effort";
  effort: Effort | null;
  modelLabel: string;
  onOptions: () => void;
  onPageChange: (page: "effort" | "models" | null) => void;
  onSearch: () => void;
}) {
  const gt = useGT();
  const session = useThreadSettingsSession();
  const { themeAppearance } = useAppearancePreferences();
  const reduceMotion = useReduceMotion();
  const keyboardHeight = usePageKeyboardHeight();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const paddingTop = insets.top + 12;
  const paddingBottom = Math.max(insets.bottom, keyboardHeight) + 10;
  const [preview, setPreview] = useState<number | null>(null);
  const effort = props.page === "effort" ? props.effort : null;
  const dismiss = () => props.onPageChange(null);
  const back = () => props.onPageChange(!effort && props.effort ? "effort" : null);
  useHardwareBack(true, () => {
    back();
    return true;
  });
  const group = session.providerGroups.find(
    (entry) => entry.providerKey === session.providerInstanceId,
  );
  const models =
    !effort && group
      ? visibleCatalogModels({
          models: group.models.filter(
            (model) => !model.isUnavailable && hasAvailableSubProvider(group, model),
          ),
          providerLabel: group.providerLabel,
          query: "",
          favoriteKeys: session.favoriteKeys,
          favoritesOnly: false,
          showLegacy: false,
          isApplied: session.isApplied,
        })
      : [];
  const selected = models.findIndex(session.isApplied);
  const contentHeight = models.length * ROW_HEIGHT;
  const listHeight = Math.min(
    contentHeight,
    ROW_HEIGHT * 6.5,
    Math.max(ROW_HEIGHT, height - paddingTop - paddingBottom - ROW_HEIGHT),
  );
  const initialOffset = Math.max(
    0,
    Math.min((selected + 0.5) * ROW_HEIGHT - listHeight / 2, contentHeight - listHeight),
  );
  return (
    <OverlayPortal modal>
      <Animated.View
        onAccessibilityEscape={back}
        className="flex-1 justify-end px-5"
        style={{ paddingTop, paddingBottom }}
        entering={FadeIn.duration(MOBILE_MOTION.adjust).reduceMotion(reduceMotion)}
        exiting={FadeOut.duration(MOBILE_MOTION.adjust).reduceMotion(reduceMotion)}
      >
        <Pressable
          className="absolute inset-0 bg-screen/75"
          accessibilityLabel={gt`Close`}
          accessibilityRole="button"
          onPress={dismiss}
        >
          <BlurView
            pointerEvents="none"
            tint={themeAppearance === "dark" ? "dark" : "light"}
            intensity={27}
            style={StyleSheet.absoluteFill}
          />
        </Pressable>
        <Animated.View
          key={props.page}
          className="w-full max-w-[420px] shrink self-center"
          entering={FadeInDown.duration(MOBILE_MOTION.enter).reduceMotion(reduceMotion)}
        >
          {effort ? (
            <>
              <View className="flex-row items-center" style={{ paddingLeft: 48 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={[gt`Choose model`, props.modelLabel].join(", ")}
                  className="min-h-[48px] flex-1 flex-row items-center justify-center gap-1.5 active:opacity-60"
                  onPress={() => props.onPageChange("models")}
                >
                  <Text
                    textRole="headline"
                    numberOfLines={1}
                    className="shrink font-supaterm-medium"
                  >
                    {props.modelLabel}
                  </Text>
                  <Text
                    textRole="headline"
                    numberOfLines={1}
                    className="shrink text-foreground-muted"
                  >
                    {effort.choices[preview ?? effort.selected]?.label}
                  </Text>
                  <SymbolView
                    name="chevron.right"
                    size={13}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Options`}
                  className="size-[48px] items-center justify-center active:opacity-60"
                  onPress={() => {
                    dismiss();
                    props.onOptions();
                  }}
                >
                  <SymbolView name="ellipsis" size={18} tintColorClassName="accent-icon-muted" />
                </Pressable>
              </View>
              <View className="rounded-full bg-grouped-card px-2 py-0.5 shadow-sm">
                <ComposerEffortSlider
                  label={effort.label}
                  choices={effort.choices}
                  selected={effort.selected}
                  onPreview={setPreview}
                  onSelect={(choice) => session.options.applyOptionChange(effort.id, choice)}
                />
              </View>
            </>
          ) : (
            <>
              {/* oxlint-disable-next-line supaterm/require-registered-list-scroll -- The overlay sits outside the navigation stack and has no header. */}
              <LegendList
                recycleItems
                data={models}
                style={{ flexGrow: 0, height: listHeight }}
                keyboardShouldPersistTaps="always"
                showsVerticalScrollIndicator={false}
                getFixedItemSize={() => ROW_HEIGHT}
                keyExtractor={(item) => item.key}
                extraData={session}
                initialScrollOffset={initialOffset}
                renderItem={({ item }) => {
                  const checked = session.isApplied(item);
                  return (
                    <Pressable
                      accessibilityRole="radio"
                      accessibilityLabel={[
                        item.providerLabel,
                        item.label,
                        item.subtitle,
                        item.notice,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                      accessibilityState={{ checked }}
                      style={{ height: ROW_HEIGHT }}
                      className="flex-row items-center justify-center gap-2 rounded-2xl px-4 active:bg-subtle"
                      onPress={() => session.pressModel(item)}
                    >
                      <View className="w-5">
                        {checked ? (
                          <SymbolView
                            name="checkmark"
                            size={18}
                            weight="semibold"
                            tintColorClassName="accent-primary-text"
                          />
                        ) : null}
                      </View>
                      <Text
                        textRole="headline"
                        className={cn("shrink", checked && "font-supaterm-bold")}
                        numberOfLines={1}
                      >
                        {[item.label, item.subtitle].filter(Boolean).join(" · ")}
                      </Text>
                      <View className="w-5" />
                    </Pressable>
                  );
                }}
              />
              <View className="flex-row items-center justify-center gap-3">
                <Pressable
                  accessibilityRole="button"
                  className="min-h-[48px] flex-row items-center gap-1 px-2 active:opacity-60"
                  accessibilityLabel={
                    props.effort ? [gt`Back`, props.effort.label].join(", ") : gt`Back to chat`
                  }
                  onPress={back}
                >
                  <SymbolView
                    name="chevron.left"
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                  <Text textRole="footnote" className="text-foreground-muted">{gt`Back`}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  className="min-h-[48px] shrink flex-row items-center gap-1.5 px-2 active:opacity-60"
                  accessibilityLabel={gt`Search models`}
                  onPress={() => {
                    dismiss();
                    props.onSearch();
                  }}
                >
                  <SymbolView
                    name="magnifyingglass"
                    size={14}
                    tintColorClassName="accent-icon-muted"
                  />
                  <Text
                    textRole="footnote"
                    className="shrink text-foreground-muted"
                  >{gt`Search models`}</Text>
                </Pressable>
              </View>
            </>
          )}
        </Animated.View>
      </Animated.View>
    </OverlayPortal>
  );
}
