import {
  ColumnsIcon,
  PanelRightIcon,
  SquareMenuIcon,
  SquareTerminalIcon,
  ExpandIcon,
  ShrinkIcon,
} from "@supaterm/icons";

import { memo, type ReactNode, useLayoutEffect, useRef } from "react";

import { cn } from "~/lib/utils";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { requestWorkspaceContentFocus } from "~/lib/workspaceFocus";

import type { ThreadPanelPresentation } from "../../rightPanelLayout";
import { Button } from "../ui/button";
import { PopoverCreateHandle, PopoverTrigger } from "../ui/popover";
import { useMobileSidebarSheetMounted } from "../ui/sidebar";
import { Toggle } from "../ui/toggle";
import { TooltipProvider, TooltipShortcutLabel } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useGT } from "gt-react";
import { preloadThreadTerminalDrawer } from "../PersistentThreadTerminals";

/** Matches the right inset of `ThreadPanelHeaderControl`. */
const THREAD_PANEL_HEADER_INSET_PX = 12;

export interface PanelLayoutControlsProps {
  showThreadPanelControl?: boolean;
  showTerminalControl?: boolean;
  showRightPanelControl?: boolean;
  terminalAvailable: boolean;
  terminalOpen: boolean;
  terminalShortcutLabel: string | null;
  threadPanelOpen: boolean;
  threadPanelPresentation: ThreadPanelPresentation;
  threadPanelPopoverHandle?: ReturnType<typeof PopoverCreateHandle>;
  threadPanelShortcutLabel: string | null;
  threadPanelHasAttention?: boolean;
  rightPanelAvailable: boolean;
  rightPanelOpen: boolean;
  /** A device session is live for this thread; marks the toggle while the panel is closed. */
  rightPanelDeviceRunning?: boolean;
  rightPanelShortcutLabel: string | null;
  rightPanelUnavailableLabel?: string;
  onToggleTerminal: () => void;
  onToggleThreadPanel: () => void;
  onToggleRightPanel: () => void;
  /** Opens the picker for a thread beside this one; omitted where another pane cannot fit. */
  onSplitRight?: (() => void) | undefined;
  splitShortcutLabel?: string | null;
}

export const PanelLayoutControls = memo(function PanelLayoutControls({
  showThreadPanelControl = true,
  showTerminalControl = true,
  showRightPanelControl = true,
  terminalAvailable,
  terminalOpen,
  terminalShortcutLabel,
  threadPanelOpen,
  threadPanelPresentation,
  threadPanelPopoverHandle,
  threadPanelShortcutLabel,
  threadPanelHasAttention = false,
  rightPanelAvailable,
  rightPanelOpen,
  rightPanelDeviceRunning = false,
  rightPanelShortcutLabel,
  rightPanelUnavailableLabel,
  onToggleTerminal,
  onToggleThreadPanel,
  onToggleRightPanel,
  onSplitRight,
  splitShortcutLabel = null,
}: PanelLayoutControlsProps) {
  const gt = useGT();
  const ownerDocument = useOwnerWindow().document;
  const closeFromPanelByPointer = useRef(false);
  const threadPanelToggle = (
    <Toggle
      className="relative shrink-0 [-webkit-app-region:no-drag]"
      pressed={threadPanelOpen}
      onPressedChange={threadPanelPresentation === "popover" ? undefined : onToggleThreadPanel}
      aria-label={gt`Toggle thread details panel`}
      variant="ghost"
      size="sm"
    >
      <SquareMenuIcon className="size-4" />
      {threadPanelHasAttention ? (
        <span
          className="absolute right-1 top-1 size-1.5 rounded-full bg-warning ring-2 ring-background"
          aria-hidden="true"
        />
      ) : null}
    </Toggle>
  );
  const rightPanelMarked = rightPanelDeviceRunning && !rightPanelOpen;
  let rightPanelTooltip = gt`Toggle right panel`;
  if (!rightPanelAvailable)
    rightPanelTooltip = rightPanelUnavailableLabel ?? gt`Right panel is unavailable`;
  else if (rightPanelMarked) rightPanelTooltip = gt`Toggle right panel · A device is running`;
  const threadPanelControl = (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" data-thread-panel-toggle />}
      label={
        <TooltipShortcutLabel shortcut={threadPanelShortcutLabel}>
          {gt`Toggle thread details`}
        </TooltipShortcutLabel>
      }
      side="bottom"
    >
      {threadPanelPresentation === "popover" ? (
        <PopoverTrigger handle={threadPanelPopoverHandle} render={threadPanelToggle} />
      ) : (
        threadPanelToggle
      )}
    </SharedTooltipTrigger>
  );

  return (
    <div
      className="flex h-full shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
      data-panel-layout-controls
    >
      {onSplitRight ? (
        <SharedTooltipTrigger
          render={
            <Button
              aria-label={gt`Split right`}
              size="icon-sm"
              variant="ghost"
              onClick={onSplitRight}
            />
          }
          label={
            <TooltipShortcutLabel shortcut={splitShortcutLabel}>
              {gt`Split right`}
            </TooltipShortcutLabel>
          }
          side="bottom"
        >
          <ColumnsIcon className="size-4 opacity-80" />
        </SharedTooltipTrigger>
      ) : null}
      {showThreadPanelControl ? threadPanelControl : null}
      {showTerminalControl ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={
            <TooltipShortcutLabel shortcut={terminalAvailable ? terminalShortcutLabel : null}>
              {terminalAvailable ? gt`Toggle terminal drawer` : gt`Terminal drawer is unavailable`}
            </TooltipShortcutLabel>
          }
          side="bottom"
        >
          <Toggle
            className="shrink-0 [-webkit-app-region:no-drag]"
            pressed={terminalOpen}
            onPointerEnter={terminalAvailable ? preloadThreadTerminalDrawer : undefined}
            onFocus={terminalAvailable ? preloadThreadTerminalDrawer : undefined}
            onPressedChange={onToggleTerminal}
            aria-label={gt`Toggle terminal drawer`}
            variant="ghost"
            size="sm"
            disabled={!terminalAvailable}
          >
            <SquareTerminalIcon className="size-4" />
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
      {showRightPanelControl ? (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0" />}
          label={
            <TooltipShortcutLabel shortcut={rightPanelAvailable ? rightPanelShortcutLabel : null}>
              {rightPanelTooltip}
            </TooltipShortcutLabel>
          }
          side="bottom"
        >
          <Toggle
            className="relative shrink-0 [-webkit-app-region:no-drag]"
            pressed={rightPanelOpen}
            onPointerDown={() => {
              // The press moves focus onto this button, so read where it was first.
              closeFromPanelByPointer.current =
                rightPanelOpen &&
                ownerDocument.activeElement?.closest('[data-workspace-area="panel"]') != null;
            }}
            onPressedChange={(_pressed, { event }) => {
              const isPointerClick =
                "detail" in event && typeof event.detail === "number" && event.detail > 0;
              const shouldFocusChat = isPointerClick && closeFromPanelByPointer.current;
              closeFromPanelByPointer.current = false;
              onToggleRightPanel();
              if (shouldFocusChat) requestWorkspaceContentFocus(ownerDocument);
            }}
            aria-label={
              rightPanelMarked
                ? gt`Toggle right panel, a device is running`
                : gt`Toggle right panel`
            }
            data-right-panel-toggle
            variant="ghost"
            size="sm"
            disabled={!rightPanelAvailable}
          >
            <PanelRightIcon className="size-4" />
            {rightPanelMarked ? (
              <span
                className="absolute right-1 top-1 size-1.5 rounded-full bg-success ring-2 ring-background"
                aria-hidden="true"
              />
            ) : null}
          </Toggle>
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
});

export const RightPanelMaximizeControl = memo(function RightPanelMaximizeControl({
  maximized,
  onToggle,
  shortcutLabel,
}: {
  maximized: boolean;
  onToggle: () => void;
  shortcutLabel: string | null;
}) {
  const gt = useGT();
  const label = maximized ? gt`Restore panel size` : gt`Maximize panel`;
  const Icon = maximized ? ShrinkIcon : ExpandIcon;
  return (
    <SharedTooltipTrigger
      render={
        <Toggle
          className="shrink-0 [-webkit-app-region:no-drag]"
          pressed={maximized}
          onPressedChange={onToggle}
          aria-label={label}
          variant="ghost"
          size="sm"
        >
          <Icon className="size-4" />
        </Toggle>
      }
      label={<TooltipShortcutLabel shortcut={shortcutLabel}>{label}</TooltipShortcutLabel>}
      side="bottom"
    />
  );
});

/** The thread panel toggle on a header whose right side the inline right panel covers. */
export function ThreadPanelHeaderControl(props: PanelLayoutControlsProps) {
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  return (
    <div
      className={cn(
        "absolute top-[var(--workspace-controls-top)] right-[calc(env(safe-area-inset-right)+0.75rem)] z-50 flex h-[var(--workspace-topbar-height)] items-center [-webkit-app-region:no-drag]",
        mobileSidebarSheetMounted && "hidden",
      )}
      data-workspace-titlebar-controls
    >
      <PanelLayoutControls {...props} showTerminalControl={false} showRightPanelControl={false} />
    </div>
  );
}

/** The window's top-right panel controls, with the maximize toggle while the panel is open. */
export function WorkspaceTitlebarControls(props: {
  readonly showMaximizeControl: boolean;
  readonly rightPanelOpen: boolean;
  readonly animationsActive: boolean;
  readonly maximized: boolean;
  readonly onToggleMaximized: () => void;
  readonly maximizeShortcutLabel: string | null;
  readonly children: ReactNode;
}) {
  const { rightPanelOpen, maximized } = props;
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const previous = useRef({ rightPanelOpen, maximized });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- starts the toggle's slide before the commit that swapped it in paints; the animation is cancelled on change or unmount.
  useLayoutEffect(() => {
    const { rightPanelOpen: wasOpen, maximized: wasMaximized } = previous.current;
    previous.current = { rightPanelOpen, maximized };
    if (!wasOpen || rightPanelOpen || wasMaximized) return;
    const toggle = controlsRef.current?.querySelector("[data-thread-panel-toggle]");
    const panel = toggle?.ownerDocument.querySelector("[data-preview-panel-mode='inline']");
    const timing = panel?.getAnimations()[0]?.effect?.getTiming();
    if (!toggle || !panel || !timing) return;
    // The header's toggle was just removed, so slide this one in from where it sat.
    const headerRight = panel.getBoundingClientRect().left - THREAD_PANEL_HEADER_INSET_PX;
    const offset = headerRight - toggle.getBoundingClientRect().right;
    const animation = toggle.animate(
      [{ transform: `translateX(${offset}px)` }, { transform: "none" }],
      { ...timing, easing: getComputedStyle(panel).transitionTimingFunction },
    );
    return () => animation.cancel();
  }, [rightPanelOpen, maximized]);

  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  return (
    <div
      ref={controlsRef}
      className={cn(
        "pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] z-50 mr-px flex h-[var(--workspace-topbar-height)] items-center gap-1 [-webkit-app-region:no-drag]",
        mobileSidebarSheetMounted && "hidden",
      )}
      data-workspace-titlebar-controls
    >
      <TooltipProvider>
        {props.showMaximizeControl ? (
          <span
            aria-hidden={!props.rightPanelOpen}
            // Fading out on close would show it beside the thread details toggle that replaces it.
            className={cn(
              "flex shrink-0",
              props.rightPanelOpen &&
                props.animationsActive &&
                "motion-safe:transition-opacity motion-safe:duration-(--panel-animation-duration) motion-safe:ease-drawer",
              props.rightPanelOpen
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none absolute right-full mr-1 opacity-0",
            )}
            inert={!props.rightPanelOpen}
          >
            <RightPanelMaximizeControl
              maximized={props.maximized}
              onToggle={props.onToggleMaximized}
              shortcutLabel={props.maximizeShortcutLabel}
            />
          </span>
        ) : null}
        <div className="pointer-events-auto flex h-full items-center">{props.children}</div>
      </TooltipProvider>
    </div>
  );
}
