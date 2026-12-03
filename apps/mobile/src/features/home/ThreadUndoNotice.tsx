import { SwipeableNotice } from "./SwipeableNotice";
import { useState } from "react";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { Toast } from "../../components/ui/Toast";
import { HostPressurePill, type OpenThread } from "./HostPressurePill";
import {
  dismissThreadUndoNotice,
  readThreadUndoNotice,
  useThreadUndoNotice,
} from "./thread-undo-notice";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";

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

export function ThreadUndoNotice(props: {
  readonly visible: boolean;
  readonly onOpenThread: OpenThread;
}) {
  const notice = useThreadUndoNotice();
  // Replacing a notice must also cancel the native gesture tracking the old one.
  const [instance, setInstance] = useState({ notice, key: 0 });
  if (instance.notice !== notice) setInstance({ notice, key: instance.key + 1 });
  if (!props.visible) return null;
  if (notice === null) return <HostPressurePill onOpenThread={props.onOpenThread} />;
  return <SwipeableUndoNotice key={instance.key} notice={notice} />;
}

function SwipeableUndoNotice(props: { readonly notice: Notice }) {
  const gt = useGT();
  const m = useMessages();
  const { notice } = props;
  const content = NOTICE_CONTENT[notice.action];
  const dismiss = () => {
    // A newer action can replace the notice while the swipe is animating out.
    if (readThreadUndoNotice() === notice) dismissThreadUndoNotice();
  };
  return (
    <SwipeableNotice label={m(content.message)} onDismiss={dismiss}>
      <Toast
        variant="capsule"
        message={m(content.message)}
        icon={content.icon}
        action={{ label: gt`Undo`, onPress: () => void notice.undo() }}
      />
    </SwipeableNotice>
  );
}
