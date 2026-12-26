import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { Clock3Icon } from "@supaterm/icons";
import { memo } from "react";

import { cn } from "../lib/utils";
import type { PendingThreadTurn } from "../state/threadOutbox";
import { deliveryNotice } from "@supaterm/client-runtime/thread-outbox";
import { useGT, useMessages } from "gt-react";
import { SidebarRowContent, SidebarRowLine } from "./sidebar/SidebarRowContent";
import { SIDEBAR_RESTING_ROW_CLASS_NAME } from "./sidebar/sidebarRowLayout";

export const SidebarPendingThreadRow = memo(function SidebarPendingThreadRow(props: {
  readonly entry: PendingThreadTurn;
  readonly projectTitle: string | undefined;
  readonly active: boolean;
  readonly detailed: boolean;
  readonly onNavigate: (ref: ScopedThreadRef) => unknown;
}) {
  const gt = useGT();
  const m = useMessages();
  const { entry } = props;
  const creation = entry.payload.input.bootstrap?.createThread;
  if (!creation) return null;
  const failed = entry.status === "failed" && entry.issue !== "unconfirmed";
  const status =
    entry.issue === "unconfirmed"
      ? m(deliveryNotice.unconfirmed.label)
      : failed
        ? gt`Could not start`
        : gt({ context: "a new thread waiting to start" })`Pending`;
  return (
    <li className="list-none">
      <button
        type="button"
        data-testid="sidebar-pending-thread-row"
        aria-label={`${creation.title}, ${status}`}
        aria-current={props.active ? "page" : undefined}
        className={cn(
          "block w-full cursor-pointer rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          props.active
            ? "bg-sidebar-row-active text-sidebar-foreground"
            : SIDEBAR_RESTING_ROW_CLASS_NAME,
        )}
        onClick={() =>
          props.onNavigate(
            scopeThreadRef(entry.payload.environmentId, entry.payload.input.threadId),
          )
        }
      >
        <SidebarRowContent
          icon={<Clock3Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
        >
          <SidebarRowLine title>
            <span
              dir="auto"
              className={cn(
                "min-w-0 flex-1 truncate text-sm",
                failed && "font-medium",
                (failed || props.active) && "text-foreground",
              )}
            >
              {creation.title}
            </span>
            <span className={cn("shrink-0", failed && "text-destructive-foreground")}>
              {status}
            </span>
          </SidebarRowLine>
          {props.detailed && props.projectTitle ? (
            <SidebarRowLine>
              <span dir="auto" className="min-w-0 truncate">
                {props.projectTitle}
              </span>
            </SidebarRowLine>
          ) : null}
        </SidebarRowContent>
      </button>
    </li>
  );
});
