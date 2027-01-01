import { Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import { useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useNoticeMotion } from "../../lib/useNoticeMotion";

/** Offers the suggested prompt while the keyboard is down: send it as is, or press its text to edit it. */
export function ComposerSuggestionChip(props: {
  readonly suggestion: string;
  readonly sendLabel: string;
  readonly sendBlockedReason: string | null;
  readonly editDisabled: boolean;
  readonly sendDisabled: boolean;
  readonly onEdit: () => void;
  readonly onSend: () => void;
}) {
  const gt = useGT();
  const motion = useNoticeMotion();
  return (
    <Animated.View
      {...motion}
      className="mb-2 max-w-full flex-row items-center self-end rounded-[22px] border border-input-border bg-card"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.suggestion}
        accessibilityHint={gt`Use suggested prompt`}
        className="min-h-[44px] min-w-0 shrink justify-center py-2 pl-4 pr-1 active:opacity-60 disabled:opacity-50 android:min-h-[48px]"
        disabled={props.editDisabled}
        onPress={props.onEdit}
      >
        <Text className="text-sm text-foreground" numberOfLines={3}>
          {props.suggestion}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.sendBlockedReason ?? props.sendLabel}
        accessibilityHint={props.suggestion}
        className="min-h-[44px] min-w-[44px] shrink-0 justify-center self-stretch pl-2 pr-1.5 active:opacity-70 disabled:opacity-40 android:min-h-[48px] android:min-w-[48px]"
        disabled={props.sendDisabled}
        onPress={props.onSend}
      >
        <View className="items-center rounded-full bg-primary px-3.5 py-1.5">
          <Text className="text-sm font-supaterm-medium text-primary-foreground">
            {props.sendLabel}
          </Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}
