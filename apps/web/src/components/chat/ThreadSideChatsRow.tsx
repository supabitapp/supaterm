import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { ScopedThreadRef } from "@supaterm/contracts";
import { MessagesSquareIcon } from "@supaterm/icons";
import { T, useGT } from "gt-react";

import { cn } from "~/lib/utils";
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useOpenSideThread } from "../../lib/sideThreadNavigation";
import { useSideChats } from "../../state/entities";
import { textDirection } from "~/textDirection";
import { Button } from "../ui/button";

/** The thread's side chats above its composer, for when thread details is closed. */
export function ThreadSideChatsRow(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const sideChats = useSideChats(props.threadRef);
  const openSideThread = useOpenSideThread();
  const trigger = useSideThreadTrigger();
  if (sideChats.length === 0) return null;
  return (
    <div className="mb-2 flex min-w-0 items-center gap-2 px-1">
      <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground text-xs">
        <MessagesSquareIcon aria-hidden className="size-3.5" />
        <T>Side chats</T>
      </span>
      <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]">
        {sideChats.map((sideChat) => {
          const needs =
            sideChat.hasPendingApprovals || sideChat.pendingSubagentRequest === "approval"
              ? "approval"
              : sideChat.hasPendingUserInput || sideChat.pendingSubagentRequest
                ? "input"
                : null;
          const childRef = scopeThreadRef(props.threadRef.environmentId, sideChat.id);
          return (
            <Button
              key={sideChat.id}
              variant="secondary"
              size="xs"
              className="max-w-56 shrink-0"
              aria-label={
                needs === "approval"
                  ? gt`Open side chat ${{ title: sideChat.title }}, needs approval`
                  : needs === "input"
                    ? gt`Open side chat ${{ title: sideChat.title }}, needs input`
                    : gt`Open side chat ${{ title: sideChat.title }}`
              }
              {...trigger((intent) =>
                openSideThread({
                  threadRef: childRef,
                  intent,
                  pair: { parentRef: props.threadRef, childRef },
                }),
              )}
            >
              {needs === null ? null : (
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    needs === "approval" ? "bg-warning" : "bg-info",
                  )}
                />
              )}
              <span className="truncate" dir={textDirection(sideChat.title)}>
                {sideChat.title}
              </span>
            </Button>
          );
        })}
      </div>
    </div>
  );
}
