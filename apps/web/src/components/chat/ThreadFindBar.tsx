import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "@supaterm/icons";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { findBarStepFromKey } from "~/keybindings";
import { cn } from "~/lib/utils";
import {
  formatThreadFindCount,
  nextThreadFindAnnouncement,
  type ThreadFindAnnouncement,
} from "./threadFind";
import { useGT, T } from "gt-react";

interface ThreadFindBarProps {
  readonly open: boolean;
  readonly query: string;
  readonly matchCount: number;
  readonly counting?: boolean;
  readonly status: "loading" | "error" | null;
  readonly onRetry: () => void;
  readonly activeIndex: number;
  /** Bumped by each user search or step; background refreshes keep it. */
  readonly navigationId: number;
  /** Whether the label shows the outcome of `navigationId`: a count or a failure. */
  readonly settled: boolean;
  readonly focusRequestId: number;
  readonly onQueryChange: (query: string) => void;
  readonly stepRef: Ref<(delta: 1 | -1) => void>;
  readonly onStep: (delta: 1 | -1) => void;
  readonly onClose: () => void;
}

export function ThreadFindBar(props: ThreadFindBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const gt = useGT();
  useImperativeHandle(props.open ? props.stepRef : null, () => props.onStep, [props.onStep]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- focuses and selects the input DOM node when the bar opens or a find shortcut fires
  useEffect(() => {
    if (!props.open || props.focusRequestId === 0) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [props.focusRequestId, props.open]);

  const hasQuery = props.query.trim().length > 0;
  const noResults = hasQuery && !props.status && props.matchCount === 0;
  let label = "";
  if (hasQuery) {
    label = props.counting ? "1/…" : formatThreadFindCount(props.activeIndex, props.matchCount);
  }
  if (props.status === "loading") label = gt`Searching…`;
  if (props.status === "error") label = gt`Search failed`;
  const [storedAnnouncement, setAnnouncement] = useState<ThreadFindAnnouncement | null>(null);
  const announcement = nextThreadFindAnnouncement(storedAnnouncement, {
    navigationId: props.navigationId,
    text: label,
    settled: props.settled || props.status === "loading",
    provisional: props.status !== null,
  });
  if (announcement !== storedAnnouncement) setAnnouncement(announcement);

  if (!props.open) return null;

  const navigationDisabled =
    props.matchCount === 0 || props.status === "loading" || props.counting === true;
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // useChatShortcuts handles Mod+G for the whole chat.
    if (event.key !== "Enter") return;
    const step = findBarStepFromKey(event.nativeEvent, inputRef.current);
    if (step === null) return;
    event.preventDefault();
    event.stopPropagation();
    props.onStep(step);
  };

  return (
    <div className="px-3 pt-3 sm:px-12">
      <div className="chat-content-lane flex justify-end">
        <div
          data-thread-find-bar
          className="pointer-events-auto w-[min(var(--thread-details-panel-width),100%)]"
        >
          <InputGroup
            variant="popover"
            size="lg"
            onContextMenu={(event) => event.stopPropagation()}
            role="search"
            aria-label={gt`Find in thread`}
            aria-busy={props.status === "loading" || props.counting === true}
            className="w-full"
          >
            <InputGroupInput
              ref={inputRef}
              type="search"
              size="sm"
              value={props.query}
              aria-label={gt`Find in thread`}
              placeholder={gt`Find in thread`}
              maxLength={200}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => props.onQueryChange(event.target.value)}
              onKeyDown={handleKeyDown}
            />
            <InputGroupAddon align="inline-end" inset="pill">
              <span aria-live="polite" className="sr-only">
                {announcement.text}
              </span>
              <span
                aria-hidden
                className={cn(
                  "min-w-10 text-center text-xs tabular-nums",
                  noResults ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {label}
              </span>
              {props.status === "error" ? (
                <Button size="xs" variant="ghost" onClick={props.onRetry}>
                  <T>Retry</T>
                </Button>
              ) : null}
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Previous match`}
                disabled={navigationDisabled}
                onClick={() => props.onStep(-1)}
              >
                <ChevronUpIcon />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Next match`}
                disabled={navigationDisabled}
                onClick={() => props.onStep(1)}
              >
                <ChevronDownIcon />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Close find`}
                onClick={props.onClose}
              >
                <XIcon />
              </Button>
            </InputGroupAddon>
          </InputGroup>
        </div>
      </div>
    </div>
  );
}
