import { CircleAlertIcon, RefreshCwIcon } from "@supaterm/icons";
import type { ReactElement, ReactNode } from "react";

import { threadSyncLabel } from "../../threadSync";
import type { ThreadSyncPhase } from "@supaterm/client-runtime/state/threads";
import { FADE_IN_ON_MOUNT } from "~/lib/motion";
import { cn } from "~/lib/utils";
import { useMessages } from "gt-react";

/** A line of thread state for the end of the timeline. */
export type ThreadNowItem = {
  readonly id: string;
  readonly actions?: ReactNode;
  readonly popover?: ReactNode;
} & (
  | {
      readonly icon: ReactNode;
      readonly title: ReactNode;
      readonly description?: ReactNode;
      readonly chips?: ReactElement | null;
    }
  | { readonly chips: ReactElement; readonly description?: never }
);

/** Matches ThreadStatusLine, so every line at the end of the timeline reads as one family. */
const lineClassName = cn(
  "mx-auto flex w-full min-w-0 max-w-(--chat-content-max-width) items-center gap-1.5 px-1 pb-2 text-xs text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0",
  // Inline actions keep their text size but get a finger-sized hit area on touch.
  "pointer-coarse:[&_[data-slot=inline-button]]:relative pointer-coarse:[&_[data-slot=inline-button]]:after:absolute pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-x-1.5 pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-y-3.5",
  FADE_IN_ON_MOUNT,
);

/** One line of thread state at the end of the timeline: icon, title, detail, then actions. */
function ThreadNowLine({
  item,
  announce = false,
}: {
  readonly item: ThreadNowItem;
  /** Announces the line when it appears; only for something that needs the user. */
  readonly announce?: boolean;
}) {
  const hasText = "title" in item;
  const actions = item.actions ? (
    <span
      className={cn(
        "ms-1.5 flex shrink-0 gap-2.5 empty:hidden",
        hasText ? "items-baseline" : "h-6 items-center",
      )}
    >
      {item.actions}
    </span>
  ) : null;
  return (
    <>
      {hasText ? (
        <div
          role={announce ? "alert" : undefined}
          className={cn(lineClassName, "items-baseline")}
          data-thread-now-line="true"
        >
          <span
            aria-hidden
            className="flex size-3.5 shrink-0 self-center items-center justify-center"
          >
            {item.icon}
          </span>
          <span className="min-w-0 truncate">
            {item.title}
            {item.description ? (
              <>
                {" "}
                <span className="ms-0.5 text-muted-foreground/60 light:text-muted-foreground/80">
                  {item.description}
                </span>
              </>
            ) : null}
          </span>
          {actions}
        </div>
      ) : null}
      {item.chips ? (
        <div className={cn(lineClassName, "items-start")} data-thread-now-line="true">
          {item.chips}
          {hasText ? null : actions}
        </div>
      ) : null}
    </>
  );
}

export function ThreadSyncStatus({ phase }: { readonly phase: ThreadSyncPhase }) {
  const m = useMessages();
  return (
    <div
      className={cn(lineClassName, "pb-0")}
      role={phase === "failed" ? "alert" : "status"}
      data-composer-sync-status={phase}
    >
      {phase === "failed" ? <CircleAlertIcon aria-hidden /> : <RefreshCwIcon aria-hidden />}
      <span className="truncate">{threadSyncLabel(phase, m)}</span>
    </div>
  );
}

/**
 * What the thread is doing now, at the end of the timeline: what needs you, background work,
 * then the goal.
 */
export function ThreadNow({
  attention,
  work,
  goal,
}: {
  /** Something that needs you elsewhere, such as a subagent's question. */
  readonly attention: ThreadNowItem | null;
  readonly work: ThreadNowItem | null;
  readonly goal: ThreadNowItem | null;
}): ReactNode {
  return (
    <>
      {attention ? <ThreadNowLine item={attention} announce /> : null}
      {work ? <ThreadNowLine item={work} /> : null}
      {goal ? <ThreadNowLine item={goal} /> : null}
      {attention?.popover ?? work?.popover ?? goal?.popover}
    </>
  );
}
