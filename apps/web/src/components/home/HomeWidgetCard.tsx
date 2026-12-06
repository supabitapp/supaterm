import {
  type ComponentProps,
  type ComponentType,
  createContext,
  type ReactNode,
  use,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { observeIntersection } from "../../lib/observeIntersection";
import { cn } from "../../lib/utils";

// A body owns its data, so it also owns the number in its card's heading. The card hands it the
// heading's slot to render that number into.
const CountSlotContext = createContext<{
  readonly slot: HTMLElement | null;
  readonly setSlot: (slot: HTMLElement | null) => void;
}>({ slot: null, setSlot: () => {} });

function Root({ className, children, ...props }: ComponentProps<"section">) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <section
      className={cn(
        "flex size-full min-h-0 flex-col overflow-hidden rounded-xl border border-border/60 bg-card/40 shadow-xs/5 has-[[data-home-widget-body]:focus-visible]:ring-2 has-[[data-home-widget-body]:focus-visible]:ring-ring has-[[data-home-widget-body]:focus-visible]:ring-inset",
        className,
      )}
      {...props}
    >
      <CountSlotContext value={{ slot, setSlot }}>{children}</CountSlotContext>
    </section>
  );
}

function Header({ className, ...props }: ComponentProps<"header">) {
  return (
    <header
      className={cn("flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 px-3", className)}
      {...props}
    />
  );
}

function Title({
  icon: Icon,
  className,
  ...props
}: ComponentProps<"h2"> & { readonly icon: ComponentType<{ className?: string }> }) {
  return (
    <>
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <h2 className={cn("min-w-0 truncate text-sm font-medium", className)} {...props} />
    </>
  );
}

function CountSlot() {
  const { setSlot } = use(CountSlotContext);
  return <span ref={setSlot} className="contents" />;
}

const OVERSCAN_PX = 200;

function isNear(element: Element, scroller: Element | null) {
  const { top, bottom } = scroller?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
  const rect = element.getBoundingClientRect();
  return rect.top < bottom + OVERSCAN_PX && rect.bottom > top - OVERSCAN_PX;
}

/** Mounts its children only while the card is on screen, so a widget out of view reads nothing. */
function Body({ className, children, ...props }: ComponentProps<"div">) {
  const [onScreen, setOnScreen] = useState(false);
  const watch = (element: HTMLDivElement | null) => {
    if (element === null) return undefined;
    // A margin on the viewport is clipped by the page's own scroller, so it is the root.
    const root = element.closest("[data-home-scroller]");
    // The observer's first answer comes a frame late, which would paint every card empty once.
    setOnScreen(isNear(element, root));
    // Leaving would drop the reader's focus and their place in a list they scrolled, so it stays.
    const held = () => element.contains(document.activeElement) || element.scrollTop > 0;
    return observeIntersection(element, (entry) => setOnScreen(entry.isIntersecting || held()), {
      root,
      rootMargin: `${OVERSCAN_PX}px 0px`,
    });
  };
  return (
    // A tab stop, so the keyboard reaches a card whose rows are not mounted yet and can scroll one.
    // The card draws the focus ring, so it follows the card's corners.
    <div
      ref={watch}
      tabIndex={0}
      data-home-widget-body=""
      className={cn(
        "@container/home-widget min-h-0 flex-1 overflow-y-auto px-1 pb-1 outline-none",
        className,
      )}
      {...props}
    >
      {onScreen ? children : null}
    </div>
  );
}

export const HomeWidgetCard = { Root, Header, Title, CountSlot, Body };

export const HOME_WIDGET_ROW_CLASS =
  "flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-sm outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:h-11";

/** A row's second fact, shown once the card is wide enough to keep the first readable. */
export const HOME_WIDGET_ROW_DETAIL_CLASS =
  "hidden max-w-40 shrink truncate text-xs text-muted-foreground @sm/home-widget:inline";

/** The number in the card's heading. Renders nothing where the card shows no count. */
function HomeWidgetCount({
  value,
  tone = "default",
}: {
  readonly value: number;
  readonly tone: "default" | "attention" | undefined;
}) {
  const { slot } = use(CountSlotContext);
  if (slot === null || value === 0) return null;
  return createPortal(
    <span
      className={cn(
        "shrink-0 rounded-sm px-1 text-xs tabular-nums",
        tone === "attention"
          ? "bg-warning/16 font-medium text-warning-foreground"
          : "text-muted-foreground",
      )}
    >
      {value}
    </span>,
    slot,
  );
}

/** A widget's rows and how many there are. `notice` says what the rows leave out. */
export function HomeWidgetList({
  count,
  tone,
  notice,
  children,
}: {
  readonly count: number;
  readonly tone?: "default" | "attention";
  readonly notice?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <>
      <HomeWidgetCount value={count} tone={tone} />
      <ul className="flex flex-col">{children}</ul>
      {notice ? <p className="px-2 py-1 text-xs text-muted-foreground">{notice}</p> : null}
    </>
  );
}

/** `action` is the way out of a body with nothing to list, or one that cannot be read. */
export function HomeWidgetEmpty({
  title,
  hint,
  action,
}: {
  readonly title: ReactNode;
  readonly hint?: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-0.5 px-4 pb-2 text-center">
      <p className="text-sm font-medium">{title}</p>
      {hint ? <p className="text-xs text-balance text-muted-foreground">{hint}</p> : null}
      {action ? <div className="mt-1.5">{action}</div> : null}
    </div>
  );
}
