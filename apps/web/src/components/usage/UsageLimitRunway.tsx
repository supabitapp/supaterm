import type { LimitPool } from "@supaterm/shared/usageLimits";
import {
  runwayLeftAt,
  runwayShape,
  type RunwayEntry,
  type RunwayOutlook,
} from "@supaterm/shared/usageLimitRunway";
import { ledgerSourceLabel, ledgerStatus } from "@supaterm/shared/usageLimitsCopy";
import { runwayClock, runwayDisplay, runwayTicks } from "@supaterm/shared/usageLimitRunwayCopy";
import { normalizeProviderAccentColor } from "@supaterm/client-runtime/state/provider-instance-display";
import { useGT, useMessages } from "gt-react";
import { useState, type PointerEvent, type ReactNode } from "react";

import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { resolveHour12 } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ResetCredits, barColor } from "./UsageLimits";

type RunwayDisplay = ReturnType<typeof runwayDisplay>;
type RunwayLane = RunwayDisplay["lanes"][number];
type RunwayRow = RunwayLane["rows"][number];

const LANE_GRID =
  "@2xl/runway:grid @2xl/runway:grid-cols-[12rem_minmax(0,1fr)_13rem] @2xl/runway:gap-x-5";

const TITLE_TONE: Record<RunwayOutlook["kind"], string> = {
  spent: "font-medium text-destructive",
  short: "font-medium text-warning-foreground",
  locked: "text-muted-foreground",
  stale: "text-info-foreground",
  late: "text-muted-foreground",
  lasts: "text-muted-foreground",
};

const providerLabel = (driver: LimitPool["driver"]) =>
  driver === "claudeAgent" ? "Claude Code" : (providerClients.get(driver)?.label ?? String(driver));

function Burndown({
  entry,
  now,
  span,
}: {
  readonly entry: RunwayEntry;
  readonly now: number;
  readonly span: number;
}) {
  const { held, gap, refill, reset } = runwayShape(entry, now, span);
  const { kind } = entry.outlook;
  const paused = kind === "stale" || kind === "locked";
  const color =
    normalizeProviderAccentColor(entry.row.account.accentColor) ?? barColor(entry.pool.driver);
  return (
    <>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full"
        aria-hidden
      >
        {held ? (
          <polygon
            points={held}
            fill={paused ? "var(--muted-foreground)" : color}
            fillOpacity={paused ? 0.25 : 0.85}
          />
        ) : null}
        {refill ? <polygon points={refill} fill={color} fillOpacity={0.16} /> : null}
      </svg>
      {gap ? (
        <div
          aria-hidden
          className={cn(
            "absolute inset-y-0 rounded-sm bg-current/10",
            kind === "spent" ? "text-destructive" : "text-warning",
          )}
          style={{
            left: `${gap.from}%`,
            width: `${gap.to - gap.from}%`,
            backgroundImage:
              "repeating-linear-gradient(135deg, transparent 0 5px, color-mix(in oklab, currentColor 45%, transparent) 5px 6px)",
          }}
        />
      ) : null}
      {reset === null ? null : (
        <div
          aria-hidden
          className="absolute inset-y-0 w-px bg-foreground/60"
          style={{ left: `${reset}%` }}
        />
      )}
    </>
  );
}

function RunwayRowView({
  row,
  lane,
  now,
  ticks,
  probe,
  onProbe,
  showMachine,
  showCredits,
}: {
  readonly row: RunwayRow;
  readonly lane: RunwayLane;
  readonly now: number;
  readonly ticks: ReturnType<typeof runwayTicks>;
  readonly probe: number | null;
  readonly onProbe: (probe: number | null) => void;
  readonly showMachine: boolean;
  readonly showCredits: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { entry, title, name, balance, verdict } = row;
  const { account } = entry.row;
  const { outlook } = entry;
  const readings = account.readings;
  const machine = ledgerSourceLabel(
    readings?.[0]?.label ?? account.environments[0]?.label ?? account.sourceLabel ?? "",
  );
  const facts = [
    account.plan,
    readings
      ? `${gt`${{ count: readings.length }} machines`} · ${gt`Latest from ${{ machine }}`}`
      : account.sourceLabel
        ? ledgerSourceLabel(account.sourceLabel)
        : showMachine
          ? machine
          : null,
    account.limits.zeroSpendCap ? gt`$0 cap` : null,
    entry.row.status === "unknown" || entry.row.status === "partial"
      ? ledgerStatus(entry.row, m)
      : null,
  ].filter(Boolean);
  const about = [name, ...facts].join(" · ");
  const probed = probe === null ? null : runwayLeftAt(entry, now, now + probe * lane.span);
  const track = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onProbe(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)));
  };
  const redeem = showCredits ? account.redeem : null;
  const credits = account.limits.resetCredits;
  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-border/60 py-3 last:border-b-0 @2xl/runway:py-2",
        LANE_GRID,
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <ProviderInstanceIcon
          driverKind={entry.pool.driver}
          displayName={providerLabel(entry.pool.driver)}
          className="size-4 shrink-0"
          iconClassName="size-4"
        />
        <div className="min-w-0">
          <div className="truncate text-sm">{title}</div>
          <div className="flex min-w-0 gap-1 text-xs text-muted-foreground tabular-nums">
            <span
              className={cn(
                "shrink-0 text-foreground",
                entry.cell.low && !entry.cell.stale && "text-warning-foreground",
              )}
            >
              {balance}
            </span>
            <span aria-hidden>·</span>
            <SharedTooltipTrigger render={<span dir="auto" className="truncate" />} label={about}>
              {name}
            </SharedTooltipTrigger>
          </div>
        </div>
      </div>
      <div
        role="img"
        dir="ltr"
        aria-label={[title, about, balance, verdict.title, verdict.detail]
          .filter(Boolean)
          .join(". ")}
        className="relative order-last col-span-full h-9 touch-pan-y @2xl/runway:order-none @2xl/runway:col-span-1"
        onPointerDown={track}
        onPointerMove={track}
        onPointerLeave={() => onProbe(null)}
        onPointerCancel={() => onProbe(null)}
      >
        {ticks.map((tick) => (
          <div
            key={tick.at}
            aria-hidden
            className="absolute -inset-y-2 w-px bg-border/70"
            style={{ left: `${tick.left}%` }}
          />
        ))}
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-px bg-foreground/15" />
        <Burndown entry={entry} now={now} span={lane.span} />
        {probe === null ? null : (
          <div
            aria-hidden
            className="pointer-events-none absolute -inset-y-2 w-px bg-foreground"
            style={{ left: `${probe * 100}%` }}
          >
            {probed === null ? null : (
              <span
                className={cn(
                  "absolute top-1/2 -translate-y-1/2 rounded-sm bg-popover px-1 text-xs font-medium text-popover-foreground tabular-nums ring-1 ring-border",
                  probe > 0.85 ? "right-1.5" : "left-1.5",
                )}
              >
                {probed}%
              </span>
            )}
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col items-end gap-1.5 text-end @2xl/runway:items-start @2xl/runway:text-start">
        <div className="text-xs text-muted-foreground tabular-nums">
          <div className={cn("text-sm", TITLE_TONE[outlook.kind])}>{verdict.title}</div>
          {verdict.detail}
        </div>
        {redeem && credits ? (
          <ResetCredits
            key={JSON.stringify(redeem)}
            ledgerLabel={`${name} · ${ledgerSourceLabel(redeem.label)}`}
            environmentId={redeem.environmentId}
            input={redeem.input}
            credits={credits}
            now={now}
          />
        ) : showCredits && credits?.availableCount ? (
          <span className="text-xs text-muted-foreground">
            {gt`Reset credits`} · {credits.availableCount}
          </span>
        ) : null}
      </div>
    </li>
  );
}

function RunwayLaneView({
  lane,
  now,
  time,
  hour12,
  showMachine,
  creditRows,
}: {
  readonly lane: RunwayLane;
  readonly now: number;
  readonly time: (at: number) => string;
  readonly hour12: boolean;
  readonly showMachine: boolean;
  readonly creditRows: ReadonlySet<string>;
}) {
  const gt = useGT();
  const [probe, setProbe] = useState<number | null>(null);
  const ticks = runwayTicks(lane, now, { hour12 });
  return (
    <section className="flex flex-col gap-2" aria-label={lane.title}>
      <div className={cn("flex flex-col gap-2", LANE_GRID)}>
        <h3 className="text-sm font-medium">{lane.title}</h3>
        <div
          aria-hidden
          dir="ltr"
          className="relative h-4 overflow-hidden text-xs whitespace-nowrap text-muted-foreground tabular-nums"
        >
          {probe === null ? (
            <>
              <span>{gt({ context: "start of a timeline" })`Now`}</span>
              {ticks.map((tick) =>
                tick.left > 12 && tick.left < 95 ? (
                  <span
                    key={tick.at}
                    className="absolute -translate-x-1/2"
                    style={{ left: `${tick.left}%` }}
                  >
                    {tick.label}
                  </span>
                ) : null,
              )}
            </>
          ) : (
            <span
              className="absolute -translate-x-1/2 font-medium text-foreground"
              style={{ left: `clamp(4rem, ${probe * 100}%, calc(100% - 4rem))` }}
            >
              {time(now + probe * lane.span)}
            </span>
          )}
        </div>
      </div>
      <ul className="border-y border-border/60">
        {lane.rows.map((row) => (
          <RunwayRowView
            key={row.entry.key}
            row={row}
            lane={lane}
            now={now}
            ticks={ticks}
            probe={probe}
            onProbe={setProbe}
            showMachine={showMachine}
            showCredits={creditRows.has(row.entry.key)}
          />
        ))}
      </ul>
    </section>
  );
}

export function UsageLimitRunway({
  pools,
  now,
  showMachine,
  aside,
}: {
  readonly pools: readonly LimitPool[];
  readonly now: number;
  readonly showMachine: boolean;
  readonly aside: ReactNode;
}) {
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const hour12 = usePrimarySettings((settings) => resolveHour12(settings.timestampFormat));
  const time = runwayClock(now, { hour12 }, m);
  const { headline, detail, lanes, descriptions } = runwayDisplay(
    pools,
    now,
    { reveal: false, showUsed, time, providerLabel },
    m,
  );
  // An account sits on several lanes, so its credits go on the first, where it runs out soonest.
  const firstRows = new Map<string, string>();
  for (const { entry } of lanes.flatMap((lane) => lane.rows)) {
    const account = entry.row.account.key;
    if (!firstRows.has(account)) firstRows.set(account, entry.key);
  }
  const creditRows = new Set(firstRows.values());
  return (
    <div className="@container/runway flex min-w-0 flex-col gap-8">
      <header className="flex flex-col gap-x-6 gap-y-3 @2xl/runway:flex-row @2xl/runway:items-start @2xl/runway:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-2xl font-semibold tracking-tight text-balance wrap-anywhere">
            {headline}
          </h2>
          {detail ? <p className="text-sm text-pretty text-muted-foreground">{detail}</p> : null}
        </div>
        {aside}
      </header>
      {lanes.map((lane) => (
        <RunwayLaneView
          key={lane.kind}
          lane={lane}
          now={now}
          time={time}
          hour12={hour12}
          showMachine={showMachine}
          creditRows={creditRows}
        />
      ))}
      {descriptions.length > 0 ? (
        <dl className="flex flex-col gap-1 text-xs text-muted-foreground">
          {descriptions.map(({ title, description }) => (
            <div key={title} className="flex flex-wrap gap-x-1.5">
              <dt className="font-medium">{title}</dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
