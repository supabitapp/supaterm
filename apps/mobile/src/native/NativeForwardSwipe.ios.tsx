import { requireNativeView, requireOptionalNativeModule } from "expo";
import { useRef } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";

import type { NativeForwardSwipeProps } from "./NativeForwardSwipe";

interface NativeProps extends ViewProps {
  readonly swipeEnabled: boolean;
  readonly onSwipeStart: () => void;
  readonly onSwipeEnd: (event: NativeSyntheticEvent<{ readonly committed: boolean }>) => void;
}

function resolveForwardSwipe() {
  try {
    const module = requireOptionalNativeModule<{
      readonly ViewPrototypes?: { readonly SupatermNativeControls_ForwardSwipe?: unknown };
    }>("SupatermNativeControls");
    if (!module?.ViewPrototypes?.SupatermNativeControls_ForwardSwipe) return null;
    return requireNativeView<NativeProps>("SupatermNativeControls", "ForwardSwipe");
  } catch {
    return null;
  }
}
const ForwardSwipeView = resolveForwardSwipe();

export function NativeForwardSwipe(props: NativeForwardSwipeProps) {
  const current = useRef({ cancelled: false });
  return ForwardSwipeView ? (
    <ForwardSwipeView
      pointerEvents="none"
      style={{ position: "absolute" }}
      swipeEnabled={props.enabled}
      onSwipeStart={() => {
        current.current = { cancelled: false };
        props.onSwipe(current.current);
      }}
      onSwipeEnd={({ nativeEvent }) => {
        current.current.cancelled = !nativeEvent.committed;
      }}
    />
  ) : null;
}
