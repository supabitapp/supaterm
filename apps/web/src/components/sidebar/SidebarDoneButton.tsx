import { CheckIcon } from "@supaterm/icons";
import { T, useGT } from "gt-react";
import type { PointerEvent as ReactPointerEvent } from "react";

import { useInlineConfirm } from "~/hooks/useInlineConfirm";
import { cn } from "~/lib/utils";

import { InlineConfirmLabel, InlineConfirmTooltip } from "../InlineConfirm";

export function SidebarDoneButton({
  stopsFirst,
  shortcut,
  onMarkDone,
  onPointerDown,
}: {
  stopsFirst: boolean;
  shortcut: string | null;
  onMarkDone: (stopRunning: boolean) => void;
  onPointerDown: (event: ReactPointerEvent) => void;
}) {
  const gt = useGT();
  const confirm = useInlineConfirm<"stop">();
  const armed = stopsFirst && confirm.armed === "stop";
  const target = stopsFirst
    ? confirm.bind("stop", () => onMarkDone(true))
    : { onClick: () => onMarkDone(false) };
  const label = stopsFirst ? gt`Stop and mark thread as Done` : gt`Mark thread as Done`;
  return (
    <InlineConfirmTooltip
      armed={armed}
      required={stopsFirst}
      side="right"
      tip={label}
      armedTip={gt`Click again to stop the thread and mark it as Done`}
      shortcut={stopsFirst ? null : shortcut}
      render={
        <button
          type="button"
          aria-label={armed ? gt`Confirm stop and mark as Done` : label}
          {...target}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            target.onClick(event);
          }}
          onPointerDown={onPointerDown}
          className={cn(
            "inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-sm text-muted-foreground/65 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            armed && "text-destructive hover:text-destructive",
          )}
        />
      }
    >
      <CheckIcon aria-hidden className="size-3.5" />
      <InlineConfirmLabel
        armed={armed}
        idle={<T context="verb, marks the thread as done">Done</T>}
        confirm={<T context="verb, confirms the armed action">Confirm</T>}
      />
    </InlineConfirmTooltip>
  );
}
