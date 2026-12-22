import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

/** The author above a guest's message. Only messages from older links carry a name. */
export function GuestMessageName(props: { readonly name: string | undefined }) {
  const gt = useGT();
  return (
    <Text
      className="mb-1 pr-1 font-supaterm-medium text-2xs text-adaptive-fuchsia-600-300"
      numberOfLines={1}
    >
      {props.name === undefined
        ? gt({ context: "author of a message sent through a share link" })`Guest`
        : gt`${{ name: props.name }} (guest)`}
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
