import { T, useGT, useMessages, plural, part } from "gt-react";
import type { ThreadPinnedMessage } from "@supaterm/contracts/orchestrationV2";
import type { TimestampFormat } from "@supaterm/contracts/settings";
import { PinIcon, PinOffIcon } from "@supaterm/icons";
import { use, useState } from "react";
import { cn } from "~/lib/utils";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { type TimelineRow, TimelineRowCtx } from "./timelineRowContext";

export type PinnableProjectedItem = NonNullable<
  Extract<TimelineRow, { kind: "message" }>["projectedItem"]
>;

export function isPinnableProjectedItem(
  projectedItem: Extract<TimelineRow, { kind: "message" }>["projectedItem"],
): projectedItem is PinnableProjectedItem {
  const type = projectedItem?.item.type;
  return type === "user_message" || type === "assistant_message";
}

export function useMessagePinned(
  projectedItem: Extract<TimelineRow, { kind: "message" }>["projectedItem"],
): boolean {
  const ctx = use(TimelineRowCtx);
  return projectedItem !== undefined && ctx.pinnedItemIds.has(projectedItem.sourceItemId);
}

export function MessagePinButton({
  projectedItem,
  tooltipSide = "top",
}: {
  projectedItem: PinnableProjectedItem;
  tooltipSide?: "top" | "bottom";
}) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const pinned = ctx.pinnedItemIds.has(projectedItem.sourceItemId);
  if (ctx.onTogglePinnedMessage === null) return null;
  const onToggle = ctx.onTogglePinnedMessage;
  const label = pinned ? gt`Unpin message` : gt`Pin message`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            aria-label={label}
            aria-pressed={pinned}
            onClick={() => onToggle(projectedItem, pinned)}
          />
        }
      >
        <PinIcon
          weight={pinned ? "fill" : "regular"}
          className={cn("size-3", pinned && "text-info")}
        />
      </TooltipTrigger>
      <TooltipPopup side={tooltipSide}>{label}</TooltipPopup>
    </Tooltip>
  );
}

export function PinnedMessageSummary({
  pin,
  timestampFormat,
}: {
  pin: ThreadPinnedMessage;
  timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const m = useMessages();
  const sentAt = formatDayAwareTimestamp(pin.sentAt, timestampFormat, undefined, undefined, m);
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span dir="auto" className="line-clamp-2 text-sm wrap-anywhere">
        {pin.preview || gt`Message with attachments`}
      </span>
      <span className="text-muted-foreground text-xs tabular-nums">
        {pin.role === "user" ? gt`You · ${{ time: sentAt }}` : sentAt}
      </span>
    </span>
  );
}

export interface PinNavigation {
  readonly onJump: (pin: ThreadPinnedMessage) => void;
  readonly onUnpin: ((pin: ThreadPinnedMessage) => void) | undefined;
  /** Holds the pin list where the minimap has no room for it. */
  readonly headerSlot: HTMLElement | null;
}

export function PinnedMessagesMenu({
  pins,
  lastJumpId,
  placement,
  timestampFormat,
  onJump,
  onUnpin,
}: {
  pins: ReadonlyArray<ThreadPinnedMessage>;
  lastJumpId: ThreadPinnedMessage["messageId"] | undefined;
  placement: "minimap" | "header";
  timestampFormat: TimestampFormat;
  onJump: (pin: ThreadPinnedMessage) => void;
  onUnpin: ((pin: ThreadPinnedMessage) => void) | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const inMinimap = placement === "minimap";
  const countLabel = gt`${plural({ count: pins.length }, { one: part`${{ count: pins.length }} pinned message`, other: part`${{ count: pins.length }} pinned messages` })}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="ghost-muted"
                  size={inMinimap ? "xs" : "sm"}
                  aria-label={countLabel}
                />
              }
            />
          }
        >
          <PinIcon aria-hidden />
          {/* On a narrow rail the count would cover the messages. */}
          <span
            dir="ltr"
            className={cn(
              "text-xs tabular-nums",
              inMinimap && "hidden @min-[44px]/minimap-footer:inline",
            )}
          >
            {pins.length}
          </span>
        </TooltipTrigger>
        <TooltipPopup side={inMinimap ? "right" : "bottom"}>
          {inMinimap ? countLabel : <T>Pinned messages</T>}
        </TooltipPopup>
      </Tooltip>
      <PopoverPopup align="end" side={inMinimap ? "right" : "bottom"} width="md" padding="compact">
        <ul className="-mx-1 flex flex-col">
          {pins.map((pin) => (
            <li key={pin.itemId} className="group/pin relative">
              <button
                type="button"
                aria-current={pin.messageId === lastJumpId ? "location" : undefined}
                className="flex w-full min-w-0 cursor-pointer gap-2.5 rounded-md py-1.5 ps-2 pe-8 text-start hover:bg-accent focus-visible:bg-accent focus-visible:outline-none active:bg-accent pointer-coarse:pe-12"
                onClick={() => {
                  setOpen(false);
                  onJump(pin);
                }}
              >
                <span
                  aria-hidden
                  className={cn(
                    "w-0.5 shrink-0 rounded-full",
                    pin.messageId === lastJumpId ? "bg-info" : "bg-border",
                  )}
                />
                <PinnedMessageSummary pin={pin} timestampFormat={timestampFormat} />
              </button>
              {onUnpin ? (
                <span className="absolute end-1 top-1 opacity-0 transition-opacity duration-150 motion-reduce:transition-none pointer-coarse:end-2.5 pointer-coarse:top-3 pointer-coarse:opacity-100 group-has-[:focus-visible]/pin:opacity-100 group-hover/pin:opacity-100">
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt`Unpin message`}
                          onClick={() => onUnpin(pin)}
                        />
                      }
                    >
                      <PinOffIcon className="size-3.5" />
                    </TooltipTrigger>
                    <TooltipPopup side="left">
                      <T>Unpin message</T>
                    </TooltipPopup>
                  </Tooltip>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}
