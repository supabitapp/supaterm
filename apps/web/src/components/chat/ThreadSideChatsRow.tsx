import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { resolvePendingThreadRequest } from "@supaterm/client-runtime/state/thread-row-status";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { MessagesSquareIcon } from "@supaterm/icons";
import { T, useGT } from "gt-react";

import { cn } from "~/lib/utils";
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { useOpenSideThread } from "../../lib/sideThreadNavigation";
import { useSideChats } from "../../state/entities";
import { textDirection } from "~/textDirection";
import { Button } from "../ui/button";
import { ComposerBanner } from "./ComposerBanner";

export function ThreadSideChatsRow(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const sideChats = useSideChats(props.threadRef);
  const openSideThread = useOpenSideThread();
  const trigger = useSideThreadTrigger();
  const panelAvailable = useOwnerWindow() === window;
  if (sideChats.length === 0) return null;
  return (
    <ComposerBanner.Surface
      placement="floating"
      className="mb-2 flex w-fit max-w-full min-w-0 items-center gap-2 p-0.5 ps-2.5 before:rounded-lg"
    >
      <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground text-xs">
        <MessagesSquareIcon aria-hidden className="size-3.5" />
        <T>Side chats</T>
      </span>
      <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]">
        {sideChats.map((sideChat) => {
          const needs = resolvePendingThreadRequest(sideChat);
          const childRef = scopeThreadRef(props.threadRef.environmentId, sideChat.id);
          return (
            <Button
              key={sideChat.id}
              variant="ghost"
              size="xs"
              className="max-w-56 shrink-0 pointer-coarse:min-w-11"
              aria-label={
                needs === "approval"
                  ? gt`Open side chat ${{ title: sideChat.title }}, needs approval`
                  : needs === "input"
                    ? gt`Open side chat ${{ title: sideChat.title }}, needs input`
                    : gt`Open side chat ${{ title: sideChat.title }}`
              }
              {...trigger(
                (intent) =>
                  openSideThread({
                    threadRef: childRef,
                    intent,
                    pair: { parentRef: props.threadRef, childRef },
                  }),
                { panel: panelAvailable, reference: { ...childRef, title: sideChat.title } },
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
    </ComposerBanner.Surface>
  );
}
