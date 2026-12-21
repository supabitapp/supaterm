import { sideThreadPairOf } from "@supaterm/client-runtime/side-thread";
import { pendingMergeBackMessage } from "@supaterm/client-runtime/state/thread-workflows";
import type { ScopedThreadRef } from "@supaterm/contracts";
import { MessagesSquareIcon } from "@supaterm/icons";
import { useMessages } from "gt-react";

import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { useOpenSideThread } from "../../lib/sideThreadNavigation";
import { readThreadShell, useQuietThreadShellSelector } from "../../state/entities";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export function ComposerPendingMergeBack({ source }: { readonly source: ScopedThreadRef }) {
  const m = useMessages();
  const title = useQuietThreadShellSelector(source, (shell) => shell?.title ?? null);
  const hint = pendingMergeBackMessage(title, m);
  const open = useOpenSideThread();
  const trigger = useSideThreadTrigger();
  const panel = useOwnerWindow() === window;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextChip
            kind="thread"
            className="me-1"
            aria-label={hint}
            render={
              <button
                type="button"
                disabled={!title}
                {...trigger(
                  (intent) =>
                    open({
                      threadRef: source,
                      intent,
                      pair: sideThreadPairOf(source, readThreadShell(source)),
                    }),
                  { panel },
                )}
              />
            }
          >
            <MessagesSquareIcon aria-hidden />
            <ContextChipLabel className="max-w-[16em]" dir="auto">
              {title || hint}
            </ContextChipLabel>
          </ContextChip>
        }
      />
      <TooltipPopup side="top">{hint}</TooltipPopup>
    </Tooltip>
  );
}
