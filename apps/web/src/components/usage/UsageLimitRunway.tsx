import { usageLimitDisplayPercent, type LimitPool } from "@supaterm/shared/usageLimits";
import { limitProviderLabel } from "@supaterm/client-runtime/provider-clients";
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
import { ResetCredits, barColor } from "./UsageLimits";

type RunwayDisplay = ReturnType<typeof runwayDisplay>;
type LaneDisplay = RunwayDisplay["lanes"][number];
type RowDisplay = LaneDisplay["rows"][number];

const LANE_GRID =
  "@2xl/runway:grid @2xl/runway:grid-cols-[13rem_minmax(0,1fr)_12rem] @2xl/runway:gap-x-5";

const TITLE_TONE: Record<RunwayOutlook["kind"], string> = {
  spent: "font-medium text-destructive",
  short: "font-medium text-warning-foreground",
  locked: "text-muted-foreground",
  stale: "text-info-foreground",
  late: "text-muted-foreground",
  unpaced: "text-muted-foreground",
  lasts: "text-muted-foreground",
};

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
  const { paused, outlook } = entry;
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
            outlook.kind === "spent" ? "text-destructive" : "text-warning",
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
  showUsed,
}: {
  readonly row: RowDisplay;
  readonly lane: LaneDisplay;
  readonly now: number;
  readonly ticks: ReturnType<typeof runwayTicks>;
  readonly probe: number | null;
  readonly onProbe: (probe: number | null) => void;
  readonly showMachine: boolean;
  readonly showUsed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { entry, title, name, balance, verdict, speaksForAccount } = row;
  const { account } = entry.row;
  const { outlook } = entry;
  const readings = account.readings;
  const machine = ledgerSourceLabel(
    readings?.[0]?.label ?? account.environments[0]?.label ?? account.sourceLabel ?? "",
  );
  const siblings = entry.pool.accounts;
  const facts = [
    siblings.some((sibling) => sibling.plan !== account.plan) ? account.plan : null,
    readings
      ? `${gt`${{ count: readings.length }} machines`} · ${gt`Latest from ${{ machine }}`}`
      : showMachine || siblings.some((sibling) => sibling.sourceLabel !== account.sourceLabel)
        ? machine
        : null,
    account.limits.zeroSpendCap ? gt`$0 cap` : null,
    entry.row.status === "unknown" || entry.row.status === "partial"
      ? ledgerStatus(entry.row, m)
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const probed = probe === null ? null : runwayLeftAt(entry, now, now + probe * lane.span);
  const track = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onProbe(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)));
  };
  const redeem = account.redeem;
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
          displayName={limitProviderLabel(entry.pool.driver)}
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
            <span dir="auto" className="truncate">
              {name}
            </span>
          </div>
          {speaksForAccount && facts ? (
            <div className="text-xs text-muted-foreground wrap-anywhere">{facts}</div>
          ) : null}
        </div>
      </div>
      <div
        role="img"
        dir="ltr"
        aria-label={[title, name, facts, balance, verdict.title, verdict.detail]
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
                {usageLimitDisplayPercent(probed, showUsed)}%
              </span>
            )}
          </div>
        )}
      </div>
      <div className="text-end text-xs text-muted-foreground tabular-nums @2xl/runway:text-start">
        <div
          className={cn(
            "text-sm",
            outlook.kind === "unpaced" && entry.cell.low
              ? TITLE_TONE.short
              : TITLE_TONE[outlook.kind],
          )}
        >
          {verdict.title}
        </div>
        {verdict.detail}
      </div>
      {speaksForAccount && credits?.availableCount ? (
        <div className="order-last col-span-full justify-self-end text-xs text-muted-foreground @2xl/runway:col-span-1 @2xl/runway:col-start-3 @2xl/runway:justify-self-start">
          {redeem ? (
            <ResetCredits
              key={JSON.stringify(redeem)}
              ledgerLabel={`${name} · ${ledgerSourceLabel(redeem.label)}`}
              environmentId={redeem.environmentId}
              input={redeem.input}
              credits={credits}
              now={now}
            />
          ) : (
            <>
              {gt`Reset credits`} · {credits.availableCount}
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}

function RunwayLaneView({
  lane,
  now,
  hour12,
  showMachine,
  showUsed,
}: {
  readonly lane: LaneDisplay;
  readonly now: number;
  readonly hour12: boolean;
  readonly showMachine: boolean;
  readonly showUsed: boolean;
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
              {runwayClock(now, { hour12 })(now + probe * lane.span)}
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
            showUsed={showUsed}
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
  const { headline, detail, lanes, descriptions } = runwayDisplay(
    pools,
    now,
    {
      reveal: false,
      showUsed,
      times: { clock: true, hour12 },
      providerLabel: limitProviderLabel,
    },
    m,
  );
  return (
    <div className="@container/runway flex min-w-0 flex-col gap-8">
      <header className="flex flex-col gap-x-6 gap-y-3 @2xl/runway:flex-row @2xl/runway:items-start @2xl/runway:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-2xl font-semibold tracking-tight text-balance wrap-anywhere">
            {headline}
          </h2>
          {detail ? <p className="text-sm text-pretty text-muted-foreground">{detail}</p> : null}
        </div>
        <div className="shrink-0 self-end @2xl/runway:mt-2 @2xl/runway:self-start">{aside}</div>
      </header>
      {lanes.map((lane) => (
        <RunwayLaneView
          key={lane.kind}
          lane={lane}
          now={now}
          hour12={hour12}
          showMachine={showMachine}
          showUsed={showUsed}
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
