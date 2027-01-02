import { SwipeableUndoNotice } from "../home/ThreadUndoNotice";
import { useThreadUndoNotices, useUndoNoticeInList } from "../home/thread-undo-notice";

/** Undoes a thread's move to or from a captain where it was made. Lists have their own notices. */
export function CaptainUndoToast(props: {
  readonly bottom: number;
  /** A thread list can be on screen too. */
  readonly besideList?: boolean;
}) {
  const notice = useThreadUndoNotices().findLast(
    ({ action }) => action === "MovedToCaptain" || action === "RemovedFromCaptain",
  );
  const shownInList = useUndoNoticeInList();
  if (notice === undefined || (props.besideList && shownInList)) return null;
  // A swipe that is still sliding the last one out must not take this one along.
  return <SwipeableUndoNotice key={notice.sequence} notice={notice} bottom={props.bottom} />;
}
