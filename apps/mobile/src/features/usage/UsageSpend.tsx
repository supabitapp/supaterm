import type { UsageSummaryInput } from "@supaterm/contracts";
import { formatPercent } from "@supaterm/shared/usageFormat";
import {
  isModelCostUnknown,
  type MergedUsage,
  type UsageAmount,
} from "@supaterm/shared/usageMerge";
import {
  usageAmount,
  usageBars,
  usageBarShare,
  usagePreviewCount,
  usageRowsMax,
  usageTimeline,
  type UsageTimeline,
  type UsageTimelineMetric,
} from "@supaterm/shared/usageTimeline";
import {
  formatUsageBrief,
  usageDisplay,
  usageFigures,
  usagePeriodLabel,
  usageSessionsLabel,
  usageTicks,
  type UsageClock,
} from "@supaterm/shared/usageTimelineCopy";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { runOnJS, useSharedValue } from "react-native-reanimated";
import Svg, { Line, Path } from "react-native-svg";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { PROVIDER_LABEL } from "./providerColors";
import { useProviderColors } from "./usageProviders";

const HOLD_DELAY_MS = 300;
const ADJUST_ACTIONS = [{ name: "increment" }, { name: "decrement" }];
const LABELED_BARS = 7;
const PREVIEW_ROWS = { phone: 6, wide: 10 };
const AVERAGE_LINE_COLOR = "rgba(142, 142, 147, 0.9)";
const CARD = "rounded-[24px] border-continuous bg-grouped-card px-4";
// A row's label and outcome columns, plus the gaps between them, on a wide pane.
const WIDE_INSET = "mx-[228px]";

const deviceHour12 = () =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 !== false;

/** Holding a card reads one period across every row; a quick swipe still scrolls the page. */
function HoldToRead({
  count,
  inset,
  onSelect,
  children,
}: {
  readonly count: number;
  readonly inset: number;
  readonly onSelect: (index: number | null) => void;
  readonly children: ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const active = useSharedValue(-1);
  const select = (index: number) => onSelect(index < 0 ? null : index);
  const track = (x: number) => {
    "worklet";
    const plot = width - 2 * inset;
    if (plot <= 0 || count === 0) return;
    const index = Math.min(count - 1, Math.max(0, Math.floor(((x - inset) / plot) * count)));
    if (index === active.get()) return;
    active.set(index);
    runOnJS(select)(index);
  };
  const gesture = usePanGesture({
    activateAfterLongPress: HOLD_DELAY_MS,
    onActivate: (event) => track(event.x),
    onUpdate: (event) => track(event.x),
    onFinalize: () => {
      if (active.get() === -1) return;
      active.set(-1);
      runOnJS(select)(-1);
    },
  });
  return (
    <GestureDetector gesture={gesture}>
      <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>{children}</View>
    </GestureDetector>
  );
}

function Axis({
  timeline,
  clock,
  selected,
  wide,
}: {
  readonly timeline: UsageTimeline;
  readonly clock: UsageClock;
  readonly selected: number | null;
  readonly wide: boolean;
}) {
  const m = useMessages();
  const count = timeline.periods.length;
  const at = (index: number) => ((index + 0.5) / count) * 100;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={cn("h-4", wide && WIDE_INSET)}
    >
      {selected === null ? (
        usageTicks(timeline, clock).map(({ index, label }) =>
          at(index) > 4 && at(index) < 96 ? (
            <View
              key={index}
              className="absolute top-0 w-16 items-center"
              style={{ left: `${at(index)}%`, marginLeft: -32 }}
            >
              <Text numberOfLines={1} className="text-xs tabular-nums text-foreground-muted">
                {label}
              </Text>
            </View>
          ) : null,
        )
      ) : (
        <View
          className="absolute top-0 w-40 items-center"
          style={{ left: `${Math.min(78, Math.max(22, at(selected)))}%`, marginLeft: -80 }}
        >
          <Text
            numberOfLines={1}
            className="text-xs font-supaterm-medium tabular-nums text-foreground"
          >
            {usagePeriodLabel(timeline, selected, clock, m)}
          </Text>
        </View>
      )}
    </View>
  );
}

function PlotFrame({
  count,
  selected,
  className,
  children,
}: {
  readonly count: number;
  readonly selected: number | null;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <View className={className}>
      {selected === null ? null : (
        <View
          className="absolute -inset-y-1.5 bg-foreground/10"
          style={{ left: `${(selected / count) * 100}%`, width: `${100 / count}%` }}
        />
      )}
      <View className="absolute inset-x-0 bottom-0 h-px bg-foreground/15" />
      {children}
    </View>
  );
}

function RowPlot({
  timeline,
  amounts,
  max,
  color,
  selected,
}: {
  readonly timeline: UsageTimeline;
  readonly amounts: readonly UsageAmount[];
  readonly max: number;
  readonly color: string;
  readonly selected: number | null;
}) {
  const { settled, filling } = usageBars(timeline, amounts, max);
  return (
    <PlotFrame count={amounts.length} selected={selected} className="h-6">
      <Svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${amounts.length} 100`}
        preserveAspectRatio="none"
        style={{ position: "absolute" }}
      >
        {settled ? <Path d={settled} fill={color} /> : null}
        {filling ? <Path d={filling} fill={color} fillOpacity={0.45} /> : null}
      </Svg>
    </PlotFrame>
  );
}

function TotalPlot({
  timeline,
  clock,
  selected,
}: {
  readonly timeline: UsageTimeline;
  readonly clock: UsageClock;
  readonly selected: number | null;
}) {
  const colors = useProviderColors();
  const { periods, amounts, metric, max, average, hourly, providers } = timeline;
  const count = periods.length;
  const labeled = count <= LABELED_BARS;
  return (
    <PlotFrame count={count} selected={selected} className={cn("h-36", labeled && "pt-5")}>
      <View className="flex-1 flex-row">
        {average > 0 && average <= max ? (
          <Svg
            pointerEvents="none"
            width="100%"
            height={1}
            style={{ position: "absolute", bottom: `${(average / max) * 100}%` }}
          >
            <Line
              x1="0"
              y1="0.5"
              x2="100%"
              y2="0.5"
              stroke={AVERAGE_LINE_COLOR}
              strokeWidth={1}
              strokeDasharray="4 4"
            />
          </Svg>
        ) : null}
        {amounts.map((amount, index) => {
          const total = usageAmount(amount, metric);
          if (total <= 0) return <View key={periods[index]} className="flex-1" />;
          return (
            <View key={periods[index]} className="h-full flex-1 items-center justify-end">
              <View
                className="items-center"
                style={{
                  height: `${(total / max) * 100}%`,
                  minHeight: 2,
                  width: `${usageBarShare(count) * 100}%`,
                }}
              >
                {labeled ? (
                  <View className="absolute bottom-full mb-0.5 w-14 items-center">
                    <Text
                      numberOfLines={1}
                      className="bg-grouped-card px-0.5 text-xs tabular-nums text-foreground-muted"
                    >
                      {formatUsageBrief(total, metric, clock.locale)}
                    </Text>
                  </View>
                ) : null}
                <View
                  className="w-full flex-1 flex-col-reverse gap-px overflow-hidden rounded-t-xs"
                  style={{ opacity: !hourly && index === count - 1 ? 0.45 : 1 }}
                >
                  {providers.map(({ totals: { provider }, amounts: split }) => {
                    const value = usageAmount(split[index]!, metric);
                    return value > 0 ? (
                      <View
                        key={provider}
                        style={{ flex: (value / total) * 100, backgroundColor: colors[provider] }}
                      />
                    ) : null;
                  })}
                </View>
              </View>
            </View>
          );
        })}
      </View>
    </PlotFrame>
  );
}

function Figures({
  value,
  other,
  wide,
}: {
  readonly value: string;
  readonly other: string | null;
  readonly wide: boolean;
}) {
  return (
    <View className={wide ? "w-52" : "shrink-0 items-end"}>
      <Text className="text-base tabular-nums text-foreground">{value}</Text>
      {other === null ? null : (
        <Text className="text-xs tabular-nums text-foreground-muted">{other}</Text>
      )}
    </View>
  );
}

function LaneRow({
  label,
  figures,
  plot,
  wide,
  first = false,
  spoken,
}: {
  readonly label: ReactNode;
  readonly figures: ReactNode;
  readonly plot: ReactNode;
  readonly wide: boolean;
  readonly first?: boolean;
  readonly spoken?: string;
}) {
  return (
    <View
      accessible={spoken !== undefined}
      accessibilityLabel={spoken}
      className={cn(
        "py-3",
        wide ? "flex-row items-center gap-5" : "gap-2.5",
        !first && "border-t border-border-subtle",
      )}
    >
      {wide ? (
        <>
          <View className="w-52">{label}</View>
          <View className="min-w-0 flex-1">{plot}</View>
          {figures}
        </>
      ) : (
        <>
          <View className="flex-row items-start justify-between gap-3">
            <View className="min-w-0 flex-1">{label}</View>
            {figures}
          </View>
          {plot}
        </>
      )}
    </View>
  );
}

function CardTitle({ title, aside }: { readonly title: string; readonly aside?: string | null }) {
  return (
    <View className="flex-row flex-wrap items-baseline justify-between gap-x-3 px-4">
      <Text accessibilityRole="header" className="text-sm text-foreground-muted">
        {title}
      </Text>
      {aside ? <Text className="text-xs tabular-nums text-foreground-muted">{aside}</Text> : null}
    </View>
  );
}

function ShareCard({
  title,
  aside,
  rows,
}: {
  readonly title: string;
  readonly aside: string | null;
  readonly rows: readonly {
    readonly kind: string;
    readonly label: string;
    readonly detail: string;
    readonly share: number;
    readonly value: string;
    readonly other: string | null;
  }[];
}) {
  return (
    <View className="min-w-0 flex-1 gap-2">
      <CardTitle title={title} aside={aside} />
      <View className={cn(CARD, "py-1")}>
        {rows.map((row, index) => (
          <LaneRow
            key={row.kind}
            first={index === 0}
            wide={false}
            spoken={[row.label, row.value, row.detail, row.other].filter(Boolean).join(", ")}
            label={
              <>
                <Text className="text-base text-foreground">{row.label}</Text>
                <Text className="text-xs tabular-nums text-foreground-muted">{row.detail}</Text>
              </>
            }
            figures={<Figures value={row.value} other={row.other} wide={false} />}
            plot={
              <View className="h-1.5 overflow-hidden rounded-full bg-foreground/10">
                <View
                  className="h-full rounded-full bg-foreground/70"
                  style={{ width: `${row.share * 100}%`, minWidth: 4 }}
                />
              </View>
            }
          />
        ))}
      </View>
    </View>
  );
}

export function UsageSpend({
  merged,
  window,
  metric,
  wide,
}: {
  readonly merged: MergedUsage;
  readonly window: UsageSummaryInput;
  readonly metric: UsageTimelineMetric;
  readonly wide: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const colors = useProviderColors();
  const clock: UsageClock = { locale, hour12: deviceHour12() };
  const timeline = usageTimeline(merged, window, metric);
  const display = usageDisplay(merged, timeline, clock, m);
  const { periods, amounts, providers, models } = timeline;
  const count = periods.length;
  const range = `${periods[0]}/${periods[count - 1]}`;
  const [picked, setPicked] = useState<{ readonly index: number; readonly range: string } | null>(
    null,
  );
  const selected = picked?.range === range ? picked.index : null;
  const select = (index: number | null) => {
    setPicked(index === null ? null : { index, range });
    if (index !== null) void Haptics.selectionAsync();
  };
  const [all, setAll] = useState(false);

  const summary = (
    <View accessible className="gap-1 px-1 pt-1">
      <Text
        className="text-4xl font-supaterm-bold tabular-nums text-foreground"
        adjustsFontSizeToFit
        numberOfLines={1}
      >
        {display.headline}
      </Text>
      <Text className="text-base text-foreground">{display.detail}</Text>
      <Text className="text-sm tabular-nums text-foreground-muted">
        {[display.facts, display.unpriced].filter(Boolean).join(" · ")}
      </Text>
    </View>
  );
  if (timeline.peak === null) return summary;

  const highlight =
    selected === null ? display.peak : usageFigures(amounts[selected]!, metric, locale, m);
  const share = (totals: { readonly costShare: number; readonly tokenShare: number }) =>
    formatPercent(metric === "cost" ? totals.costShare : totals.tokenShare, undefined, locale);
  const figuresFor = (totals: UsageAmount, split: readonly UsageAmount[]) =>
    usageFigures(selected === null ? totals : split[selected]!, metric, locale, m);
  const providersMax = usageRowsMax(providers, metric);
  const modelsMax = usageRowsMax(models, metric);
  const preview = usagePreviewCount(models.length, wide ? PREVIEW_ROWS.wide : PREVIEW_ROWS.phone);
  const shownModels = all ? models : models.slice(0, preview);
  const inset = wide ? 16 + 228 : 16;
  const adjust = (actionName: string) => {
    const step = actionName === "increment" ? 1 : -1;
    select(selected === null ? count - 1 : Math.min(count - 1, Math.max(0, selected + step)));
  };
  const rowLabel = (provider: keyof typeof PROVIDER_LABEL, title: string, detail: string) => (
    <View className="flex-row items-center gap-2.5">
      <ProviderIcon provider={provider === "claude" ? "claudeAgent" : provider} size={18} />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={2} className="text-base text-foreground">
          {title}
        </Text>
        <Text className="text-xs tabular-nums text-foreground-muted">{detail}</Text>
      </View>
    </View>
  );

  return (
    <View className="gap-6">
      {summary}
      <View className="gap-2">
        <CardTitle title={display.title} />
        <HoldToRead count={count} inset={inset} onSelect={select}>
          <View className={cn(CARD, "pt-3 pb-1")}>
            <Axis timeline={timeline} clock={clock} selected={selected} wide={wide} />
            <LaneRow
              first
              wide={wide}
              label={
                <>
                  <Text className="text-base text-foreground">{gt`Total`}</Text>
                  {display.average === null ? null : (
                    <View className="flex-row items-center gap-1.5">
                      <Svg width={12} height={2}>
                        <Line
                          x1={0}
                          y1={1}
                          x2={12}
                          y2={1}
                          stroke={AVERAGE_LINE_COLOR}
                          strokeWidth={1}
                          strokeDasharray="3 2"
                        />
                      </Svg>
                      <Text className="text-xs tabular-nums text-foreground-muted">
                        {display.average}
                      </Text>
                    </View>
                  )}
                </>
              }
              figures={
                <Figures
                  value={highlight?.value ?? ""}
                  other={highlight?.other ?? " "}
                  wide={wide}
                />
              }
              plot={
                <View
                  accessible
                  accessibilityRole="adjustable"
                  accessibilityLabel={[display.title, display.detail].join(", ")}
                  accessibilityValue={
                    selected === null || highlight === null
                      ? undefined
                      : {
                          text: [
                            usagePeriodLabel(timeline, selected, clock, m),
                            highlight.value,
                            ...providers.map(
                              (row) =>
                                `${PROVIDER_LABEL[row.totals.provider]} ${figuresFor(row.totals, row.amounts).value}`,
                            ),
                          ].join(", "),
                        }
                  }
                  accessibilityActions={ADJUST_ACTIONS}
                  onAccessibilityAction={(event) => adjust(event.nativeEvent.actionName)}
                >
                  <TotalPlot timeline={timeline} clock={clock} selected={selected} />
                </View>
              }
            />
            {providers.length > 1
              ? providers.map(({ totals, amounts: split }) => {
                  const { provider } = totals;
                  const title = PROVIDER_LABEL[provider];
                  const detail = `${share(totals)} · ${usageSessionsLabel(totals.sessions, locale, m)}`;
                  const figures = figuresFor(totals, split);
                  return (
                    <LaneRow
                      key={provider}
                      wide={wide}
                      spoken={[title, figures.value, detail, figures.other].join(", ")}
                      label={rowLabel(provider, title, detail)}
                      figures={<Figures {...figures} wide={wide} />}
                      plot={
                        <RowPlot
                          timeline={timeline}
                          amounts={split}
                          max={providersMax}
                          color={colors[provider]}
                          selected={selected}
                        />
                      }
                    />
                  );
                })
              : null}
          </View>
        </HoldToRead>
      </View>

      <View className="gap-2">
        <CardTitle title={gt({ context: "section heading, AI models" })`Models`} />
        <HoldToRead count={count} inset={inset} onSelect={select}>
          <View className={cn(CARD, "pt-3 pb-1")}>
            <Axis timeline={timeline} clock={clock} selected={selected} wide={wide} />
            {shownModels.map(({ totals, amounts: split }, index) => {
              const { provider, model } = totals;
              const unpriced = isModelCostUnknown(totals);
              const unknown = gt({ context: "model with no known price" })`Unpriced`;
              const detail = unpriced && metric === "cost" ? unknown : share(totals);
              const known = figuresFor(totals, split);
              const figures = !unpriced
                ? known
                : metric === "cost"
                  ? { value: "-", other: known.other }
                  : { value: known.value, other: unknown };
              return (
                <LaneRow
                  key={`${provider}:${model}`}
                  first={index === 0}
                  wide={wide}
                  spoken={[model, PROVIDER_LABEL[provider], figures.value, detail, figures.other]
                    .filter(Boolean)
                    .join(", ")}
                  label={rowLabel(provider, model, detail)}
                  figures={<Figures {...figures} wide={wide} />}
                  plot={
                    <RowPlot
                      timeline={timeline}
                      amounts={split}
                      max={modelsMax}
                      color={colors[provider]}
                      selected={selected}
                    />
                  }
                />
              );
            })}
            {models.length > preview ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setAll(!all)}
                className="min-h-[46px] justify-center border-t border-border-subtle"
              >
                <Text className="text-center text-sm text-primary">
                  {all ? gt`Show less` : gt`Show all ${{ count: models.length }} models`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </HoldToRead>
      </View>

      <View className={wide ? "flex-row gap-6" : "gap-6"}>
        <ShareCard
          title={gt`By type`}
          aside={display.cacheSavings}
          rows={display.mix.map((row) => ({
            ...row,
            detail: row.note === null ? row.percent : `${row.percent} · ${row.note}`,
            other: row.kind === "unsplit" ? null : row.other,
          }))}
        />
        {display.speeds.length > 0 ? (
          <ShareCard
            title={gt`By speed`}
            aside={display.premium}
            rows={display.speeds.map((row) => ({ ...row, detail: row.percent, other: null }))}
          />
        ) : null}
      </View>
    </View>
  );
}
