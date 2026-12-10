import * as Haptics from "expo-haptics";
import type { ReactNode } from "react";
import { View } from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from "react-native-gesture-handler";
import { useAdaptiveWorkspaceLayout } from "./adaptive-workspace-context";
import { sidebarEdgeSwipeToggles } from "./sidebar-edge-swipe.logic";
import { useSidebarToggle } from "./useSidebarToggle";

const EDGE_SWIPE_WIDTH = 24;
/** How far UIKit's sidebar resize handle reaches into the content beside it. */
const RESIZE_GRAB_WIDTH = 24;

/**
 * Swiping right from a content column's leading edge shows a tiled sidebar; swiping left just
 * past its resize handle hides it. UIKit's `presentsWithGesture` only covers an overlay sidebar.
 */
export function SidebarEdgeSwipe(props: {
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  const { layout } = useAdaptiveWorkspaceLayout();
  const toggle = useSidebarToggle();
  const visible = toggle?.visible === true;
  const pan = usePanGesture({
    enabled: props.enabled && toggle !== null && layout.variant !== "medium",
    hitSlop: { left: visible ? -RESIZE_GRAB_WIDTH : 0, width: EDGE_SWIPE_WIDTH },
    activeOffsetX: visible ? -10 : 10,
    failOffsetX: visible ? 10 : -10,
    failOffsetY: [-15, 15],
    runOnJS: true,
    onDeactivate: (event) => {
      if (
        event.canceled ||
        !toggle ||
        !sidebarEdgeSwipeToggles({
          sidebarVisible: visible,
          translationX: event.translationX,
          velocityX: event.velocityX,
        })
      ) {
        return;
      }
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      toggle.onPress();
    },
  });
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <GestureDetector gesture={pan}>
        <View style={{ flex: 1 }} collapsable={false}>
          {props.children}
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}
