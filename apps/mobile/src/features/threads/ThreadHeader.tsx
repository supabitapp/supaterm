import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ThreadPinnedMessage } from "@supaterm/contracts/orchestrationV2";
import { useState } from "react";
import { useIsFocused } from "@react-navigation/native";
import { useHardwareKeyboardCommand } from "../keyboard/hardwareKeyboardCommands";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useStableCallback } from "../../lib/useStableCallback";
import { View } from "react-native";
import * as Dialog from "../../components/ui/Dialog";
import { useNowAfter } from "../../lib/clock";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentScopeDenied } from "../../state/session";
import { useThreadListActions } from "../home/useThreadListActions";
import { setCaptainActivityShown, useCaptainActivityShown } from "./captainActivity";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { threadTitleActions, threadTitleDeadline, threadTitleSnoozes } from "./threadTitleActions";
import { useThreadArtifactsMenu } from "./useThreadArtifactsMenu";
import { useThreadListNow } from "./use-thread-list-now";
import { appBarOverflowMenu } from "../../components/ui/menuActionItems";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";
import { pinnedMessageCaption, pinnedMessageTitle } from "./pinnedMessageLabels";
import { useGT, useMessages } from "gt-react-native";
import { useThreadServersMenu } from "./useThreadServersMenu";

export function ThreadHeader(props: {
  readonly thread?: EnvironmentThreadShell;
  readonly title: string;
  readonly subtitle: string;
  readonly subtitleAccent?: boolean;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  readonly pinnedMessages?: ReadonlyArray<ThreadPinnedMessage>;
  readonly onJumpToPinnedMessage?: (pin: ThreadPinnedMessage) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const serversMenu = useThreadServersMenu(
    {
      environmentId: EnvironmentId.make(props.gitControls.environmentId),
      threadId: ThreadId.make(props.gitControls.threadId),
    },
    terminalMenu !== null,
  );
  const environmentId = props.thread?.environmentId ?? null;
  const serverConfig = useEnvironmentServerConfig(environmentId);
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const thread = !denied && serverConfig ? props.thread : undefined;
  const triage = useThreadListActions();
  const [customFor, setCustomFor] = useState<string | null>(null);
  const listNow = useThreadListNow(thread ? [thread] : []);
  const gateNow = useNowAfter(threadTitleDeadline(thread ?? null));
  const now = new Date(Math.max(Date.parse(listNow), gateNow)).toISOString();
  const menu = thread && threadTitleActions(thread, now);
  const focused = useIsFocused();
  const togglePin = useStableCallback(() => {
    if (thread && menu) void triage[menu.pin](thread);
  });
  useHardwareKeyboardCommand(focused && menu ? "toggleThreadPin" : [], togglePin);
  const snoozeKey = thread && menu?.snooze ? `${environmentId}:${thread.id}` : null;
  if (customFor !== null && customFor !== snoozeKey) setCustomFor(null);
  const captainKey = props.thread?.captain
    ? scopedThreadKey(props.thread.environmentId, props.thread.id)
    : null;
  const captainActivityShown = useCaptainActivityShown(captainKey);
  const titleMenu: AppBarMenuItem[] = [];
  let quickAction: AppBarAction | undefined;
  const quickMenus: AppBarMenu[] = [];
  if (thread && menu && serverConfig) {
    const pin = menu.pin;
    titleMenu.push({
      id: pin,
      ...(pin === "pinThread"
        ? { title: gt({ context: "verb, thread action" })`Pin`, icon: "pin" }
        : { title: gt({ context: "verb, thread action" })`Unpin`, icon: "pin.slash" }),
      onPress: togglePin,
    });
    if (snoozeKey) {
      const date = new Date(now);
      const choices = threadTitleSnoozes(date, serverConfig.settings.snoozePresets, m);
      const snooze = {
        identifier: `${snoozeKey}:${date.toDateString()}`,
        title: gt`Snooze until`,
        icon: "clock" as const,
        items: [
          ...choices.map(({ pick, ...item }) => ({
            ...item,
            onPress: () => {
              const until = pick();
              if (until) void triage.snoozeThread(thread, until);
              else
                Dialog.alert(
                  gt`Could not snooze thread`,
                  gt`That snooze time has passed. Choose another time.`,
                );
            },
          })),
          {
            id: "custom",
            title: gt({ context: "custom snooze time" })`Custom…`,
            onPress: () => setCustomFor(snoozeKey),
          },
        ],
      };
      titleMenu.push({ id: snooze.identifier, ...snooze });
      quickMenus.push({ ...snooze, separateBackground: false });
    }
    const id = menu.primary;
    const action =
      id === "unsnoozeThread"
        ? { title: gt`Wake thread`, icon: "alarm" as const }
        : id === "reopenThread"
          ? {
              title: gt({ context: "verb, thread action" })`Reopen`,
              icon: "arrow.uturn.backward" as const,
            }
          : { title: gt`Mark as Done`, icon: "checkmark" as const };
    const onPress = () => void triage[id](thread);
    titleMenu.push({ id, ...action, onPress });
    if (id === "unsnoozeThread" && thread.doneOverride !== "done") {
      titleMenu.push({
        id: "markThreadDone",
        title: gt`Mark as Done`,
        icon: "checkmark",
        onPress: () => void triage.markThreadDone(thread),
      });
    }
    quickAction = {
      accessibilityLabel: action.title,
      icon: action.icon,
      separateBackground: false,
      onPress,
    };
  }
  if (captainKey !== null) {
    titleMenu.push({
      id: "captain-activity",
      title: captainActivityShown ? gt`Hide captain activity` : gt`Show captain activity`,
      icon: captainActivityShown ? "eye.slash" : "eye",
      onPress: () => setCaptainActivityShown(captainKey, !captainActivityShown),
    });
  }
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] = [];
  if (props.hasThreadCwd) {
    actions.push({
      accessibilityLabel: filesVisible ? gt`Close files` : gt`Open files`,
      icon: "folder",
      selected: filesVisible,
      disabled: !props.gitControls.canOpenFiles,
      separateBackground: false,
      onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
    });
  }
  const { pinnedMessages, onJumpToPinnedMessage } = props;
  const pinsMenu: AppBarMenu | null =
    pinnedMessages?.length && onJumpToPinnedMessage
      ? {
          title: gt`Pinned messages`,
          icon: "pin",
          items: pinnedMessages.map((pin) => ({
            id: pin.itemId,
            title: pinnedMessageTitle(pin, m),
            subtitle: pinnedMessageCaption(pin, m),
            onPress: () => onJumpToPinnedMessage(pin),
          })),
        }
      : null;
  const artifactsMenu = useThreadArtifactsMenu(
    props.thread && !props.draft
      ? { environmentId: props.thread.environmentId, threadId: props.thread.id }
      : null,
  );
  const menus = [
    pinsMenu,
    artifactsMenu,
    gitMenu,
    terminalMenu && serversMenu
      ? { ...terminalMenu, items: [...terminalMenu.items, serversMenu] }
      : terminalMenu,
  ].filter((menu): menu is AppBarMenu => menu !== null);

  if (quickAction && (actions.length || menus.length)) {
    quickMenus.push({
      ...appBarOverflowMenu(gt`More actions`, actions, menus),
      identifier: `thread-tools:${environmentId}:${props.thread?.id}`,
      separateBackground: false,
    });
  }
  const bar = (
    <AppBar
      title={props.title}
      titleMenu={{ items: titleMenu, paneWidth: panes.contentPaneWidth }}
      subtitle={props.subtitle}
      subtitleAccent={props.subtitleAccent}
      onBackToList={goBack}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt`Return to chat`,
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      horizontalActions={!!quickAction}
      actions={quickAction ? [quickAction] : actions}
      menus={quickAction ? quickMenus : menus}
      hideBottomBorder
    />
  );
  if (!thread || !customFor || customFor !== snoozeKey) return bar;
  return (
    <>
      {bar}
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, height: 1 }}>
        <CustomSnoozeSheet
          onClose={() => setCustomFor(null)}
          onSnooze={(until) => void triage.snoozeThread(thread, until)}
        />
      </View>
    </>
  );
}
