import { startReferenceDrag } from "./chat/referenceDrag";
import { APP_DISPLAY_NAME } from "~/branding";
import { useBroadcastMode } from "~/hooks/useBroadcastMode";
import { useAtomValue } from "@effect/atom-react";
import { threadKey } from "@supaterm/client-runtime/state/entities";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { KeybindingCommand } from "@supaterm/contracts/keybindings";
import { type NavigateOptions, RouterContextProvider, useRouter } from "@tanstack/react-router";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ComposerHandleContext } from "../composerHandleContext";
import { OwnerWindowContext } from "../lib/ownerWindow";
import { moveWorkspaceFocus, startWorkspaceFocusIn } from "../lib/workspaceFocus";
import { usePanelAnimationSettings } from "../panelAnimations";
import { previewCommandAvailable, previewSurfaceCommands } from "../shortcuts/chatRouteCommands";
import type { AppRouter } from "../router";
import {
  type CommandHandlers,
  type CommandInvocation,
  registerCommands,
  runMainWindowCommand,
} from "../shortcuts/dispatcher";
import { useQuietThreadShell, useThreadState } from "../state/entities";
import { useEnvironmentShellStatus } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import {
  isThreadRoutePathname,
  isThreadRouteSnapshotAuthoritative,
  resolveThreadRouteRenderState,
} from "../threadRoutes";
import {
  type ThreadPopout,
  closeThreadPopout,
  revealThreadPopout,
  useThreadPopoutStore,
} from "../threadPopoutStore";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { registerOpenFavoriteEditorCommand } from "./chat/OpenInPickerShortcut";
import { LinkPullRequestDialogHost } from "./pullRequest/LinkPullRequestDialog";
import { ConfirmDialogHost } from "./ConfirmDialogHost";
import ChatView from "./ChatView";
import { useOpenThreadFamily } from "./ThreadRouteView";
import { dispatchPreviewAction } from "./preview/previewActionBus";
import { PortalContainerContext } from "./ui/portal-container";
import { SharedTooltipProvider } from "./ui/shared-tooltip";

function createPopoutRouter(router: AppRouter): AppRouter {
  const navigate = (options: NavigateOptions) => {
    const location = router.buildLocation(options);
    const target = useThreadPopoutStore
      .getState()
      .popouts.find((popout) => isThreadRoutePathname(location.pathname, popout.threadRef));
    if (target === undefined) {
      void window.desktopBridge?.revealWindow();
      return router.navigate(options);
    }
    revealThreadPopout(target.threadRef);
    return Promise.resolve();
  };
  return Object.create(router, { navigate: { value: navigate } });
}

// The app-wide commands a pop-out has no place for. Their keys bring the main window forward.
const MAIN_WINDOW_COMMANDS = [
  "commandPalette.toggle",
  "threadPicker.toggle",
  "filePicker.toggle",
  "projectSearch.toggle",
  "projectPicker.toggle",
  "chat.new",
  "chat.newLocal",
  "chat.newWithoutProject",
  "usage.open",
  "theme.select",
  "themeEditor.toggle",
] as const satisfies ReadonlyArray<KeybindingCommand>;

function startPopoutWindow(view: Window, environmentId: EnvironmentId): () => void {
  const browserCommands = previewSurfaceCommands(view, () => environmentId);
  const commands: CommandHandlers = { ...browserCommands };
  commands["appearance.cycle"] = (invocation) =>
    runMainWindowCommand("appearance.cycle", invocation);
  for (const command of MAIN_WINDOW_COMMANDS) {
    commands[command] = (invocation) => {
      if (!runMainWindowCommand(command, invocation)) return false;
      void window.desktopBridge?.revealWindow();
    };
  }
  commands["preview.toggle"] = () => {
    dispatchPreviewAction("toggle-panel", view);
  };
  const moveFocus =
    (direction: 1 | -1) =>
    ({ event }: CommandInvocation) => {
      if (event?.isComposing) return false;
      moveWorkspaceFocus(direction, undefined, view.document);
    };
  const stops = [
    startWorkspaceFocusIn(view.document),
    startReferenceDrag(view.document),
    registerOpenFavoriteEditorCommand(view),
    registerCommands(commands, {
      view,
      available: (command) =>
        !(command in browserCommands) ||
        previewCommandAvailable(view, () => environmentId, command),
    }),
    // Capture phase, so the key also leaves widgets that swallow keys, such as the terminal.
    registerCommands(
      { "workspace.focusNext": moveFocus(1), "workspace.focusPrevious": moveFocus(-1) },
      { view, capture: true },
    ),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}

export function ThreadPopoutWindow({ popout }: { readonly popout: ThreadPopout }) {
  const { threadRef } = popout;
  const router = useRouter();
  const [popoutRouter] = useState(() => createPopoutRouter(router));
  const shell = useQuietThreadShell(threadRef);
  const bootstrapComplete = isThreadRouteSnapshotAuthoritative(
    useEnvironmentShellStatus(threadRef.environmentId),
  );
  // An archived or deleted thread leaves the shell, so its own detail says which it was.
  const unlistedDetail = useThreadState(shell === null ? threadRef : null);
  useOpenThreadFamily(threadRef, bootstrapComplete && shell === null);
  const hidden = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom).has(
    threadKey(threadRef),
  );
  const gone =
    hidden ||
    resolveThreadRouteRenderState({
      bootstrapComplete,
      serverThreadExists: shell !== null,
      serverThreadDeleted: shell?.deletedAt != null,
      unlistedThreadDetail: unlistedDetail,
      draftThreadExists: false,
    }) === "missing";
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- closes the native window once its thread is deleted, archived or hidden by a tag filter
  useEffect(() => {
    if (gone) closeThreadPopout(threadRef);
  }, [gone, threadRef]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- starts the pop-out window's key scopes and area focus, and stops them when it closes
  useEffect(
    () => startPopoutWindow(popout.window, threadRef.environmentId),
    [popout.window, threadRef.environmentId],
  );
  const broadcasting = useBroadcastMode(popout.window);
  const panelAnimations = usePanelAnimationSettings();
  const composerRef = useRef<ChatComposerHandle | null>(null);

  if (gone) return null;
  return createPortal(
    <div
      className="flex h-dvh min-h-0 flex-col bg-background text-foreground"
      data-panel-animations={panelAnimations.active ? "true" : "false"}
      style={{ "--panel-animation-duration": `${panelAnimations.durationMs}ms` } as CSSProperties}
    >
      {/* React moves a title to the head of the document it is drawn in: the native window's name. */}
      <title>{broadcasting ? APP_DISPLAY_NAME : shell?.title}</title>
      <RouterContextProvider router={popoutRouter}>
        <OwnerWindowContext value={popout.window}>
          <PortalContainerContext value={popout.popups}>
            <ConfirmDialogHost />
            <LinkPullRequestDialogHost />
            <SharedTooltipProvider>
              <ComposerHandleContext value={composerRef}>
                <ChatView
                  environmentId={threadRef.environmentId}
                  threadId={threadRef.threadId}
                  routeKind="server"
                />
              </ComposerHandleContext>
            </SharedTooltipProvider>
          </PortalContainerContext>
        </OwnerWindowContext>
      </RouterContextProvider>
    </div>,
    popout.chat,
  );
}
