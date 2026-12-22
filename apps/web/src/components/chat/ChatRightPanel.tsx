import type { ScopedThreadRef } from "@supaterm/contracts";
import { previewRuntimeTabId } from "../../browser/previewRuntimeTabId";
import { useThreadPreviewState } from "../../previewStateStore";
import type { ReactNode } from "react";
import { PreviewPanelInline } from "../preview/PreviewPanelLayout";
import { RightPanelSheet } from "../RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";

type ChatRightPanelProps = Omit<
  RightPanelTabsProps,
  | "mode"
  | "maximized"
  | "layoutControls"
  | "previewSessions"
  | "desktopByTabId"
  | "previewRuntimeTabId"
> & {
  readonly threadRef: ScopedThreadRef;
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly layoutControls: ReactNode;
  readonly widthStorageKey: string | undefined;
  readonly sheetOpen: boolean;
  readonly sheetContainer: HTMLElement | null | undefined;
  readonly sheetAnimationDurationMs: number;
  readonly onClose: () => void;
};

/**
 * The right panel, inline beside the chat column or as a sheet on narrow
 * layouts. The inline panel must render as a direct child of the chat's
 * PreviewPanelGroup; the sheet renders outside it.
 */
export function ChatRightPanel(props: ChatRightPanelProps) {
  const {
    threadRef,
    sheet,
    maximized,
    layoutControls,
    widthStorageKey,
    sheetOpen,
    sheetContainer,
    sheetAnimationDurationMs,
    onClose,
    ...tabs
  } = props;
  const previewState = useThreadPreviewState(threadRef);
  const previewProps = {
    previewSessions: previewState.sessions,
    desktopByTabId: previewState.desktopByTabId,
    previewRuntimeTabId: (tabId: string) =>
      previewRuntimeTabId(threadRef, previewState.serverEpoch, tabId),
  };
  if (!sheet) {
    return (
      <PreviewPanelInline
        open={tabs.open === true}
        widthStorageKey={widthStorageKey}
        onCollapse={onClose}
      >
        <RightPanelTabs
          {...tabs}
          {...previewProps}
          mode="inline"
          maximized={maximized}
          layoutControls={layoutControls}
        />
      </PreviewPanelInline>
    );
  }
  return (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      open={sheetOpen}
      onClose={onClose}
      container={sheetContainer}
    >
      <RightPanelTabs {...tabs} {...previewProps} mode="sheet" layoutControls={layoutControls} />
    </RightPanelSheet>
  );
}
