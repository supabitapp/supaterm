import { useAtomValue } from "@effect/atom-react";
import { macServiceDiskAccessNotice } from "@supaterm/client-runtime/connection";
import { MAC_SERVICE_DISK_ACCESS_URL } from "@supaterm/contracts/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Dialog from "../../components/ui/Dialog";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { SwipeableNotice, useNoticeBottom } from "./SwipeableNotice";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { Toast } from "../../components/ui/Toast";
import { StoreUpdateToast } from "../app-store/StoreUpdateToast";
import { AppUpdateToast } from "../updates/AppUpdateToast";
import { HostPressurePill, type OpenThread } from "./HostPressurePill";
import {
  dismissThreadUndoNotice,
  readThreadUndoNotice,
  useThreadUndoNotice,
} from "./thread-undo-notice";
import { msg, part, plural, useGT, useMessages, type Msg } from "gt-react-native";

type Notice = NonNullable<ReturnType<typeof useThreadUndoNotice>>;

const NOTICE_CONTENT = {
  Done: { message: msg("Marked as Done"), icon: "checkmark.circle" },
  Snoozed: {
    message: msg({ context: "notice, the thread was snoozed" })`Snoozed`,
    icon: "clock",
  },
  Unpinned: {
    message: msg({ context: "notice, the thread was unpinned" })`Unpinned`,
    icon: "pin.slash",
  },
} satisfies Record<Notice["action"], { message: string | Msg; icon: AppSymbolName }>;

/**
 * The bottom notice slot: undo, machine load, Mac service access, a downloaded app update,
 * then a store update.
 * `onClearanceChange` reports how far above the bottom a list must end to stay clear of the
 * pill. The brief undo notice keeps what was reserved, so the list does not jump around it.
 */
export function ThreadUndoNotice(props: {
  readonly visible: boolean;
  readonly onOpenThread: OpenThread;
  readonly onClearanceChange: (clearance: number) => void;
  /** Shown in place of the load pill and undo toast while selecting threads. */
  readonly selectionBar?: ReactNode;
}) {
  const notice = useThreadUndoNotice();
  const bottom = useNoticeBottom();
  const pillHeight = useRef<number | null>(null);
  const hasSelectionBar = props.selectionBar !== undefined && props.selectionBar !== null;
  const reportClearance = (slotBottom: number) =>
    props.onClearanceChange(pillHeight.current === null ? 0 : slotBottom + pillHeight.current + 8);
  const slotMoved = useEffectEvent(reportClearance);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the slot moves with the keyboard and bars without the pill relaying out, and leaving selection hands the slot back to the pill, so the list's clearance follows it here
  useEffect(() => {
    if (!hasSelectionBar) slotMoved(bottom);
  }, [bottom, hasSelectionBar]);
  // Replacing a notice must also cancel the native gesture tracking the old one.
  const [instance, setInstance] = useState({ notice, key: 0 });
  if (instance.notice !== notice) setInstance({ notice, key: instance.key + 1 });
  if (!props.visible) return null;
  if (hasSelectionBar) {
    return (
      <View
        className="absolute inset-x-3 z-[100]"
        style={{ bottom }}
        pointerEvents="box-none"
        onLayout={(event) => {
          const { height } = event.nativeEvent.layout;
          props.onClearanceChange(height > 0 ? bottom + height + 8 : 0);
        }}
      >
        {props.selectionBar}
      </View>
    );
  }
  if (notice === null) {
    const reportPillHeight = (height: number | null) => {
      pillHeight.current = height;
      reportClearance(bottom);
    };
    return (
      <HostPressurePill
        onOpenThread={props.onOpenThread}
        onCollapsedHeightChange={reportPillHeight}
        fallback={<ServiceNotice onCollapsedHeightChange={reportPillHeight} />}
      />
    );
  }
  return <SwipeableUndoNotice key={instance.key} notice={notice} />;
}

function ServiceNotice(props: {
  readonly onCollapsedHeightChange: (height: number | null) => void;
}) {
  const m = useMessages();
  const environments = useAtomValue(environmentPresentations.presentationsAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const notice = AsyncResult.isSuccess(preferences)
    ? macServiceDiskAccessNotice(
        environments.values(),
        preferences.value.dismissedMacServices ?? [],
      )
    : null;
  if (!notice) {
    return (
      <AppUpdateToast
        onCollapsedHeightChange={props.onCollapsedHeightChange}
        fallback={<StoreUpdateToast onCollapsedHeightChange={props.onCollapsedHeightChange} />}
      />
    );
  }
  const dismiss = () =>
    void savePreferences({
      transform: (current) => ({
        dismissedMacServices: [...(current.dismissedMacServices ?? []), notice.environmentId],
      }),
    });
  const title = m(notice.title);
  const description = m(notice.description);
  return (
    <SwipeableNotice
      key={notice.environmentId}
      label={`${title}. ${description}`}
      wide
      onDismiss={dismiss}
    >
      <Toast
        tone="warning"
        message={title}
        description={description}
        onDismiss={dismiss}
        action={
          <Button
            label={m(notice.action)}
            onPress={async () => {
              if (!(await tryOpenExternalUrl(MAC_SERVICE_DISK_ACCESS_URL))) {
                Dialog.alert(m(msg("Could not open link")), MAC_SERVICE_DISK_ACCESS_URL);
              }
            }}
          />
        }
        onCollapsedHeightChange={props.onCollapsedHeightChange}
      />
    </SwipeableNotice>
  );
}

function SwipeableUndoNotice(props: { readonly notice: Notice }) {
  const gt = useGT();
  const m = useMessages();
  const { notice } = props;
  const content = NOTICE_CONTENT[notice.action];
  const count = notice.count ?? 1;
  const message =
    count <= 1
      ? m(content.message)
      : notice.action === "Done"
        ? gt`${plural(
            { count },
            {
              one: part`Marked ${{ count }} thread as Done`,
              other: part`Marked ${{ count }} threads as Done`,
            },
          )}`
        : notice.action === "Snoozed"
          ? gt`${plural(
              { count },
              {
                one: part`Snoozed ${{ count }} thread`,
                other: part`Snoozed ${{ count }} threads`,
              },
            )}`
          : gt`${plural(
              { count },
              {
                one: part`Unpinned ${{ count }} thread`,
                other: part`Unpinned ${{ count }} threads`,
              },
            )}`;
  const dismiss = () => {
    // A newer action can replace the notice while the swipe is animating out.
    if (readThreadUndoNotice() === notice) dismissThreadUndoNotice();
  };
  return (
    <SwipeableNotice label={message} onDismiss={dismiss}>
      <Toast
        variant="capsule"
        message={message}
        icon={content.icon}
        action={<Button label={gt`Undo`} onPress={() => void notice.undo()} />}
      />
    </SwipeableNotice>
  );
}
