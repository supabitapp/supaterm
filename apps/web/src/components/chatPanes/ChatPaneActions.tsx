import {
  ColumnsIcon,
  EllipsisIcon,
  PanelRightIcon,
  RowsIcon,
  SquareIcon,
  SquareMenuIcon,
  SquareTerminalIcon,
  XIcon,
} from "@supaterm/icons";

import type { ReactNode } from "react";
import { PANE_FOCUS_KEYBINDING_COMMANDS } from "@supaterm/contracts";
import { orderedPanes, type PaneSplitEdge } from "../../chatPanes/layout";
import { Kbd } from "../ui/kbd";
import { openThreadPickerBeside } from "../../chatPanes/actions";
import { usePaneScope } from "../../chatPanes/paneScope";
import { useChatPaneStore } from "../../chatPanes/store";
import { useShortcutHint, useShortcutLabel } from "../../hooks/useShortcutLabel";
import type { PanelLayoutControlsProps } from "../chat/PanelLayoutControls";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuShortcut, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { T, useGT } from "gt-react";

function PaneFocusHint({ paneId }: { paneId: string }) {
  const command = useChatPaneStore(({ layout }) => {
    if (!layout) return null;
    const index = orderedPanes(layout).findIndex((pane) => pane.id === paneId);
    return PANE_FOCUS_KEYBINDING_COMMANDS[index] ?? null;
  });
  const shortcut = useShortcutHint(command);
  return shortcut ? (
    <Kbd aria-hidden className="absolute end-full me-1">
      {shortcut}
    </Kbd>
  ) : null;
}

/** A split pane's header actions: the panel toggles fold into a menu so close stays one click. */
export function ChatPaneActions({
  paneId,
  deferFocus,
  shortcuts,
  panelMenu,
  attention,
}: {
  readonly paneId: string;
  readonly deferFocus?: boolean;
  readonly shortcuts?: { paneClosable: boolean };
  readonly panelMenu?: ReactNode;
  readonly attention?: boolean;
}) {
  const gt = useGT();
  const scope = usePaneScope();
  const splitRightShortcut = useShortcutLabel(shortcuts ? "pane.splitRight" : null);
  const splitDownShortcut = useShortcutLabel(shortcuts ? "pane.splitDown" : null);
  const closeShortcut = useShortcutLabel(shortcuts ? "pane.close" : null, {
    context: { paneClosable: shortcuts?.paneClosable ?? false },
  });
  const closeOthersShortcut = useShortcutLabel(shortcuts ? "pane.closeOthers" : null);
  const splitPane = (edge: PaneSplitEdge) => {
    if (deferFocus) useChatPaneStore.getState().focus(paneId);
    openThreadPickerBeside(edge);
  };
  const closePane = () => useChatPaneStore.getState().close(paneId);
  return (
    <div
      className="flex h-full shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]"
      data-defer-pane-focus={deferFocus || undefined}
      data-panel-layout-controls
    >
      <PaneFocusHint paneId={paneId} />
      <Menu
        onOpenChange={(open, details) => {
          if (!open && deferFocus && details.reason === "item-press") {
            useChatPaneStore.getState().focus(paneId);
          }
        }}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    aria-label={gt`Pane actions`}
                    data-right-panel-toggle={panelMenu ? "" : undefined}
                    size="icon-sm"
                    variant="ghost"
                  />
                }
              >
                <EllipsisIcon className="size-4 opacity-80" />
                {attention ? (
                  <span
                    aria-hidden
                    className="absolute top-1 right-1 size-1.5 rounded-full bg-warning ring-2 ring-background"
                  />
                ) : null}
              </MenuTrigger>
            }
          />
          <TooltipPopup side="bottom">
            <T>Pane actions</T>
          </TooltipPopup>
        </Tooltip>
        <MenuPopup align="end" side="bottom" data-defer-pane-focus={deferFocus || undefined}>
          <MenuItem disabled={scope?.canSplitRight === false} onClick={() => splitPane("right")}>
            <ColumnsIcon />
            <T>Split right</T>
            {splitRightShortcut ? <MenuShortcut>{splitRightShortcut}</MenuShortcut> : null}
          </MenuItem>
          <MenuItem disabled={scope?.canSplitDown === false} onClick={() => splitPane("bottom")}>
            <RowsIcon />
            <T>Split down</T>
            {splitDownShortcut ? <MenuShortcut>{splitDownShortcut}</MenuShortcut> : null}
          </MenuItem>
          <MenuSeparator />
          {panelMenu ? (
            <>
              {panelMenu}
              <MenuSeparator />
            </>
          ) : null}
          <MenuItem onClick={() => useChatPaneStore.getState().closeOthers(paneId)}>
            <SquareIcon />
            <T>Close other panes</T>
            {closeOthersShortcut ? <MenuShortcut>{closeOthersShortcut}</MenuShortcut> : null}
          </MenuItem>
          <MenuItem onClick={closePane}>
            <XIcon />
            <T>Close pane</T>
            {closeShortcut ? <MenuShortcut>{closeShortcut}</MenuShortcut> : null}
          </MenuItem>
        </MenuPopup>
      </Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label={gt`Close pane`}
              size="icon-sm"
              variant="ghost"
              onClick={closePane}
            />
          }
        >
          <XIcon className="size-4 opacity-80" />
        </TooltipTrigger>
        <TooltipPopup side="bottom" shortcut={closeShortcut}>
          <T>Close pane</T>
        </TooltipPopup>
      </Tooltip>
    </div>
  );
}

export function PanelMenuItems({
  showThreadPanelControl = true,
  terminalAvailable,
  terminalOpen,
  terminalShortcutLabel,
  threadPanelOpen,
  threadPanelShortcutLabel,
  threadPanelHasAttention,
  rightPanelAvailable,
  rightPanelOpen,
  rightPanelShortcutLabel,
  onToggleTerminal,
  onToggleThreadPanel,
  onToggleRightPanel,
}: PanelLayoutControlsProps) {
  const gt = useGT();
  return (
    <>
      {showThreadPanelControl ? (
        <MenuItem onClick={onToggleThreadPanel}>
          <SquareMenuIcon />
          {threadPanelOpen ? gt`Hide thread details` : gt`Show thread details`}
          {threadPanelHasAttention ? (
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
          ) : null}
          {threadPanelShortcutLabel ? (
            <MenuShortcut>{threadPanelShortcutLabel}</MenuShortcut>
          ) : null}
        </MenuItem>
      ) : null}
      <MenuItem disabled={!terminalAvailable} onClick={onToggleTerminal}>
        <SquareTerminalIcon />
        {terminalOpen ? gt`Hide terminal` : gt`Show terminal`}
        {terminalAvailable && terminalShortcutLabel ? (
          <MenuShortcut>{terminalShortcutLabel}</MenuShortcut>
        ) : null}
      </MenuItem>
      <MenuItem disabled={!rightPanelAvailable} onClick={onToggleRightPanel}>
        <PanelRightIcon />
        {rightPanelOpen ? gt`Hide right panel` : gt`Show right panel`}
        {rightPanelAvailable && rightPanelShortcutLabel ? (
          <MenuShortcut>{rightPanelShortcutLabel}</MenuShortcut>
        ) : null}
      </MenuItem>
    </>
  );
}
