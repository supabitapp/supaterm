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
import { useShortcutHints } from "../../hooks/useShortcutHints";
import { Kbd } from "../ui/kbd";
import { openThreadPickerBeside } from "../../chatPanes/actions";
import { usePaneScope } from "../../chatPanes/paneScope";
import { useChatPaneStore } from "../../chatPanes/store";
import { useShortcutLabel } from "../../hooks/useShortcutLabel";
import type { PanelLayoutControlsProps } from "../chat/PanelLayoutControls";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuShortcut, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { T, useGT } from "gt-react";

export function ChatPaneCloseButton({
  paneId,
  shortcut,
}: {
  readonly paneId: string;
  /** The key that closes this pane, where one reaches it. */
  readonly shortcut: string | null;
}) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={gt`Close pane`}
            size="icon-sm"
            variant="ghost"
            onClick={() => useChatPaneStore.getState().close(paneId)}
          />
        }
      >
        <XIcon className="size-4 opacity-80" />
      </TooltipTrigger>
      <TooltipPopup side="bottom" shortcut={shortcut}>
        <T>Close pane</T>
      </TooltipPopup>
    </Tooltip>
  );
}

function PaneFocusHint({ paneId }: { paneId: string }) {
  const showHints = useShortcutHints(true);
  const command = useChatPaneStore(({ layout }) => {
    if (!showHints || !layout) return null;
    const index = orderedPanes(layout).findIndex((pane) => pane.id === paneId);
    return PANE_FOCUS_KEYBINDING_COMMANDS[index] ?? null;
  });
  const shortcut = useShortcutLabel(command);
  return shortcut ? (
    <Kbd aria-hidden className="absolute end-full me-1">
      {shortcut}
    </Kbd>
  ) : null;
}

/** A split pane's header actions: the panel toggles fold into a menu so close stays one click. */
export function ChatPaneActions({
  paneId,
  paneClosable,
  showThreadPanelControl = true,
  terminalAvailable,
  terminalOpen,
  terminalShortcutLabel,
  threadPanelOpen,
  threadPanelShortcutLabel,
  threadPanelHasAttention = false,
  rightPanelAvailable,
  rightPanelOpen,
  rightPanelShortcutLabel,
  onToggleTerminal,
  onToggleThreadPanel,
  onToggleRightPanel,
}: PanelLayoutControlsProps & {
  readonly paneId: string;
  /** Whether the close shortcut reaches this pane. */
  readonly paneClosable: boolean;
}) {
  const gt = useGT();
  const scope = usePaneScope();
  const splitRightShortcut = useShortcutLabel("pane.splitRight");
  const splitDownShortcut = useShortcutLabel("pane.splitDown");
  const closeShortcut = useShortcutLabel("pane.close", { context: { paneClosable } });
  const closeOthersShortcut = useShortcutLabel("pane.closeOthers");
  const attention = showThreadPanelControl && threadPanelHasAttention;
  return (
    <div
      className="relative flex h-full shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]"
      data-panel-layout-controls
    >
      <PaneFocusHint paneId={paneId} />
      <Menu>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    aria-label={gt`Pane actions`}
                    data-right-panel-toggle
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
          {showThreadPanelControl ? (
            <MenuItem onClick={onToggleThreadPanel}>
              <SquareMenuIcon />
              {threadPanelOpen ? gt`Hide thread details` : gt`Show thread details`}
              {attention ? (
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
          <MenuItem onClick={() => useChatPaneStore.getState().closeOthers(paneId)}>
            <SquareIcon />
            <T>Close other panes</T>
            {closeOthersShortcut ? <MenuShortcut>{closeOthersShortcut}</MenuShortcut> : null}
          </MenuItem>
          <MenuItem onClick={() => useChatPaneStore.getState().close(paneId)}>
            <XIcon />
            <T>Close pane</T>
            {closeShortcut ? <MenuShortcut>{closeShortcut}</MenuShortcut> : null}
          </MenuItem>
        </MenuPopup>
      </Menu>
      {/* Beside the right panel's own controls, a close button would read as closing the panel. */}
      {rightPanelOpen ? null : <ChatPaneCloseButton paneId={paneId} shortcut={closeShortcut} />}
    </div>
  );
}
