import type { UsageProviderKind } from "@supaterm/contracts";
import type {
  UsageCalendar,
  UsageCalendarCell,
  UsageCalendarLevel,
} from "@supaterm/shared/usageFormat";
import type { UsageAmount } from "@supaterm/shared/usageMerge";
import {
  usageAmount,
  usageBars,
  usageBarShare,
  USAGE_WEEKDAYS,
  type UsageTimeline,
} from "@supaterm/shared/usageTimeline";
import {
  formatUsageBrief,
  usageFigures,
  formatUsageGridline,
  usagePeriodLabel,
  usageTicks,
  type UsageClock,
  type UsageDisplay,
} from "@supaterm/shared/usageTimelineCopy";
import { useGT, useMessages } from "gt-react";
import { useRef, useState, type PointerEvent, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { PROVIDER_PRESENTATION } from "./usageProviders";

export function figureClass(loading: boolean) {
  return cn("transition-opacity", loading && "opacity-40 delay-150");
}

/** Reads the period under the pointer. Every plot in the scope spans the axis, so one read serves all. */
export function useUsageProbe(count: number) {
  const axisRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState<number | null>(null);
  const track = (event: PointerEvent<HTMLElement>) => {
    const box = axisRef.current?.getBoundingClientRect();
    if (box === undefined || box.width === 0) return;
    const next = Math.floor(((event.clientX - box.left) / box.width) * count);
    setIndex(next >= 0 && next < count ? next : null);
  };
  const clear = () => setIndex(null);
  return {
    axisRef,
    // A shorter range can arrive while the pointer rests on the chart.
    probe: index !== null && index < count ? index : null,
    scope: {
      onPointerDown: track,
      onPointerMove: track,
      onPointerLeave: clear,
      onPointerCancel: clear,
    },
  };
}

export function UsageAxis({
  timeline,
  clock,
  probe,
  ref,
}: {
  readonly timeline: UsageTimeline;
  readonly clock: UsageClock;
  readonly probe: number | null;
  readonly ref?: React.Ref<HTMLDivElement>;
}) {
  const m = useMessages();
  const count = timeline.periods.length;
  return (
    <div
      ref={ref}
      aria-hidden
      dir="ltr"
      className="relative h-4 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
    >
      {probe === null ? (
        usageTicks(timeline, clock).map(({ index, label }) => {
          const left = ((index + 0.5) / count) * 100;
          return left > 3 && left < 97 ? (
            <span key={index} className="absolute -translate-x-1/2" style={{ left: `${left}%` }}>
              {label}
            </span>
          ) : null;
        })
      ) : (
        <span
          className="absolute -translate-x-1/2 font-medium text-foreground"
          style={{ left: `clamp(4rem, ${((probe + 0.5) / count) * 100}%, calc(100% - 4rem))` }}
        >
          {usagePeriodLabel(timeline, probe, clock, m)}
        </span>
      )}
    </div>
  );
}

function PlotFrame({
  count,
  probe,
  className,
  children,
}: {
  readonly count: number;
  readonly probe: number | null;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <div aria-hidden dir="ltr" className={cn("relative touch-pan-y", className)}>
      {probe === null ? null : (
        <div
          className="absolute -inset-y-2 bg-foreground/8"
          style={{ left: `${(probe / count) * 100}%`, width: `${100 / count}%` }}
        />
      )}
      <div className="absolute inset-x-0 bottom-0 h-px bg-foreground/15" />
      {children}
    </div>
  );
}

/** One agent's or model's bars on the shared axis. */
export function UsageRowPlot({
  timeline,
  amounts,
  max,
  color,
  probe,
}: {
  readonly timeline: UsageTimeline;
  readonly amounts: readonly UsageAmount[];
  readonly max: number;
  readonly color: string;
  readonly probe: number | null;
}) {
  const count = amounts.length;
  const bars = usageBars(timeline, amounts, max);
  return (
    <PlotFrame count={count} probe={probe} className="h-9">
      <svg
        viewBox={`0 0 ${count} 100`}
        preserveAspectRatio="none"
        className="absolute inset-0 size-full"
        fill={color}
      >
        <path d={bars.complete} />
        <path d={bars.partial} opacity={0.45} />
      </svg>
    </PlotFrame>
  );
}

/** Everything spent in each period, split by agent. */
export function UsageTotalPlot({
  timeline,
  clock,
  probe,
  peakLabel,
  loadingProviders,
}: {
  readonly timeline: UsageTimeline;
  readonly clock: UsageClock;
  readonly probe: number | null;
  readonly peakLabel: string | null;
  readonly loadingProviders?: ReadonlySet<UsageProviderKind>;
}) {
  const {
    periods,
    amounts,
    metric,
    max,
    peak,
    typical,
    gridlines,
    complete,
    labelsBars,
    providers,
  } = timeline;
  const count = periods.length;
  return (
    <PlotFrame count={count} probe={probe} className="h-44 pt-6">
      <div className="relative flex h-full">
        {gridlines.map((value) => (
          <div
            key={value}
            className="absolute inset-x-0 h-px bg-foreground/10"
            style={{ bottom: `${(value / max) * 100}%` }}
          >
            <span className="absolute end-full -translate-y-1/2 pe-2 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
              {formatUsageGridline(value, metric, clock.locale)}
            </span>
          </div>
        ))}
        {amounts.map((amount, index) => {
          const total = usageAmount(amount, metric);
          if (total <= 0) return <div key={periods[index]} className="flex-1" />;
          return (
            <div
              key={periods[index]}
              className="relative flex min-w-0 flex-1 flex-col items-center justify-end"
            >
              {labelsBars ? (
                <span className="z-1 mb-1 rounded-sm bg-background px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                  {formatUsageBrief(total, metric, clock.locale)}
                </span>
              ) : null}
              <div
                className={cn(
                  "flex min-h-0.5 shrink-0 flex-col-reverse gap-px overflow-hidden rounded-t-xs",
                  complete[index] === true || "opacity-45",
                )}
                style={{
                  height: `${(total / max) * 100}%`,
                  width: `${usageBarShare(count) * 100}%`,
                }}
              >
                {providers.map(({ totals: { provider }, amounts: split }) => {
                  const value = usageAmount(split[index]!, metric);
                  return value > 0 ? (
                    <div
                      key={provider}
                      className={figureClass(loadingProviders?.has(provider) === true)}
                      style={{
                        flex: `${(value / total) * 100} 1 0`,
                        backgroundColor: PROVIDER_PRESENTATION[provider].color,
                      }}
                    />
                  ) : null;
                })}
              </div>
            </div>
          );
        })}
        {typical > 0 && typical <= max ? (
          <div
            className="absolute inset-x-0 border-t border-dashed border-muted-foreground/70"
            style={{ bottom: `${(typical / max) * 100}%` }}
          />
        ) : null}
        {peakLabel === null || peak === null || probe !== null ? null : (
          <span
            className="absolute bottom-full mb-1 -translate-x-1/2 text-xs whitespace-nowrap text-foreground tabular-nums"
            style={{ left: `clamp(4rem, ${((peak + 0.5) / count) * 100}%, calc(100% - 4rem))` }}
          >
            {peakLabel}
          </span>
        )}
      </div>
    </PlotFrame>
  );
}

const LEVEL_CLASS: Record<UsageCalendarLevel, string> = {
  0: "bg-muted",
  1: "bg-foreground/20",
  2: "bg-foreground/40",
  3: "bg-foreground/65",
  4: "bg-foreground/90",
};

/** Each day under its week's bar, so weekday habits and odd days stay visible. */
export function UsageDayGrid({
  calendar,
  onHoverDay,
}: {
  readonly calendar: UsageCalendar;
  readonly onHoverDay: (day: UsageCalendarCell | null) => void;
}) {
  return (
    <div aria-hidden dir="ltr" className="flex" onPointerLeave={() => onHoverDay(null)}>
      {calendar.weeks.map((week) => (
        <div key={week.find((cell) => cell !== null)?.day} className="flex min-w-0 flex-1 flex-col">
          {USAGE_WEEKDAYS.map((weekday, slot) => {
            const cell = week[slot] ?? null;
            return (
              <div
                key={weekday}
                className="h-3 p-px"
                onPointerEnter={() => onHoverDay(cell)}
                onPointerDown={() => onHoverDay(cell)}
              >
                {cell === null ? null : (
                  <div className={cn("h-full rounded-xs", LEVEL_CLASS[cell.level])} />
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** The plots are drawings; this carries their totals to screen readers. */
export function UsagePeriodsForReaders({
  timeline,
  clock,
  caption,
}: {
  readonly timeline: UsageTimeline;
  readonly clock: UsageClock;
  readonly caption: string;
}) {
  const m = useMessages();
  const { periods, amounts, metric } = timeline;
  return (
    // The wrapper hides it: Firefox does not clip a table's caption by the table's own box.
    <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <tbody>
          {periods.map((period, index) => (
            <tr key={period}>
              <th scope="row">{usagePeriodLabel(timeline, index, clock, m)}</th>
              <td>{usageFigures(amounts[index]!, metric, clock.locale, m).value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function UsageTypicalKey({ children }: { readonly children: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span aria-hidden className="w-3 border-t border-dashed border-muted-foreground" />
      {children}
    </span>
  );
}

function ShareRow({
  label,
  detail,
  share,
  value,
  other,
}: {
  readonly label: string;
  readonly detail: string;
  readonly share: number;
  readonly value: string;
  readonly other: string | null;
}) {
  return (
    <li className="grid grid-cols-[10rem_minmax(0,1fr)_auto] items-center gap-x-4 border-b border-border/60 py-2 last:border-b-0">
      <div className="min-w-0">
        <div className="truncate text-sm">{label}</div>
        <div className="text-xs text-muted-foreground tabular-nums">{detail}</div>
      </div>
      <div aria-hidden className="h-2 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-foreground/70"
          style={{ width: `max(0.25rem, ${share * 100}%)` }}
        />
      </div>
      <div className="min-w-20 text-end text-xs text-muted-foreground tabular-nums">
        <div className="text-sm text-foreground">{value}</div>
        {other}
      </div>
    </li>
  );
}

function ShareList({
  title,
  aside,
  children,
}: {
  readonly title: string;
  readonly aside: string | null;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-sm font-medium">{title}</h3>
        {aside === null ? null : (
          <span className="text-xs text-muted-foreground tabular-nums">{aside}</span>
        )}
      </div>
      <ul className="border-y border-border/60">{children}</ul>
    </section>
  );
}

/** What kinds of tokens, and at what speed, the usage went to. */
export function UsageMix({
  display: { mix, speeds, cacheSavings, premium },
  showSpeeds,
  className,
}: {
  readonly display: UsageDisplay;
  readonly showSpeeds: boolean;
  readonly className?: string;
}) {
  const gt = useGT();
  const speedRows = showSpeeds ? speeds : [];
  if (mix.length === 0) return null;
  return (
    <div
      className={cn(
        "grid gap-x-12 gap-y-8",
        speedRows.length > 0 && "@3xl/lanes:grid-cols-2",
        className,
      )}
    >
      <ShareList title={gt`By type`} aside={cacheSavings}>
        {mix.map((row) => (
          <ShareRow key={row.kind} {...row} />
        ))}
      </ShareList>
      {speedRows.length > 0 ? (
        <ShareList title={gt`By speed`} aside={premium}>
          {speedRows.map((row) => (
            <ShareRow key={row.kind} {...row} />
          ))}
        </ShareList>
      ) : null}
    </div>
  );
}
