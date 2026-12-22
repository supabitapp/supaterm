import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

/** The author above a message someone sent through a share link. */
export function GuestMessageName() {
  const gt = useGT();
  return (
    <Text
      className="mb-1 pr-1 font-supaterm-medium text-2xs text-adaptive-fuchsia-600-300"
      numberOfLines={1}
    >
      {gt({
        context:
          "label above a message sent through the link that opens a thread on another device",
      })`Via link`}
    </Text>
  );
}

/**
 * First child of a sent guest bubble. Over the bubble color it gives the web's 14% fuchsia mix,
 * which every theme gets without a per-theme token.
 */
export function GuestBubbleTint() {
  return (
    <View pointerEvents="none" className="absolute inset-0 rounded-[20px] bg-fuchsia-500/14" />
  );
}
