import { T, useGT, useMessages, plural, part } from "gt-react";
import type { ThreadPinnedMessage } from "@supaterm/contracts/orchestrationV2";
import type { TimestampFormat } from "@supaterm/contracts/settings";
import { ChevronDownIcon, PinIcon, PinOffIcon, PinFilledIcon } from "@supaterm/icons";
import { use, useState } from "react";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ChatCanvasTimelineContext } from "./ChatCanvasContext";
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
        {pinned ? <PinFilledIcon className="size-3 text-info" /> : <PinIcon className="size-3" />}
      </TooltipTrigger>
      <TooltipPopup side={tooltipSide}>{label}</TooltipPopup>
    </Tooltip>
  );
}

export function PinnedMessagesBar({
  pins,
  lastJumpId,
  timestampFormat,
  onJump,
  onUnpin,
}: {
  pins: ReadonlyArray<ThreadPinnedMessage>;
  lastJumpId: ThreadPinnedMessage["messageId"] | undefined;
  timestampFormat: TimestampFormat;
  onJump: (pin: ThreadPinnedMessage) => void;
  onUnpin: ((pin: ThreadPinnedMessage) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const canvas = use(ChatCanvasTimelineContext);
  const newestFirst = pins.toReversed();
  const lastIndex = newestFirst.findIndex((pin) => pin.messageId === lastJumpId);
  const index = lastIndex + 1 < pins.length ? lastIndex + 1 : 0;
  const current = newestFirst[index];
  if (!current) return null;
  const attachmentLabel = gt`Message with attachments`;
  const preview = current.preview || attachmentLabel;
  return (
    <div className="chat-composer-lane shrink-0 pt-1.5">
      <div
        ref={canvas?.registerPinnedBar}
        className="chat-content-lane flex items-center rounded-xl bg-muted/60 p-1"
      >
        <button
          type="button"
          className="flex min-h-8 min-w-0 flex-1 cursor-pointer touch-manipulation items-center gap-2 rounded-lg px-2 text-start text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring active:bg-accent pointer-coarse:min-h-11"
          aria-label={gt`Jump to pinned message: ${{ preview }}`}
          onClick={() => onJump(current)}
        >
          <PinFilledIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span dir="auto" className="truncate">
            {preview}
          </span>
        </button>
        <Popover open={open} onOpenChange={setOpen}>
          <Tooltip>
            <TooltipTrigger
              render={
                <PopoverTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost-muted"
                      size="sm"
                      className="pointer-coarse:min-w-11"
                      aria-label={gt`${plural({ count: pins.length }, { one: part`${{ count: pins.length }} pinned message`, other: part`${{ count: pins.length }} pinned messages` })}`}
                    />
                  }
                />
              }
            >
              {pins.length > 1 ? (
                <span dir="ltr" className="text-xs tabular-nums">
                  {index + 1}/{pins.length}
                </span>
              ) : null}
              <ChevronDownIcon aria-hidden className="size-3.5" />
            </TooltipTrigger>
            <TooltipPopup side="bottom">
              <T>Pinned messages</T>
            </TooltipPopup>
          </Tooltip>
          <PopoverPopup align="end" side="bottom" width="md" padding="compact">
            <ul className="-mx-1 flex flex-col">
              {newestFirst.map((pin) => {
                const sentAt = formatDayAwareTimestamp(
                  pin.sentAt,
                  timestampFormat,
                  undefined,
                  undefined,
                  m,
                );
                return (
                  <li key={pin.itemId} className="group/pin relative">
                    <button
                      type="button"
                      className="flex w-full min-w-0 cursor-pointer items-start gap-2.5 rounded-md py-1.5 ps-2 pe-8 text-start hover:bg-accent focus-visible:bg-accent focus-visible:outline-none active:bg-accent pointer-coarse:pe-12"
                      onClick={() => {
                        setOpen(false);
                        onJump(pin);
                      }}
                    >
                      {pin.messageId === lastJumpId ? (
                        <PinFilledIcon
                          aria-hidden
                          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                        />
                      ) : (
                        <PinIcon
                          aria-hidden
                          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                        />
                      )}
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span dir="auto" className="line-clamp-2 text-sm wrap-anywhere">
                          {pin.preview || attachmentLabel}
                        </span>
                        <span className="text-muted-foreground text-xs tabular-nums">
                          {pin.role === "user" ? gt`You · ${{ time: sentAt }}` : sentAt}
                        </span>
                      </span>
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
                );
              })}
            </ul>
          </PopoverPopup>
        </Popover>
      </div>
    </div>
  );
}
