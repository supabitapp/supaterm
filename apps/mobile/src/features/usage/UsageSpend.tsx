import type { UsageSummaryInput } from "@supaterm/contracts";
import type { UsageCalendar, UsageCalendarLevel } from "@supaterm/shared/usageFormat";
import type { MergedUsage, UsageAmount } from "@supaterm/shared/usageMerge";
import {
  usageAmount,
  usageBars,
  usageBarShare,
  USAGE_WEEKDAYS,
  usageTimeline,
  type UsageTimeline,
  type UsageTimelineMetric,
} from "@supaterm/shared/usageTimeline";
import {
  foldUsageModels,
  formatUsageBrief,
  formatUsageGridline,
  usageDayFigure,
  usageWeekdays,
  usageDisplay,
  usagePeriodLabel,
  usageRows,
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
const PREVIEW_ROWS = { phone: 6, wide: 10 };
const AVERAGE_LINE_COLOR = "rgba(142, 142, 147, 0.9)";
const CARD = "rounded-[24px] border-continuous bg-grouped-card px-4";
const CARD_PADDING = 16;
/** Right of the plots on a phone, where gridline values sit clear of the bars. */
const GUTTER = 40;
// A row's `w-52` label or outcome column plus its `gap-5`, on a wide pane.
const WIDE_INSET = 228;

const deviceHour12 = () =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 !== false;

/** Holding a card reads one period across every row; a quick swipe still scrolls the page. */
function HoldToRead({
  count,
  inset,
  gutter,
  onSelect,
  children,
}: {
  readonly count: number;
  readonly inset: number;
  readonly gutter: number;
  readonly onSelect: (index: number | null) => void;
  readonly children: ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const active = useSharedValue(-1);
  const select = (index: number) => onSelect(index < 0 ? null : index);
  const track = (x: number) => {
    "worklet";
    const plot = width - 2 * inset - gutter;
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
  gutter,
}: {
  readonly timeline: UsageTimeline;
  readonly clock: UsageClock;
  readonly selected: number | null;
  readonly wide: boolean;
  readonly gutter: number;
}) {
  const m = useMessages();
  const count = timeline.periods.length;
  const at = (index: number) => ((index + 0.5) / count) * 100;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="h-4"
      style={wide ? { marginHorizontal: WIDE_INSET } : { marginRight: gutter }}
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
  const bars = usageBars(timeline, amounts, max);
  return (
    <PlotFrame count={amounts.length} selected={selected} className="h-6">
      <Svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${amounts.length} 100`}
        preserveAspectRatio="none"
        style={{ position: "absolute" }}
      >
        {bars.complete ? <Path d={bars.complete} fill={color} /> : null}
        {bars.partial ? <Path d={bars.partial} fill={color} fillOpacity={0.45} /> : null}
      </Svg>
    </PlotFrame>
  );
}

function TotalPlot({
  timeline,
  clock,
  selected,
  peakLabel,
}: {
  readonly timeline: UsageTimeline;
  readonly clock: UsageClock;
  readonly selected: number | null;
  readonly peakLabel: string | null;
}) {
  const colors = useProviderColors();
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
    <PlotFrame count={count} selected={selected} className="h-40 pt-5">
      <View className="flex-1 flex-row">
        {gridlines.map((value) => (
          <View
            key={value}
            className="absolute inset-x-0 h-px bg-foreground/10"
            style={{ bottom: `${(value / max) * 100}%` }}
          >
            <Text
              numberOfLines={1}
              className="absolute text-xs tabular-nums text-foreground-muted"
              style={{ left: "100%", top: -8, width: GUTTER, paddingLeft: 6 }}
            >
              {formatUsageGridline(value, metric, clock.locale)}
            </Text>
          </View>
        ))}
        {typical > 0 ? (
          <Svg
            pointerEvents="none"
            width="100%"
            height={1}
            style={{ position: "absolute", bottom: `${(typical / max) * 100}%` }}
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
                {labelsBars ? (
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
                  style={{ opacity: complete[index] === true ? 1 : 0.45 }}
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
        {peakLabel === null || peak === null || selected !== null ? null : (
          <View
            className="absolute bottom-full mb-0.5 w-28 items-center"
            style={{
              left: `${Math.min(82, Math.max(18, ((peak + 0.5) / count) * 100))}%`,
              marginLeft: -56,
            }}
          >
            <Text numberOfLines={1} className="text-xs tabular-nums text-foreground">
              {peakLabel}
            </Text>
          </View>
        )}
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
  gutter = 0,
}: {
  readonly label: ReactNode;
  readonly figures: ReactNode;
  readonly plot: ReactNode;
  readonly wide: boolean;
  readonly first?: boolean;
  readonly spoken?: string;
  readonly gutter?: number;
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
          <View style={{ marginRight: gutter }}>{plot}</View>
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

const LEVEL_CLASS: Record<UsageCalendarLevel, string> = {
  0: "bg-foreground/5",
  1: "bg-foreground/20",
  2: "bg-foreground/40",
  3: "bg-foreground/65",
  4: "bg-foreground/90",
};

/** Each day under its week's bar, so weekday habits and odd days stay visible. */
function DayGrid({
  calendar,
  locale,
}: {
  readonly calendar: UsageCalendar;
  readonly locale: string;
}) {
  return (
    <View className="flex-row">
      {calendar.weeks.map((week) => (
        <View key={week.find((cell) => cell !== null)?.day} className="flex-1">
          {USAGE_WEEKDAYS.map((weekday, slot) => {
            const cell = week[slot] ?? null;
            return (
              <View key={weekday} className="h-3 p-px">
                {cell === null ? null : (
                  <View className={cn("flex-1 rounded-xs", LEVEL_CLASS[cell.level])} />
                )}
              </View>
            );
          })}
        </View>
      ))}
      <View className="absolute top-0" style={{ left: "100%", paddingLeft: 6 }}>
        {usageWeekdays(locale).map((weekday, slot) => (
          <View key={weekday} className="h-3 justify-center">
            <Text numberOfLines={1} className="text-[9px] text-foreground-muted">
              {slot % 2 === 0 ? weekday : " "}
            </Text>
          </View>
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
  scanning,
}: {
  readonly merged: MergedUsage;
  readonly window: UsageSummaryInput;
  readonly metric: UsageTimelineMetric;
  readonly wide: boolean;
  readonly scanning: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const colors = useProviderColors();
  const clock: UsageClock = { locale, hour12: deviceHour12() };
  const timeline = usageTimeline(merged, window, metric);
  const display = usageDisplay(merged, timeline, clock, m);
  const { periods } = timeline;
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
      <Text className="text-base text-foreground">
        {timeline.idle && scanning ? gt`Scanning provider transcripts…` : display.detail}
      </Text>
      <Text className="text-sm tabular-nums text-foreground-muted">{display.facts}</Text>
      {display.unpriced === null ? null : (
        <Text className="text-sm tabular-nums text-foreground-muted">{display.unpriced}</Text>
      )}
    </View>
  );
  if (timeline.idle) return summary;

  const rows = usageRows(timeline, selected, locale, m);
  const { shown, folded } = foldUsageModels(
    rows.models,
    wide ? PREVIEW_ROWS.wide : PREVIEW_ROWS.phone,
    metric,
    locale,
  );
  const shownModels = all ? rows.models : shown;
  const gutter = wide || timeline.gridlines.length === 0 ? 0 : GUTTER;
  const inset = CARD_PADDING + (wide ? WIDE_INSET : 0);
  const adjust = (actionName: string) => {
    const step = actionName === "increment" ? 1 : -1;
    const next = selected === null ? count - 1 : selected + step;
    // Stepping off either end returns to the totals.
    select(next >= 0 && next < count ? next : null);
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
        <HoldToRead count={count} inset={inset} gutter={gutter} onSelect={select}>
          <View className={cn(CARD, "pt-3 pb-1")}>
            <Axis
              timeline={timeline}
              clock={clock}
              selected={selected}
              wide={wide}
              gutter={gutter}
            />
            <LaneRow
              first
              wide={wide}
              gutter={gutter}
              label={
                <>
                  <Text className="text-base text-foreground">{gt`Total`}</Text>
                  {display.typical === null ? null : (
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
                        {display.typical}
                      </Text>
                    </View>
                  )}
                </>
              }
              figures={
                <Figures
                  value={rows.picked?.value ?? ""}
                  other={rows.picked?.other ?? " "}
                  wide={wide}
                />
              }
              plot={
                <View
                  accessible
                  accessibilityRole="adjustable"
                  accessibilityLabel={[display.title, display.detail].join(", ")}
                  accessibilityValue={
                    selected === null || rows.picked === null
                      ? undefined
                      : {
                          text: [
                            usagePeriodLabel(timeline, selected, clock, m),
                            rows.picked.value,
                            ...rows.providers.map(
                              (row) => `${PROVIDER_LABEL[row.provider]} ${row.value}`,
                            ),
                          ].join(", "),
                        }
                  }
                  accessibilityActions={ADJUST_ACTIONS}
                  onAccessibilityAction={(event) => adjust(event.nativeEvent.actionName)}
                >
                  <TotalPlot
                    timeline={timeline}
                    clock={clock}
                    selected={selected}
                    peakLabel={display.peak}
                  />
                </View>
              }
            />
            {timeline.calendar === null ? null : (
              <LaneRow
                wide={wide}
                gutter={gutter}
                spoken={[
                  gt`Each day`,
                  timeline.calendar.peak === null
                    ? null
                    : usageDayFigure(timeline.calendar.peak, metric, locale),
                ]
                  .filter(Boolean)
                  .join(", ")}
                label={
                  <>
                    <Text className="text-base text-foreground">{gt`Each day`}</Text>
                    {timeline.calendar.peak === null ? null : (
                      <Text className="text-xs tabular-nums text-foreground-muted">
                        {usageDayFigure(timeline.calendar.peak, metric, locale)}
                      </Text>
                    )}
                  </>
                }
                figures={wide ? <View className="w-52" /> : null}
                plot={<DayGrid calendar={timeline.calendar} locale={locale} />}
              />
            )}
            {rows.providers.length > 1
              ? rows.providers.map(({ provider, detail, amounts, value, other }) => {
                  const title = PROVIDER_LABEL[provider];
                  return (
                    <LaneRow
                      key={provider}
                      wide={wide}
                      gutter={gutter}
                      spoken={[title, value, detail, other].join(", ")}
                      label={rowLabel(provider, title, detail)}
                      figures={<Figures value={value} other={other} wide={wide} />}
                      plot={
                        <RowPlot
                          timeline={timeline}
                          amounts={amounts}
                          max={rows.providersMax}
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
        <HoldToRead count={count} inset={inset} gutter={gutter} onSelect={select}>
          <View className={cn(CARD, "pt-3 pb-1")}>
            <Axis
              timeline={timeline}
              clock={clock}
              selected={selected}
              wide={wide}
              gutter={gutter}
            />
            {shownModels.map(({ key, provider, model, detail, amounts, value, other }, index) => {
              return (
                <LaneRow
                  key={key}
                  first={index === 0}
                  wide={wide}
                  gutter={gutter}
                  spoken={[model, PROVIDER_LABEL[provider], value, detail, other].join(", ")}
                  label={rowLabel(provider, model, detail)}
                  figures={<Figures value={value} other={other} wide={wide} />}
                  plot={
                    <RowPlot
                      timeline={timeline}
                      amounts={amounts}
                      max={rows.modelsMax}
                      color={colors[provider]}
                      selected={selected}
                    />
                  }
                />
              );
            })}
            {folded !== null ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setAll(!all)}
                className="min-h-[46px] justify-center border-t border-border-subtle"
              >
                <Text className="text-center text-sm text-primary">
                  {all
                    ? gt`Show less`
                    : gt`Show ${{ count: folded.count }} more models · ${{ amount: folded.amount }}`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </HoldToRead>
      </View>

      <View className={wide ? "flex-row gap-6" : "gap-6"}>
        <ShareCard title={gt`By type`} aside={display.cacheSavings} rows={display.mix} />
        {metric === "cost" && display.speeds.length > 0 ? (
          <ShareCard title={gt`By speed`} aside={display.premium} rows={display.speeds} />
        ) : null}
      </View>
    </View>
  );
}
