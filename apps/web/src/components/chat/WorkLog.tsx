import {
  createContext,
  use,
  useId,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { cn } from "../../lib/utils";
import { DisclosureChevron } from "../ui/disclosure-chevron";
import {
  WORK_GROUP_CLOSE_MS,
  WORK_GROUP_OPEN_MS,
  type WorkGroupDisclosure,
} from "./workGroupDisclosure";

const GroupedRows = createContext(false);

/** Groups may span virtualized timeline items. Each part owns its trailing space. */
export function WorkLogBlock({
  trailing,
  continues = false,
  children,
}: {
  continues?: boolean | undefined;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={cn(!continues && "pb-2", trailing && "flex items-start gap-2")}>
      <div className="min-w-0 flex-1">{children}</div>
      {trailing}
    </div>
  );
}

const groupContentRows: Record<WorkGroupDisclosure, string> = {
  opening: "grid-rows-[1fr] starting:grid-rows-[0fr]",
  open: "grid-rows-[1fr]",
  closing: "grid-rows-[0fr]",
};

const groupContentTrailingSpace: Record<WorkGroupDisclosure, string> = {
  opening: "pb-1 starting:pb-2",
  open: "pb-1",
  closing: "pb-2",
};

/**
 * An expanded group's rows, sliding out from under their header. Collapsed, it
 * keeps the trailing space of the header it leaves standing alone, so the rows
 * below hold still when this row joins or leaves the list.
 */
export function WorkLogGroupContent({
  disclosure,
  continues = false,
  children,
}: {
  disclosure: WorkGroupDisclosure;
  continues?: boolean | undefined;
  children: ReactNode;
}) {
  const closing = disclosure === "closing";
  return (
    <div
      inert={closing}
      style={{ transitionDuration: `${closing ? WORK_GROUP_CLOSE_MS : WORK_GROUP_OPEN_MS}ms` }}
      className={cn(
        "grid transition-[grid-template-rows,padding-bottom] ease-drawer motion-reduce:transition-none",
        groupContentRows[disclosure],
        !continues && groupContentTrailingSpace[disclosure],
      )}
    >
      <div className="min-h-0 overflow-clip">{children}</div>
    </div>
  );
}

export function WorkLogList({ children }: { children: ReactNode }) {
  return (
    <GroupedRows value>
      <div className="flex min-w-0 flex-col ps-4">{children}</div>
    </GroupedRows>
  );
}

type RowContent = {
  icon?: ReactNode;
  label: ReactNode;
  /** Links right after the label. They sit outside a toggle, which would hide them from assistive tech. */
  beside?: ReactNode;
  trailing?: ReactNode;
  wrapLabel?: boolean;
};

const focusRingClassName =
  "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";

export const workLogButtonClassName = cn("group/work-action", focusRingClassName);

export const workLogMonoClassName =
  "font-mono text-(length:--font-size-code,var(--text-2xs)) leading-relaxed whitespace-pre-wrap break-words select-text";

type LineProps = Omit<ComponentProps<"div">, "className" | "style" | "children">;

function WorkLogLine({
  icon,
  label,
  beside,
  trailing,
  wrapLabel,
  ...lineProps
}: RowContent & LineProps) {
  const toggle = lineProps.role === "button";
  return (
    <div
      {...(beside ? {} : lineProps)}
      className={cn(
        "flex min-h-6 min-w-0 gap-1.5 text-sm leading-relaxed select-none [&_*]:select-none",
        wrapLabel ? "items-start" : "items-center",
        toggle && "group/work-action",
        toggle && !beside && focusRingClassName,
      )}
    >
      <div
        {...(beside ? lineProps : {})}
        className={cn(
          "flex min-w-0 items-baseline gap-1.5",
          beside ? toggle && focusRingClassName : "flex-1",
        )}
      >
        {icon ? (
          <span className="relative min-w-6 shrink-0 leading-0">
            <span className="inline-block h-6 min-w-6 overflow-hidden align-[calc(0.5cap_-_0.75rem)]">
              <span className="flex size-full items-center justify-center">{icon}</span>
            </span>
          </span>
        ) : null}
        <div
          className={cn(
            "min-w-0 flex-1 text-secondary-label transition-colors group-hover/work-action:text-foreground",
            toggle && "group-has-[a:hover,button:hover]/work-action:text-secondary-label",
            wrapLabel ? "wrap-anywhere" : "truncate [&_*]:whitespace-nowrap",
          )}
        >
          {label}
        </div>
      </div>
      {beside ? (
        <div className="mr-auto flex max-w-1/2 shrink-0 flex-wrap items-baseline gap-x-1.5">
          {beside}
        </div>
      ) : null}
      {trailing}
    </div>
  );
}

function useRowClassName(interactive: boolean, focusable = interactive) {
  const grouped = use(GroupedRows);
  return cn(
    "group/timeline-row relative w-full min-w-0 rounded-md px-0.5 text-left transition-colors",
    grouped ? "py-0" : "py-0.5",
    interactive && "cursor-pointer",
    focusable && workLogButtonClassName,
  );
}

export function WorkLogButton({
  icon,
  label,
  trailing,
  wrapLabel = false,
  ...buttonProps
}: RowContent & Omit<ComponentProps<"button">, "className" | "style" | "children">) {
  const className = useRowClassName(true);
  return (
    <button {...buttonProps} type="button" className={className}>
      <WorkLogLine icon={icon} label={label} trailing={trailing} wrapLabel={wrapLabel} />
    </button>
  );
}

type RowProps = Omit<ComponentProps<"div">, "className" | "style"> & {
  toggle?: LineProps | undefined;
};

/**
 * Div disclosure permits selectable detail and nested actions. `toggle` goes on
 * the header line only: assistive tech hides a button's children.
 */
export function WorkLogRow({
  icon,
  label,
  beside,
  trailing,
  wrapLabel = false,
  toggle,
  children,
  ...rowProps
}: RowContent & RowProps) {
  const className = useRowClassName(rowProps.onClick !== undefined, false);
  const detailsId = useId();
  return (
    <div {...rowProps} className={className}>
      <WorkLogLine
        aria-controls={toggle ? detailsId : undefined}
        {...toggle}
        icon={icon}
        label={label}
        beside={beside}
        trailing={trailing}
        wrapLabel={wrapLabel}
      />
      {toggle ? <div id={detailsId}>{children}</div> : children}
    </div>
  );
}

/** Shows on hover or focus while closed, and always on touch. Null keeps the space without one. */
export function WorkLogDisclosureChevron({
  open,
  wrapLabel = false,
}: {
  open: boolean | null;
  wrapLabel?: boolean;
}) {
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center text-icon-muted opacity-70",
        wrapLabel && "mt-1",
        !open &&
          "opacity-0 transition-opacity group-hover/timeline-row:opacity-70 group-focus-within/timeline-row:opacity-70 pointer-coarse:opacity-70",
      )}
    >
      {open === null ? null : <DisclosureChevron open={open} />}
    </span>
  );
}

const LIVE_EDGE_PX = 4;

export function WorkLogDetails({
  children,
  kind = "text",
  followLive = false,
}: {
  children: ReactNode;
  kind?: "text" | "panel" | "compact-panel" | "media";

  followLive?: boolean;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const atLiveEdgeRef = useRef(true);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- pins the scroller's scrollTop to the bottom after each commit while following live output
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (followLive && atLiveEdgeRef.current && scroller) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  });
  return (
    <div
      ref={scrollerRef}
      aria-keyshortcuts={kind === "text" ? "Space Shift+Space" : undefined}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        atLiveEdgeRef.current = scrollHeight - scrollTop - clientHeight <= LIVE_EDGE_PX;
      }}
      className={cn(
        "cursor-auto",
        kind === "text"
          ? "ms-7 flex max-h-96 flex-col gap-3 overflow-auto px-0.5 py-1 select-text"
          : kind === "panel"
            ? "ms-7.5 mt-0.5 mb-1.5 pb-2"
            : kind === "compact-panel"
              ? "ms-7.5 my-0.5"
              : "ms-7.5 mt-1",
      )}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  );
}
