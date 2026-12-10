import type { ReactNode } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { useAdaptiveWorkspaceLayout, useWorkspacePaneState } from "./adaptive-workspace-context";
import { SIDEBAR_EDGE_SWIPE_WIDTH, sidebarEdgeSwipeToggles } from "./sidebar-edge-swipe.logic";

function createEdgeSwipe(input: {
  readonly enabled: boolean;
  readonly sidebarVisible: boolean;
  readonly sidebarWidth: number;
  readonly onToggle: () => void;
}) {
  return Gesture.Pan()
    .enabled(input.enabled)
    .hitSlop({ left: 0, width: SIDEBAR_EDGE_SWIPE_WIDTH })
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
        input.onToggle();
      }
    });
}

/**
 * Swiping from a content column's leading edge shows or hides a tiled sidebar. UIKit's own
 * `presentsWithGesture` only works while the sidebar overlays the content (medium windows).
 */
export function SidebarEdgeSwipe(props: {
  readonly enabled: boolean;
  readonly sidebarWidth: number;
  readonly children: ReactNode;
}) {
  const { layout, togglePrimarySidebar } = useAdaptiveWorkspaceLayout();
  const { panes, sidebarToggleable } = useWorkspacePaneState();
  const pan = createEdgeSwipe({
    enabled: props.enabled && sidebarToggleable && layout.variant !== "medium",
    sidebarVisible: panes.primarySidebarVisible,
    sidebarWidth: props.sidebarWidth,
    onToggle: togglePrimarySidebar,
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
