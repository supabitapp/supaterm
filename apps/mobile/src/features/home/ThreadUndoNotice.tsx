import { useAtomValue } from "@effect/atom-react";
import { macServiceDiskAccessNotice } from "@supaterm/client-runtime/connection";
import { MAC_SERVICE_DISK_ACCESS_URL } from "@supaterm/contracts/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Dialog from "../../components/ui/Dialog";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { SwipeableNotice, useNoticeBottom, type NoticeStackPlace } from "./SwipeableNotice";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { Toast } from "../../components/ui/Toast";
import { StoreUpdateToast } from "../app-store/StoreUpdateToast";
import { AppUpdateToast } from "../updates/AppUpdateToast";
import { HostPressurePill, type OpenThread } from "./HostPressurePill";
import {
  dismissThreadUndoNotice,
  extendThreadUndoNotices,
  registerUndoNoticeList,
  useThreadUndoNotices,
} from "./thread-undo-notice";
import { msg, part, plural, useGT, useMessages, type Msg } from "gt-react-native";

type Notice = ReturnType<typeof useThreadUndoNotices>[number];

const NOTICE_GAP = 8;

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
  MovedToCaptain: { message: msg("Moved to captain"), icon: "square.stack.3d.up" },
  RemovedFromCaptain: { message: msg("Removed from captain"), icon: "square.stack.3d.up" },
} satisfies Record<Notice["action"], { message: string | Msg; icon: AppSymbolName }>;

/**
 * The bottom notice slot: machine load, Mac service access, a downloaded app update, then a store
 * update, with brief undo notices stacked above it.
 * `onClearanceChange` reports how far above the bottom a list must end to stay clear of the
 * pill. Undo notices reserve nothing, so the list does not jump around them.
 */
export function ThreadUndoNotice(props: {
  readonly visible: boolean;
  readonly onOpenThread: OpenThread;
  readonly onClearanceChange: (clearance: number) => void;
  /** Shown in place of the load pill and undo toasts while selecting threads. */
  readonly selectionBar?: ReactNode;
}) {
  const bottom = useNoticeBottom();
  const pillHeight = useRef<number | null>(null);
  const [undoLift, setUndoLift] = useState(0);
  const hasSelectionBar = props.selectionBar !== undefined && props.selectionBar !== null;
  const reportClearance = (slotBottom: number) =>
    props.onClearanceChange(
      pillHeight.current === null ? 0 : slotBottom + pillHeight.current + NOTICE_GAP,
    );
  const slotMoved = useEffectEvent(reportClearance);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the slot moves with the keyboard and bars without the pill relaying out, and leaving selection hands the slot back to the pill, so the list's clearance follows it here
  useEffect(() => {
    if (!hasSelectionBar) slotMoved(bottom);
  }, [bottom, hasSelectionBar]);
  const showsNotices = props.visible && !hasSelectionBar;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- tells screens beside the list that the module-level notices already show here
  useEffect(() => (showsNotices ? registerUndoNoticeList() : undefined), [showsNotices]);
  if (!props.visible) return null;
  if (hasSelectionBar) {
    return (
      <View
        className="absolute inset-x-3 z-[100]"
        style={{ bottom }}
        pointerEvents="box-none"
        onLayout={(event) => {
          const { height } = event.nativeEvent.layout;
          props.onClearanceChange(height > 0 ? bottom + height + NOTICE_GAP : 0);
        }}
      >
        {props.selectionBar}
      </View>
    );
  }
  const reportPillHeight = (height: number | null) => {
    pillHeight.current = height;
    setUndoLift(height === null ? 0 : height + NOTICE_GAP);
    reportClearance(bottom);
  };
  return (
    <>
      <HostPressurePill
        onOpenThread={props.onOpenThread}
        onCollapsedHeightChange={reportPillHeight}
        onHeightChange={(height) => setUndoLift(height + NOTICE_GAP)}
        fallback={<ServiceNotice onCollapsedHeightChange={reportPillHeight} />}
      />
      <UndoNoticeStack lift={undoLift} />
    </>
  );
}

/** Undo notices, newest in front. Tapping the stack spreads it out to choose an older one. */
function UndoNoticeStack(props: { readonly lift: number }) {
  const notices = useThreadUndoNotices();
  const [spread, setSpread] = useState(false);
  const [height, setHeight] = useState(0);
  const stacked = notices.length > 1;
  if (spread && !stacked) setSpread(false);
  if (height > 0 && notices.length === 0) setHeight(0);
  const toggle = () => {
    if (!spread) extendThreadUndoNotices();
    setSpread(!spread);
  };
  return notices.map((notice, index) => {
    const behind = notices.length - 1 - index;
    return (
      <SwipeableUndoNotice
        key={notice.sequence}
        notice={notice}
        stack={{
          lift: props.lift + behind * (spread ? height + NOTICE_GAP : NOTICE_GAP),
          depth: spread ? 0 : behind,
          spread,
          onToggle: stacked ? toggle : undefined,
        }}
        onHeightChange={(next) => setHeight((tallest) => Math.max(tallest, next))}
      />
    );
  });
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

export function SwipeableUndoNotice(props: {
  readonly notice: Notice;
  readonly stack?: NoticeStackPlace;
  readonly bottom?: number;
  readonly onHeightChange?: (height: number) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { notice } = props;
  const content = NOTICE_CONTENT[notice.action];
  const count = notice.count ?? 1;
  const message =
    count <= 1 || notice.action === "MovedToCaptain" || notice.action === "RemovedFromCaptain"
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
  return (
    <SwipeableNotice
      label={`${message}. ${notice.title}`}
      stack={props.stack}
      bottom={props.bottom}
      onDismiss={() => dismissThreadUndoNotice(notice)}
    >
      <Pressable
        accessible={false}
        disabled={!props.stack?.onToggle}
        onPress={props.stack?.onToggle}
      >
        <Toast
          variant="capsule"
          message={message}
          description={notice.title}
          recessed={(props.stack?.depth ?? 0) > 0}
          onCollapsedHeightChange={props.onHeightChange}
          icon={content.icon}
          action={<Button label={gt`Undo`} onPress={() => void notice.undo()} />}
        />
      </Pressable>
    </SwipeableNotice>
  );
}
