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

import { PANE_FOCUS_KEYBINDING_COMMANDS } from "@supaterm/contracts";
import { orderedPanes } from "../../chatPanes/layout";
import { Kbd } from "../ui/kbd";
import { openThreadPickerBeside } from "../../chatPanes/actions";
import { usePaneScope } from "../../chatPanes/paneScope";
import { useChatPaneStore } from "../../chatPanes/store";
import { useShortcutHint, useShortcutLabel } from "../../hooks/useShortcutLabel";
import type { PanelLayoutControlsProps } from "../chat/PanelLayoutControls";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuShortcut, MenuTrigger } from "../ui/menu";
import { Separator } from "../ui/separator";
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
  paneClosable = false,
  panels,
}: {
  readonly paneId: string;
  readonly paneClosable?: boolean;
  readonly panels?: PanelLayoutControlsProps;
}) {
  const gt = useGT();
  const scope = usePaneScope();
  const splitRightShortcut = useShortcutLabel(panels ? "pane.splitRight" : null);
  const splitDownShortcut = useShortcutLabel(panels ? "pane.splitDown" : null);
  const closeShortcut = useShortcutLabel(panels ? "pane.close" : null, {
    context: { paneClosable },
  });
  const closeOthersShortcut = useShortcutLabel(panels ? "pane.closeOthers" : null);
  const closePane = () => useChatPaneStore.getState().close(paneId);
  const attention = panels?.showThreadPanelControl !== false && panels?.threadPanelHasAttention;
  return (
    <div
      className="flex h-full shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]"
      data-panel-layout-controls
    >
      <PaneFocusHint paneId={paneId} />
      {panels?.rightPanelOpen ? <Separator orientation="vertical" className="h-4 me-0.5" /> : null}
      <Menu>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    aria-label={gt`Pane actions`}
                    data-right-panel-toggle={panels ? "" : undefined}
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
        <MenuPopup align="end" side="bottom">
          <MenuItem
            disabled={scope?.canSplitRight === false}
            onClick={() => openThreadPickerBeside("right")}
          >
            <ColumnsIcon />
            <T>Split right</T>
            {splitRightShortcut ? <MenuShortcut>{splitRightShortcut}</MenuShortcut> : null}
          </MenuItem>
          <MenuItem
            disabled={scope?.canSplitDown === false}
            onClick={() => openThreadPickerBeside("bottom")}
          >
            <RowsIcon />
            <T>Split down</T>
            {splitDownShortcut ? <MenuShortcut>{splitDownShortcut}</MenuShortcut> : null}
          </MenuItem>
          <MenuSeparator />
          {panels ? <PanelMenuItems {...panels} /> : null}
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

function PanelMenuItems({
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
      <MenuSeparator />
    </>
  );
}
