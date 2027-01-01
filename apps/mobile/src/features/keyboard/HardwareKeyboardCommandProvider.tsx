import { StackActions, useNavigation } from "@react-navigation/native";
import { Platform } from "react-native";
import {
  resolveThreadReferenceCopyTarget,
  type ThreadReferenceCopyTarget,
} from "@supaterm/client-runtime/thread-reference";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
  type ReactNode,
} from "react";

import { copyThreadReference } from "../../lib/copyThreadReference";
import { suppressKeyboardMotion } from "../../lib/motionInput";
import { rootStackState } from "../../lib/root-stack-reset";

import { workspaceTabRoutesOf } from "../layout/workspace-overlay-routes";
import {
  firstWorkspaceDetailOpen,
  workspaceHasColumns,
} from "../layout/workspace/workspace-selection-store";
import { SupatermKeyboardCommands } from "../../native/SupatermKeyboardCommands";
import { appAtomRegistry } from "../../state/atom-registry";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { uuidv4 } from "../../lib/uuid";
import { useForkThread } from "../threads/useForkThread";
import { threadArrangementOpenAtom } from "../../state/thread-order";
import type { GitActionProgress } from "../../state/use-vcs-action-state";
import { GitActionProgressOverlay } from "../threads/GitActionProgressOverlay";
import { startNewTaskAction } from "../threads/start-new-task-action";
import { readStartNewTaskDestination } from "../threads/use-start-new-task";
import { CommandPalette } from "./CommandPalette";
import {
  dispatchHardwareKeyboardCommand,
  getRegisteredHardwareKeyboardCommands,
  parseActiveThreadPath,
  subscribeToHardwareKeyboardCommandRegistrations,
  type HardwareKeyboardCommand,
} from "./hardwareKeyboardCommands";
import { threadJumpHints } from "./threadKeyboardShortcuts";
import { msg, useMessages } from "gt-react-native";

const EMPTY_COPY_FEEDBACK: GitActionProgress = {
  phase: "idle",
  label: null,
  description: null,
};
const COPY_FEEDBACK_DISMISS_MS = 3_000;

const CommandPaletteContext = createContext<ReactNode>(null);

/** Render inside the workspace so palette actions share its navigation and pane state. */
export function HardwareKeyboardCommandOverlay() {
  return use(CommandPaletteContext);
}

export function HardwareKeyboardCommandProvider({
  children,
  pathname,
}: PropsWithChildren<{ readonly pathname: string }>) {
  const messages = useMessages();
  const navigation = useNavigation();
  const [palette, setPalette] = useState<"commandPalette" | "threadPicker" | null>(null);
  const closePalette = useCallback(() => setPalette(null), []);
  const activeThreadRef = useMemo(() => parseActiveThreadPath(pathname), [pathname]);
  const activeThread = useQuietThreadShell(activeThreadRef);
  const forkThread = useForkThread();
  const canFork = useEnvironmentScope(
    activeThreadRef?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const copyTarget = useMemo(
    () =>
      activeThreadRef === null
        ? null
        : resolveThreadReferenceCopyTarget(
            {
              threadRef: activeThreadRef,
              title: activeThread?.title ?? "",
              pullRequests: activeThread?.pullRequests,
              linkedPullRequestUrl:
                (activeThread?.linkedPullRequest ?? activeThread?.branchPullRequest)?.url ?? null,
            },
            messages,
          ),
    [activeThread, activeThreadRef, messages],
  );
  const [copyFeedback, setCopyFeedback] = useState<GitActionProgress>(EMPTY_COPY_FEEDBACK);
  const copyRequestIdRef = useRef(0);
  const copyFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissCopyFeedback = useCallback(() => {
    if (copyFeedbackTimerRef.current !== null) {
      clearTimeout(copyFeedbackTimerRef.current);
      copyFeedbackTimerRef.current = null;
    }
    setCopyFeedback(EMPTY_COPY_FEEDBACK);
  }, []);
  const showCopyFeedback = useCallback((feedback: GitActionProgress) => {
    if (copyFeedbackTimerRef.current !== null) {
      clearTimeout(copyFeedbackTimerRef.current);
    }
    setCopyFeedback(feedback);
    copyFeedbackTimerRef.current = setTimeout(() => {
      copyFeedbackTimerRef.current = null;
      setCopyFeedback(EMPTY_COPY_FEEDBACK);
    }, COPY_FEEDBACK_DISMISS_MS);
  }, []);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- clears the copy feedback timer on unmount
  useEffect(
    () => () => {
      if (copyFeedbackTimerRef.current !== null) {
        clearTimeout(copyFeedbackTimerRef.current);
      }
    },
    [],
  );
  const copyReference = useCallback(
    (target: ThreadReferenceCopyTarget) => {
      const requestId = ++copyRequestIdRef.current;
      void copyThreadReference(target).then((didCopy) => {
        if (requestId !== copyRequestIdRef.current) return;
        showCopyFeedback(
          didCopy
            ? {
                phase: "success",
                label: target.successTitle,
                description: target.description,
              }
            : {
                phase: "error",
                label: target.failureTitle,
                description: messages(msg("Try again.")),
              },
        );
      });
    },
    [messages, showCopyFeedback],
  );
  const registeredCommands = useSyncExternalStore(
    subscribeToHardwareKeyboardCommandRegistrations,
    getRegisteredHardwareKeyboardCommands,
    getRegisteredHardwareKeyboardCommands,
  );
  const enabledCommands = useMemo(() => {
    const commands = new Set<HardwareKeyboardCommand>(registeredCommands);
    commands.add("newTask");
    const onTerminal = pathname.split("/")[4] === "terminal";
    // Android jumps with Ctrl and a digit, which a terminal needs as a control code.
    const terminalTakesControl = Platform.OS === "android" && onTerminal;
    if (!terminalTakesControl) {
      commands.add("commandPalette");
      commands.add("arrangeThreads");
      commands.add("threadPicker");
    } else {
      commands.delete("toggleThreadPin");
      commands.delete("toggleSearchSort");
    }
    if ((pathname !== "/" && !pathname.startsWith("/threads/")) || terminalTakesControl) {
      for (const command of commands) {
        if (command.startsWith("thread.jump.")) commands.delete(command);
      }
    }
    if (pathname !== "/" || navigation.canGoBack()) commands.add("back");
    if (activeThreadRef !== null) {
      if (!terminalTakesControl) commands.add("files");
      commands.add("agents");
      commands.add("terminal");
      commands.add("review");
      if (!onTerminal) commands.add("copyThreadReference");
      if (canFork && !onTerminal) commands.add("forkThread");
    }
    return [...commands];
  }, [activeThreadRef, canFork, pathname, registeredCommands, navigation]);

  const onCommand = useCallback(
    (command: HardwareKeyboardCommand) => {
      if (command === "threadJumpHold" || command === "threadJumpRelease") {
        threadJumpHints.setModifierHeld(command === "threadJumpHold");
        return;
      }
      suppressKeyboardMotion();
      if (command === "commandPalette" || command === "threadPicker") {
        setPalette(command);
        return;
      }
      if (command === "focusSearch") {
        // The list under a sheet or modal stays mounted with its search handler registered.
        const state = rootStackState(navigation);
        const routes = state?.routes.slice(0, state.index + 1) ?? [];
        if (workspaceTabRoutesOf(routes).overlays.length > 0) return;
      }
      if (dispatchHardwareKeyboardCommand(command)) return;

      if (command === "forkThread") {
        if (activeThreadRef === null || activeThread === null || !canFork) return;
        forkThread(activeThreadRef, activeThread.title);
        return;
      }

      if (command === "copyThreadReference") {
        if (copyTarget === null) return;
        copyReference(copyTarget);
        return;
      }

      if (command === "arrangeThreads") {
        appAtomRegistry.set(threadArrangementOpenAtom, true);
        return;
      }
      if (command === "newTask") {
        const requestId = uuidv4();
        void readStartNewTaskDestination(requestId).then((destination) =>
          navigation.dispatch(startNewTaskAction(requestId, destination)),
        );
        return;
      }
      if (command === "back") {
        // Beside a visible list, the first detail page has nothing to go back to.
        if (Platform.OS === "ios" && workspaceHasColumns() && firstWorkspaceDetailOpen(navigation))
          return;
        if (navigation.canGoBack()) {
          navigation.goBack();
        } else {
          navigation.dispatch(StackActions.replace("Home"));
        }
        return;
      }

      const thread = parseActiveThreadPath(pathname);
      if (!thread) return;
      if (command === "files" && !/\/files(?:\/|$)/.test(pathname)) {
        navigation.navigate("ThreadFiles", thread);
      }
      if (command === "agents") {
        navigation.navigate("ThreadAgents", thread);
      }
      if (command === "terminal" && !/\/terminal(?:\/|$)/.test(pathname)) {
        navigation.navigate("ThreadTerminal", thread);
      }
      if (command === "review" && !/\/review(?:\/|$)/.test(pathname)) {
        navigation.navigate("ThreadReview", thread);
      }
    },
    [
      activeThread,
      activeThreadRef,
      canFork,
      copyReference,
      copyTarget,
      forkThread,
      navigation,
      pathname,
    ],
  );

  const paletteOverlay = useMemo(
    () =>
      palette ? (
        <CommandPalette
          initialMode={palette}
          pathname={pathname}
          onClose={closePalette}
          onCommand={onCommand}
          onCopyThread={copyReference}
        />
      ) : null,
    [closePalette, copyReference, onCommand, palette, pathname],
  );

  return (
    <CommandPaletteContext value={paletteOverlay}>
      <SupatermKeyboardCommands enabledCommands={enabledCommands} onCommand={onCommand}>
        {children}
      </SupatermKeyboardCommands>
      <GitActionProgressOverlay progress={copyFeedback} onDismiss={dismissCopyFeedback} />
    </CommandPaletteContext>
  );
}
