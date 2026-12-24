import type { UsageProviderKind, UsageSummaryInput } from "@supaterm/contracts";
import { usageLoadingState } from "@supaterm/client-runtime/state/usage-progress";
import type { EnvironmentUsageStatus } from "@supaterm/client-runtime/state/usage-selection";
import { formatPercent } from "@supaterm/shared/usageFormat";
import { usageSourceMessages } from "@supaterm/shared/usageFormatCopy";
import {
  isModelCostUnknown,
  type MergedUsage,
  type UsageAmount,
} from "@supaterm/shared/usageMerge";
import {
  usageAmount,
  usagePreviewCount,
  usageRowsMax,
  usageTimeline,
  type UsageTimeline,
  type UsageTimelineMetric,
} from "@supaterm/shared/usageTimeline";
import {
  usageDisplay,
  usageFigures,
  usagePeriodLabel,
  usageSessionsLabel,
  type UsageClock,
} from "@supaterm/shared/usageTimelineCopy";
import { InfoIcon } from "@supaterm/icons";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { ChatGptUsageButton } from "../settings/ChatGptUsageButton";
import { Button, InlineButton } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Skeleton } from "../ui/skeleton";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  figureClass,
  UsageAverageKey,
  UsageAxis,
  UsageMix,
  UsageRowPlot,
  UsageTotalPlot,
  useUsageProbe,
} from "./UsageTimeline";
import { breakdownHourLabel } from "./usageBreakdown";
import { LANE_GRID } from "./usageLanes";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION } from "./usageProviders";

const MODEL_PREVIEW_ROWS = 10;
const ROW = cn(
  "relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-border/60 py-3 last:border-b-0 @2xl/lanes:py-2",
  LANE_GRID,
);

function usageLoading(
  showingKept: boolean,
  selectedEnvironments: Parameters<typeof usageLoadingState>[0],
  refreshingUsage: boolean,
  hiddenProviders: ReadonlySet<UsageProviderKind>,
) {
  if (showingKept) return { partial: true, providers: new Set(PROVIDER_ORDER) };
  const state = usageLoadingState(selectedEnvironments, refreshingUsage);
  const reading = new Set([...state.providers].filter((p) => !hiddenProviders.has(p)));
  return {
    partial: state.everyProvider || reading.size > 0,
    providers: state.everyProvider ? new Set(PROVIDER_ORDER) : reading,
    reading,
  };
}

function LaneRow({
  provider,
  title,
  detail,
  figures,
  loading,
  plot,
}: {
  readonly provider: UsageProviderKind;
  readonly title: ReactNode;
  readonly detail: string;
  readonly figures: { readonly value: string; readonly other: string | null };
  readonly loading: boolean;
  readonly plot: ReactNode;
}) {
  const presentation = PROVIDER_PRESENTATION[provider];
  return (
    <li className={ROW}>
      <div className="flex min-w-0 items-center gap-2.5">
        <ProviderInstanceIcon
          driverKind={presentation.driverKind}
          displayName={presentation.label}
          className="size-4 shrink-0"
          iconClassName="size-4"
        />
        <div className="min-w-0">
          <div className="text-sm wrap-anywhere">{title}</div>
          <div className={cn("text-xs text-muted-foreground tabular-nums", figureClass(loading))}>
            {detail}
          </div>
        </div>
      </div>
      <div
        className={cn(
          "order-last col-span-full @2xl/lanes:order-none @2xl/lanes:col-span-1",
          figureClass(loading),
        )}
      >
        {plot}
      </div>
      <div
        className={cn(
          "text-end text-xs text-muted-foreground tabular-nums @2xl/lanes:text-start",
          figureClass(loading),
        )}
      >
        <div className="text-sm text-foreground">{figures.value}</div>
        {figures.other}
      </div>
    </li>
  );
}

function LaneHeader({
  title,
  axis,
  aside,
}: {
  readonly title: string;
  readonly axis: ReactNode;
  readonly aside?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 @2xl/lanes:gap-y-2",
        LANE_GRID,
      )}
    >
      <h3 className="text-sm font-medium">{title}</h3>
      <div className="order-last col-span-full @2xl/lanes:order-none @2xl/lanes:col-span-1">
        {axis}
      </div>
      {aside}
    </div>
  );
}

export function UsageSpend({
  merged,
  shownWindow,
  hour12,
  showingKept,
  metric,
  selectedEnvironments,
  hiddenProviders,
  refreshingUsage,
  showChatGptSharing,
  onSelectModel,
}: {
  readonly merged: MergedUsage;
  readonly shownWindow: UsageSummaryInput;
  readonly hour12: boolean;
  readonly showingKept: boolean;
  readonly metric: UsageTimelineMetric;
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly refreshingUsage: boolean;
  readonly showChatGptSharing: boolean;
  readonly onSelectModel: (key: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const clock: UsageClock = { locale: useLocale(), hour12 };
  const { locale } = clock;
  const [breakdown, setBreakdown] = useState<"model" | "time">("model");
  const [showAllModels, setShowAllModels] = useState(false);
  const loading = usageLoading(showingKept, selectedEnvironments, refreshingUsage, hiddenProviders);
  const loadingFigures = figureClass(loading.partial);
  const timeline = usageTimeline(merged, shownWindow, metric);
  const display = usageDisplay(merged, timeline, clock, m);
  const { axisRef, probe, scope } = useUsageProbe(timeline.periods.length);
  const sourceMessages = usageSourceMessages(
    selectedEnvironments.flatMap(
      (environment) =>
        environment.summary?.sources.filter(
          (source) => !hiddenProviders.has(source.fingerprint.provider),
        ) ?? [],
    ),
    m,
  );
  const reported = new Set(timeline.providers.map((row) => row.totals.provider));
  const awaited = [...(loading.reading ?? [])].filter((provider) => !reported.has(provider));
  const figuresFor = (totals: UsageAmount, amounts: readonly UsageAmount[]) =>
    usageFigures(probe === null ? totals : amounts[probe]!, metric, locale, m);
  const share = (row: { readonly costShare: number; readonly tokenShare: number }) =>
    formatPercent(metric === "cost" ? row.costShare : row.tokenShare, undefined, locale);
  const showProviders = timeline.providers.length + awaited.length > 1;
  const providersMax = usageRowsMax(timeline.providers, metric);
  const modelsMax = usageRowsMax(timeline.models, metric);
  const models = timeline.models.slice(
    0,
    showAllModels ? undefined : usagePreviewCount(timeline.models.length, MODEL_PREVIEW_ROWS),
  );
  const empty = timeline.peak === null && awaited.length === 0;
  const highlight =
    probe === null ? display.peak : usageFigures(timeline.amounts[probe]!, metric, locale, m);

  return (
    <div aria-busy={loading.partial} className="@container/lanes flex min-w-0 flex-col gap-8">
      {sourceMessages.map((message) => (
        <p key={message} className="text-sm text-muted-foreground">
          {message}
        </p>
      ))}
      <header className="flex flex-col gap-x-6 gap-y-3 @2xl/lanes:flex-row @2xl/lanes:items-start @2xl/lanes:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className={cn("text-4xl font-semibold tracking-tight", loadingFigures)}>
            {display.headline}
          </h2>
          <p className={cn("text-sm text-pretty", loadingFigures)}>{display.detail}</p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <span className={loadingFigures}>{display.facts}</span>
            {display.unpriced === null ? null : (
              <Popover>
                <PopoverTrigger
                  openOnHover
                  render={<InlineButton tone="muted" />}
                  aria-label={gt`Unpriced usage details`}
                >
                  <InfoIcon className="size-3" aria-hidden />
                </PopoverTrigger>
                <PopoverPopup side="top" tooltipStyle>
                  {display.unpriced}
                </PopoverPopup>
              </Popover>
            )}
          </p>
        </div>
        {showChatGptSharing ? (
          <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground @2xl/lanes:mt-2">
            <T>ChatGPT shared usage</T>
            <ChatGptUsageButton size="xs" />
          </div>
        ) : null}
      </header>

      {empty ? null : (
        <>
          <div className="flex flex-col gap-8" {...scope}>
            <section className="flex flex-col gap-2" aria-label={display.title}>
              <LaneHeader
                title={display.title}
                axis={<UsageAxis ref={axisRef} timeline={timeline} clock={clock} probe={probe} />}
              />
              <div className="border-y border-border/60">
                <div className={cn(ROW, "last:border-b", showProviders || "last:border-b-0")}>
                  <div className="self-start">
                    <div className="text-sm">
                      <T>Total</T>
                    </div>
                    <div
                      className={cn("text-xs text-muted-foreground tabular-nums", loadingFigures)}
                    >
                      {display.average === null ? null : (
                        <UsageAverageKey>{display.average}</UsageAverageKey>
                      )}
                    </div>
                  </div>
                  <div className="order-last col-span-full @2xl/lanes:order-none @2xl/lanes:col-span-1">
                    <UsageTotalPlot
                      timeline={timeline}
                      clock={clock}
                      probe={probe}
                      loadingProviders={loading.providers}
                    />
                  </div>
                  <div
                    className={cn(
                      "self-start text-end text-xs text-muted-foreground tabular-nums @2xl/lanes:text-start",
                      loadingFigures,
                    )}
                  >
                    <div className="text-sm text-foreground">{highlight?.value}</div>
                    {highlight?.other}
                  </div>
                </div>
                {showProviders ? (
                  <ul>
                    {timeline.providers.map(({ totals, amounts }) => (
                      <LaneRow
                        key={totals.provider}
                        provider={totals.provider}
                        title={PROVIDER_PRESENTATION[totals.provider].label}
                        detail={`${share(totals)} · ${usageSessionsLabel(totals.sessions, locale, m)}`}
                        figures={figuresFor(totals, amounts)}
                        loading={loading.providers.has(totals.provider)}
                        plot={
                          <UsageRowPlot
                            timeline={timeline}
                            amounts={amounts}
                            max={providersMax}
                            color={PROVIDER_PRESENTATION[totals.provider].color}
                            probe={probe}
                          />
                        }
                      />
                    ))}
                    {awaited.map((provider) => (
                      <LaneRow
                        key={provider}
                        provider={provider}
                        title={PROVIDER_PRESENTATION[provider].label}
                        detail={gt`Scanning…`}
                        figures={{ value: "-", other: null }}
                        loading
                        plot={null}
                      />
                    ))}
                  </ul>
                ) : null}
              </div>
            </section>

            <section className="flex flex-col gap-2">
              <LaneHeader
                title={
                  breakdown === "model"
                    ? gt({ context: "section heading, AI models" })`Models`
                    : timeline.hourly
                      ? gt({ context: "section heading, usage per hour" })`Hours`
                      : gt({ context: "section heading, usage per day" })`Days`
                }
                axis={
                  breakdown === "model" ? (
                    <UsageAxis timeline={timeline} clock={clock} probe={probe} />
                  ) : null
                }
                aside={
                  <ToggleGroup
                    aria-label={gt`Usage breakdown`}
                    variant="segmented"
                    className="justify-self-end"
                    value={[breakdown]}
                    onValueChange={(next) => {
                      const value = next[0];
                      if (value === "model" || value === "time") setBreakdown(value);
                    }}
                  >
                    <Toggle value="model">{gt`Model`}</Toggle>
                    <Toggle value="time">{timeline.hourly ? gt`Hour` : gt`Day`}</Toggle>
                  </ToggleGroup>
                }
              />
              {breakdown === "model" ? (
                <>
                  <ul className="border-y border-border/60">
                    {models.map(({ totals, amounts }) => {
                      const key = `${totals.provider}:${totals.model}`;
                      const unpriced = isModelCostUnknown(totals);
                      const figures = figuresFor(totals, amounts);
                      return (
                        <LaneRow
                          key={key}
                          provider={totals.provider}
                          title={
                            <button
                              type="button"
                              onClick={() => onSelectModel(key)}
                              className="text-left outline-none after:absolute after:inset-0 after:z-1 hover:after:bg-muted/40 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                            >
                              {totals.model}
                            </button>
                          }
                          detail={unpriced && metric === "cost" ? gt`Unpriced` : share(totals)}
                          figures={
                            !unpriced
                              ? figures
                              : metric === "cost"
                                ? { value: "-", other: figures.other }
                                : { value: figures.value, other: gt`Unpriced` }
                          }
                          loading={loading.providers.has(totals.provider)}
                          plot={
                            <UsageRowPlot
                              timeline={timeline}
                              amounts={amounts}
                              max={modelsMax}
                              color={PROVIDER_PRESENTATION[totals.provider].color}
                              probe={probe}
                            />
                          }
                        />
                      );
                    })}
                  </ul>
                  {timeline.models.length > models.length ? (
                    <Button
                      variant="ghost-muted"
                      size="sm"
                      className="self-start"
                      onClick={() => setShowAllModels(true)}
                    >
                      {gt`Show all ${{ count: timeline.models.length }} models`}
                    </Button>
                  ) : null}
                </>
              ) : (
                <PeriodTable
                  timeline={timeline}
                  clock={clock}
                  loadingProviders={loading.providers}
                />
              )}
            </section>
          </div>

          <UsageMix display={display} className={loadingFigures} />
        </>
      )}
    </div>
  );
}

function PeriodTable({
  timeline,
  clock,
  loadingProviders,
}: {
  readonly timeline: UsageTimeline;
  readonly clock: UsageClock;
  readonly loadingProviders: ReadonlySet<UsageProviderKind>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { hourly, periods, amounts, metric, providers, timeZone } = timeline;
  const { locale, hour12 } = clock;
  const label = (index: number) =>
    hourly
      ? breakdownHourLabel(periods[index]!, periods, timeZone, hour12, locale)
      : usagePeriodLabel(timeline, index, clock, m);
  // Newest first; idle periods add nothing to a table.
  const rows = periods.flatMap((_, index) =>
    usageAmount(amounts[index]!, metric) > 0 ? [index] : [],
  );
  const showProviders = providers.length > 1;
  return (
    <div
      className="overflow-x-auto border-y border-border/60 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      role="region"
      aria-label={gt`Usage breakdown by time`}
      tabIndex={0}
    >
      <table className="w-full text-sm whitespace-nowrap">
        <colgroup>
          <col className="w-2/5" />
        </colgroup>
        <thead>
          <tr className="border-b border-border/60 text-right text-xs text-muted-foreground">
            <th className="py-2 text-left font-normal">{hourly ? gt`Hour` : gt`Day`}</th>
            {showProviders
              ? providers.map(({ totals: { provider } }) => (
                  <th key={provider} className="py-2 pl-4 font-normal">
                    {PROVIDER_PRESENTATION[provider].label}
                  </th>
                ))
              : null}
            <th className="py-2 pl-4 font-normal">
              <T>Total</T>
            </th>
            <th className="py-2 pl-4 font-normal">{metric === "cost" ? gt`Tokens` : gt`Cost`}</th>
          </tr>
        </thead>
        <tbody>
          {rows.toReversed().map((index) => {
            const total = usageFigures(amounts[index]!, metric, locale, m);
            return (
              <tr
                key={periods[index]}
                className="border-b border-border/60 text-right text-muted-foreground tabular-nums last:border-b-0 hover:bg-muted/50"
              >
                <td className="py-2 text-left text-foreground">{label(index)}</td>
                {showProviders
                  ? providers.map(({ totals: { provider }, amounts: split }) => (
                      <td
                        key={provider}
                        className={cn("py-2 pl-4", figureClass(loadingProviders.has(provider)))}
                      >
                        {usageFigures(split[index]!, metric, locale, m).value}
                      </td>
                    ))
                  : null}
                <td className="py-2 pl-4 text-foreground">{total.value}</td>
                <td className="py-2 pl-4">{total.other}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function UsageSkeleton() {
  return (
    <div className="@container/lanes flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-10 w-40" />
        <Skeleton className="h-4 w-80 max-w-full" />
        <Skeleton className="h-3 w-52" />
      </div>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-44" />
      </div>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-24" />
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className={ROW}>
            <Skeleton className="h-8 w-32" />
            <Skeleton className="order-last col-span-full h-9 @2xl/lanes:order-none @2xl/lanes:col-span-1" />
            <Skeleton className="h-8 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}
