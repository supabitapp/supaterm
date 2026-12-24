import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { previewRuntimeTabId } from "../../browser/previewRuntimeTabId";
import { useThreadPreviewState } from "../../previewStateStore";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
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
  readonly host: HTMLElement | null;
  readonly focused: boolean;
  readonly sheetOpen: boolean;
  readonly sheetAnimationDurationMs: number;
  readonly onClose: () => void;
};

export function ChatRightPanel(props: ChatRightPanelProps) {
  const {
    threadRef,
    sheet,
    maximized,
    layoutControls,
    host,
    focused,
    sheetOpen,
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
      host &&
      createPortal(
        <div
          className="absolute inset-0 flex flex-col data-[focused=false]:invisible data-[focused=false]:pointer-events-none"
          inert={!focused}
          data-focused={focused}
        >
          <RightPanelTabs
            {...tabs}
            {...previewProps}
            mode="inline"
            maximized={maximized}
            layoutControls={layoutControls}
          />
        </div>,
        host,
      )
    );
  }
  return (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      open={sheetOpen}
      onClose={onClose}
    >
      <RightPanelTabs {...tabs} {...previewProps} mode="sheet" layoutControls={layoutControls} />
    </RightPanelSheet>
  );
}
