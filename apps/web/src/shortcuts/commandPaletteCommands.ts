import type { AnyRouter } from "@tanstack/react-router";
import { msg, mSource, select, type M } from "gt-react";

import {
  dispatchCommandPalette,
  isCommandPaletteMounted,
  useCommandPaletteStore,
} from "../commandPaletteStore";
import { overlayModeForCommand } from "../components/CommandPalette.logic";
import { notifyThemeSaveFailure } from "../components/CommandPaletteThemeItems";
import { toggleThemeEditorForTheme } from "../components/settings/themeEditorStore";
import { toastManager } from "../components/ui/toast";
import { getThemeSnapshot, setAppearanceMode } from "../hooks/useTheme";
import { isRightPanelOpen, selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { readPagePanelRef } from "../state/pagePanel";
import { type CommandHandler, type CommandScopeOptions, registerCommands } from "./dispatcher";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { resolveThreadRouteTarget } from "../threadRoutes";

const toggleOverlay =
  (command: Parameters<typeof overlayModeForCommand>[0]): CommandHandler =>
  ({ repeat }) => {
    const mode = overlayModeForCommand(command);
    if (mode === null) return false;
    if (repeat) return;
    dispatchCommandPalette({ _tag: "ToggleMode", mode });
  };

/**
 * Palette, theme and page commands. They read the route, panels and theme
 * when they run, and are live only while the palette is mounted.
 */
export function installCommandPaletteCommands(
  router: AnyRouter,
  options: Pick<CommandScopeOptions, "keybindings"> & { messages?: M } = {},
): () => void {
  const m = options.messages ?? mSource;
  const readRouteTarget = () => resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});

  // A child search goes back to the palette on Escape before
  // its own widgets or the dialog can treat the key as a close.
  const disposeEscape = registerCommands(
    {},
    {
      capture: true,
      when: isCommandPaletteMounted,
      onKeyDown: (event) => {
        if (event.isComposing || event.keyCode === 229 || event.key !== "Escape") return false;
        const { open, mode } = useCommandPaletteStore.getState();
        if (!open || mode === "command") return false;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        dispatchCommandPalette({ _tag: "BackToCommand" });
      },
    },
  );

  const openPage =
    (to: "/usage" | "/automations"): CommandHandler =>
    ({ repeat }) => {
      if (repeat) return;
      dispatchCommandPalette({ _tag: "SetOpen", open: false });
      void router.navigate({ to });
    };

  const disposeCommands = registerCommands(
    {
      "appearance.cycle": ({ repeat }) => {
        if (repeat) return;
        const { appearanceMode } = getThemeSnapshot();
        const nextMode =
          appearanceMode === "system" ? "light" : appearanceMode === "light" ? "dark" : "system";
        if (!setAppearanceMode(nextMode)) {
          notifyThemeSaveFailure(m);
          return;
        }
        toastManager.add({
          id: "appearance-cycle",
          title: m(
            msg`${select(
              { mode: nextMode },
              {
                system: "Appearance: System",
                light: "Appearance: Light",
                other: "Appearance: Dark",
              },
            )}`,
          ),
          timeout: 1500,
        });
      },
      "theme.select": ({ repeat }) => {
        if (repeat) return;
        dispatchCommandPalette({ _tag: "OpenChangeTheme" });
      },
      "themeEditor.toggle": ({ repeat }) => {
        if (repeat) return;
        const { theme, themeHalves, resolvedTheme } = getThemeSnapshot();
        toggleThemeEditorForTheme({ theme, themeHalves, initialAppearance: resolvedTheme });
      },
      "usage.open": openPage("/usage"),
      "automations.open": openPage("/automations"),
      "commandPalette.toggle": toggleOverlay("commandPalette.toggle"),
      "threadPicker.toggle": toggleOverlay("threadPicker.toggle"),
      "filePicker.toggle": toggleOverlay("filePicker.toggle"),
      "projectSearch.toggle": toggleOverlay("projectSearch.toggle"),
    },
    {
      ...options,
      when: isCommandPaletteMounted,
      context: () => {
        const target = readRouteTarget();
        const threadRef = target?.kind === "server" ? target.threadRef : null;
        return {
          terminalOpen: threadRef
            ? selectThreadTerminalUiState(
                useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
                threadRef,
              ).terminalOpen
            : false,
          rightPanelOpen: isRightPanelOpen(
            threadRef ?? readPagePanelRef(router.state.location.pathname),
          ),
          previewOpen: threadRef
            ? selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef) ===
              "preview"
            : false,
          usagePageOpen: router.state.location.pathname === "/usage",
          draftThreadRoute: target?.kind === "draft",
        };
      },
    },
  );

  return () => {
    disposeEscape();
    disposeCommands();
  };
}
