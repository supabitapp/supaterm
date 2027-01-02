import { useAtomValue } from "@effect/atom-react";
import { UndoIcon } from "@supaterm/icons";
import { useState } from "react";

import {
  threadUndoLabel,
  undoLatestThreadAction,
  useThreadUndoNotice,
} from "../../hooks/showThreadUndoNotice";
import { cn } from "../../lib/utils";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { InlineButton } from "../ui/button";
import { SidebarMenuItem } from "../ui/sidebar";
import { msg, part, plural, useMessages } from "gt-react";

const SHORT_SUMMARY = {
  Done: ({ count }: { count: number }) =>
    msg`${plural({ count }, { "=1": "Done,", other: part`Done ${{ count }},` })}`,
  Snoozed: ({ count }: { count: number }) =>
    msg`${plural({ count }, { "=1": "Snoozed,", other: part`Snoozed ${{ count }},` })}`,
  Unpinned: ({ count }: { count: number }) =>
    msg`${plural({ count }, { "=1": "Unpinned,", other: part`Unpinned ${{ count }},` })}`,
  Archived: ({ count }: { count: number }) =>
    msg`${plural({ count }, { "=1": "Archived,", other: part`Archived ${{ count }},` })}`,
  MovedToCaptain: ({ count }: { count: number }) =>
    msg`${plural({ count }, { "=1": "Moved,", other: part`Moved ${{ count }},` })}`,
  RemovedFromCaptain: ({ count }: { count: number }) =>
    msg`${plural({ count }, { "=1": "Removed,", other: part`Removed ${{ count }},` })}`,
  Discarded: ({ count }: { count: number }) =>
    msg`${plural({ count }, { "=1": "Discarded,", other: part`Discarded ${{ count }},` })}`,
};

/** Fills the free space in the sidebar footer's utility row, so it never moves or covers the list. */
export function SidebarThreadUndoNotice() {
  const messages = useMessages();
  const notice = useThreadUndoNotice((state) => state.notice);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  // Short enough to fit beside the utility icons; screen readers hear the full summary.
  const summary = notice ? messages(SHORT_SUMMARY[notice.action]({ count: notice.count })) : null;

  // Keeps the last text on screen while it fades out, then unmounts on transitionend.
  const [shownSummary, setShownSummary] = useState(summary);
  if (summary && summary !== shownSummary) setShownSummary(summary);
  const text = summary ?? shownSummary;
  if (!text) return <SidebarMenuItem className="me-auto" aria-hidden inert />;

  return (
    <SidebarMenuItem className="flex min-w-4 flex-1" aria-hidden={!summary} inert={!summary}>
      <div
        onTransitionEnd={({ target, currentTarget, propertyName }) => {
          if (!summary && target === currentTarget && propertyName === "opacity") {
            setShownSummary(null);
          }
        }}
        // Reversed wrap: a summary that does not fit beside the undo button drops to a
        // second line that overflow hides, instead of truncating mid-word. Browse mode
        // reads the button first; the live announcement carries the full sentence.
        className={cn(
          "flex h-6 min-w-0 flex-1 flex-row-reverse flex-wrap gap-x-1 overflow-hidden text-2xs leading-6 whitespace-nowrap text-sidebar-muted-foreground",
          "transition-[opacity,translate] duration-180 ease-drawer starting:opacity-0 motion-safe:starting:translate-y-1",
          !summary && "opacity-0 duration-120 motion-safe:translate-y-1",
        )}
      >
        <InlineButton className="min-w-0 shrink" onClick={undoLatestThreadAction}>
          {/* The icon's negative margin cancels its width, so beside the label it sits in
              clipped space; once the label is too wide it wraps away and the icon shows. */}
          <span className="flex h-6 min-w-0 flex-wrap justify-end overflow-hidden">
            <UndoIcon className="-ml-4 h-6 w-4" />
            <span>{threadUndoLabel(keybindings, messages)}</span>
          </span>
        </InlineButton>
        <span>{text}</span>
      </div>
    </SidebarMenuItem>
  );
}
