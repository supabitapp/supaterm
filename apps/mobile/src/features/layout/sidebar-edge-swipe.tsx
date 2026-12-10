import * as Haptics from "expo-haptics";
import type { ReactNode } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { useAdaptiveWorkspaceLayout, useWorkspacePaneState } from "./adaptive-workspace-context";
import { sidebarEdgeSwipeToggles } from "./sidebar-edge-swipe.logic";

const EDGE_SWIPE_WIDTH = 24;
/** How far UIKit's sidebar resize handle reaches into the content beside it. */
const RESIZE_GRAB_WIDTH = 24;

function createEdgeSwipe(input: {
  readonly enabled: boolean;
  readonly sidebarVisible: boolean;
  readonly sidebarWidth: number;
  readonly setSidebarVisible: (visible: boolean) => void;
}) {
  return (
    Gesture.Pan()
      .enabled(input.enabled)
      // Beside a visible sidebar, UIKit's resize handle owns the first points of the content.
      .hitSlop({
        left: input.sidebarVisible ? -RESIZE_GRAB_WIDTH : 0,
        width: EDGE_SWIPE_WIDTH,
      })
      .activeOffsetX(input.sidebarVisible ? -10 : 10)
      .failOffsetY([-15, 15])
      .runOnJS(true)
      .onEnd((event) => {
        if (
          sidebarEdgeSwipeToggles({
            sidebarVisible: input.sidebarVisible,
            sidebarWidth: input.sidebarWidth,
            translationX: event.translationX,
            velocityX: event.velocityX,
          })
        ) {
          input.setSidebarVisible(!input.sidebarVisible);
        }
      })
  );
}

/**
 * Swiping right from a content column's leading edge shows a tiled sidebar; swiping left just
 * past its resize handle hides it. UIKit's `presentsWithGesture` only covers an overlay sidebar.
 */
export function SidebarEdgeSwipe(props: {
  /** Without one, the column has a page to swipe back to instead. */
  readonly sidebarWidth: number | undefined;
  readonly children: ReactNode;
}) {
  const { layout, revealPrimarySidebar, setPrimarySidebarVisible } = useAdaptiveWorkspaceLayout();
  const { panes, sidebarToggleable } = useWorkspacePaneState();
  const pan = createEdgeSwipe({
    enabled: props.sidebarWidth !== undefined && sidebarToggleable && layout.variant !== "medium",
    sidebarVisible: panes.primarySidebarVisible,
    sidebarWidth: props.sidebarWidth ?? 0,
    setSidebarVisible: (visible) => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      if (visible) revealPrimarySidebar();
      else setPrimarySidebarVisible(false);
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
