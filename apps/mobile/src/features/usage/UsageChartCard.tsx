import {
  isModelCostUnknown,
  type DailyTotals,
  type MergedUsage,
} from "@supaterm/shared/usageMerge";
import {
  formatCount,
  formatPercent,
  formatDayShort,
  formatHourShort,
  formatTokens,
  formatUsd,
  periodAverage,
} from "@supaterm/shared/usageFormat";
import { msg, useMessages, T, useGT, plural, part } from "gt-react-native";
import { useMemo, useState } from "react";
import { View } from "react-native";
import Svg, { Line as SvgLine } from "react-native-svg";

import type { MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { UsageCalendarHeatmap } from "./UsageCalendarHeatmap";
import { AVERAGE_LINE_COLOR, UsageDailyChart } from "./UsageDailyChart";
import { buildChartDays, type UsageChartDay, type UsageChartMetric } from "./usageChartData";
import { PROVIDER_LABEL } from "./providerColors";
import { useProviderColors } from "./usageProviders";

const CALENDAR_MIN_DAYS = 32;

export function UsageChartCard(props: {
  readonly merged: MergedUsage;
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly sinceDay: string;
  readonly untilDay: string;
  readonly isPast24Hours: boolean;
  readonly timeZone: string;
  readonly height: number;
  /** Replaces the summary when it sits beside the chart. */
  readonly title?: string;
  /** Grows the chart past `height` to match a taller neighbouring column. */
  readonly fill?: boolean;
}) {
  const gt = useGT();
  const { merged, metric, isPast24Hours } = props;
  const locale = useFormattingLocale();
  const [fillHeight, setFillHeight] = useState(0);
  const [picked, setPicked] = useState<{ readonly day: string; readonly window: string } | null>(
    null,
  );
  const chartDays = useMemo(
    () => buildChartDays(props.days, props.daily, metric),
    [props.days, props.daily, metric],
  );
  const hasActivity = props.daily.some((period) => period.totalTokens > 0);
  const windowKey = `${props.sinceDay}/${props.untilDay}/${isPast24Hours}`;
  const selectedDay = hasActivity && picked?.window === windowKey ? picked.day : null;
  const selectDay = (day: string | null) =>
    setPicked(day === null ? null : { day, window: windowKey });
  const height = props.fill ? Math.max(fillHeight, props.height) : props.height;
  const showCalendar = !isPast24Hours && chartDays.length >= CALENDAR_MIN_DAYS;
  const average = periodAverage(
    chartDays.map((period) => period.total),
    !isPast24Hours,
  );
  const format = (value: number) =>
    metric === "cost" ? formatUsd(value, locale) : formatTokens(value, locale);
  const formatPeriod = (period: string) =>
    isPast24Hours ? formatHourShort(period, props.timeZone) : formatDayShort(period);
  const selection = chartDays.find((period) => period.day === selectedDay);
  const lastDay = chartDays[chartDays.length - 1]?.day;

  const chart = !hasActivity ? (
    <View style={{ height }} className="items-center justify-center">
      <Text className="text-base text-foreground-muted">
        <T>No activity in this window.</T>
      </Text>
    </View>
  ) : showCalendar ? (
    <UsageCalendarHeatmap
      chartDays={chartDays}
      metric={metric}
      selectedDay={selectedDay}
      onSelectDay={selectDay}
    />
  ) : (
    <UsageDailyChart
      chartDays={chartDays}
      metric={metric}
      height={height}
      average={average}
      lastInProgress={!isPast24Hours}
      selectedDay={selectedDay}
      onSelectDay={selectDay}
      formatPeriod={formatPeriod}
    />
  );
  const header =
    selection !== undefined ? (
      <SelectionSummary
        period={selection}
        label={`${formatPeriod(selection.day)}${!isPast24Hours && selection.day === lastDay ? " so far" : ""}`}
        format={format}
        compact={props.title !== undefined}
      />
    ) : props.title ? (
      <Text className="text-sm font-supaterm-medium text-foreground">{props.title}</Text>
    ) : (
      <UsageSummary merged={merged} metric={metric} />
    );

  return (
    <View
      className={`gap-4 rounded-[24px] border-continuous bg-grouped-card p-4${props.fill ? " flex-1" : ""}`}
    >
      {header}

      {props.fill && !showCalendar ? (
        // Absolute so the measured slot can shrink again when the neighbour gets shorter.
        <View
          className="flex-1"
          style={{ minHeight: props.height }}
          onLayout={(event) => setFillHeight(event.nativeEvent.layout.height)}
        >
          <View className="absolute inset-0">{chart}</View>
        </View>
      ) : (
        chart
      )}

      {showCalendar ? null : (
        <View className="gap-2">
          <View className="flex-row items-center justify-between">
            <Text className="text-xs text-foreground-muted">
              {isPast24Hours
                ? formatHourShort(props.days[0] ?? "", props.timeZone)
                : formatDayShort(props.sinceDay)}
            </Text>
            {average > 0 ? (
              <View className="flex-row items-center gap-1.5">
                <Svg width={12} height={2}>
                  <SvgLine
                    x1={0}
                    y1={1}
                    x2={12}
                    y2={1}
                    stroke={AVERAGE_LINE_COLOR}
                    strokeWidth={1}
                    strokeDasharray="3 2"
                  />
                </Svg>
                <Text className="text-xs text-foreground-muted tabular-nums">
                  {gt({ context: "abbreviation of average" })`avg ${{ value: format(average) }}`}
                </Text>
              </View>
            ) : null}
            <Text className="text-xs text-foreground-muted">
              {isPast24Hours
                ? formatHourShort(props.days[props.days.length - 1] ?? "", props.timeZone)
                : formatDayShort(props.untilDay)}
            </Text>
          </View>
        </View>
      )}
      {props.title ? null : <UsageRows entries={merged.providers} metric={metric} />}
    </View>
  );
}

function SelectionSummary(props: {
  readonly period: UsageChartDay;
  readonly label: string;
  readonly format: (value: number) => string;
  readonly compact: boolean;
}) {
  const gt = useGT();
  const { format } = props;
  const split = props.period.values
    .filter((entry) => entry.value > 0)
    .map((entry) => `${PROVIDER_LABEL[entry.provider]} ${format(entry.value)}`)
    .join(" · ");
  if (props.compact) {
    return (
      <Text numberOfLines={1} className="text-sm font-supaterm-medium text-foreground tabular-nums">
        {[props.label, format(props.period.total), split].filter(Boolean).join(" · ")}
      </Text>
    );
  }
  return (
    <View className="gap-0.5">
      <View className="flex-row-reverse items-baseline justify-between gap-2">
        <Text className="text-sm text-foreground-muted" numberOfLines={1}>
          {props.label}
        </Text>
        <Text
          className="min-w-0 flex-1 text-4xl font-supaterm-bold tabular-nums text-foreground"
          adjustsFontSizeToFit
          numberOfLines={1}
        >
          {format(props.period.total)}
        </Text>
      </View>
      <Text numberOfLines={1} className="text-sm text-foreground-muted tabular-nums">
        {split || gt`No activity`}
      </Text>
    </View>
  );
}

function sessionLabel(count: number, locale: string, resolve: MessageResolver) {
  const formatted = formatCount(count, locale);
  return resolve(
    msg`${plural({ count }, { one: part`${{ formatted }} session`, other: part`${{ formatted }} sessions` })}`,
  );
}

function tokenLabel(count: number, tokens: string, resolve: MessageResolver) {
  return resolve(
    msg`${plural({ count }, { one: part`${{ tokens }} token`, other: part`${{ tokens }} tokens` })}`,
  );
}

export function UsageSummary({
  merged,
  metric,
}: {
  readonly merged: MergedUsage;
  readonly metric: UsageChartMetric;
}) {
  const m = useMessages();
  const gt = useGT();
  const locale = useFormattingLocale();
  const sessions = sessionLabel(merged.sessions, locale, m);
  return (
    <View
      accessible
      accessibilityLabel={
        metric === "tokens"
          ? `${tokenLabel(merged.totalTokens, formatCount(merged.totalTokens, locale), m)}, ${sessions}`
          : undefined
      }
      className="gap-0.5"
    >
      <Text
        className="text-4xl font-supaterm-bold tabular-nums text-foreground"
        adjustsFontSizeToFit
        numberOfLines={1}
      >
        {metric === "cost"
          ? formatUsd(merged.costUsd, locale)
          : formatTokens(merged.totalTokens, locale)}
      </Text>
      <Text className="text-sm text-foreground-muted">
        {sessions}
        {metric === "cost" ? ` · ${gt`API estimate`}` : null}
      </Text>
    </View>
  );
}

export function UsageRows({
  entries,
  metric,
  columns = 1,
}: {
  readonly entries: MergedUsage["providers"] | MergedUsage["models"];
  readonly metric: UsageChartMetric;
  readonly columns?: 1 | 2;
}) {
  const colors = useProviderColors();
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  if (entries.length === 0) return null;
  const cost = metric === "cost";
  // Hermes lacks toSorted.
  const ordered = [...entries].sort((a, b) =>
    cost
      ? b.costUsd - a.costUsd || b.totalTokens - a.totalTokens
      : b.totalTokens - a.totalTokens || b.costUsd - a.costUsd,
  );
  return (
    <View className="flex-row flex-wrap gap-y-4">
      {ordered.map((entry, index) => {
        const { provider } = entry;
        const model = "model" in entry;
        const unpriced = model && isModelCostUnknown(entry);
        const amount = unpriced
          ? gt({ context: "model with no known price" })`Unpriced`
          : formatUsd(entry.costUsd, locale);
        const tokens = formatTokens(entry.totalTokens, locale);
        const share =
          cost && unpriced
            ? null
            : formatPercent(cost ? entry.costShare : entry.tokenShare, undefined, locale);
        const name = model ? entry.model : PROVIDER_LABEL[provider];
        const detail = model ? PROVIDER_LABEL[provider] : sessionLabel(entry.sessions, locale, m);
        const spokenTokens = tokenLabel(
          entry.totalTokens,
          formatCount(entry.totalTokens, locale),
          m,
        );
        return (
          <View
            key={model ? `${provider}:${entry.model}` : provider}
            accessible
            accessibilityLabel={[
              name,
              detail,
              cost ? amount : spokenTokens,
              share && (cost ? gt`${{ share }} of cost` : gt`${{ share }} of tokens`),
              cost ? spokenTokens : amount,
            ]
              .filter(Boolean)
              .join(", ")}
            className={cn(
              "flex-row items-center gap-3",
              columns === 1 ? "w-full" : index % 2 === 0 ? "w-1/2 pr-4" : "w-1/2 pl-4",
            )}
          >
            <ProviderIcon provider={provider === "claude" ? "claudeAgent" : provider} size={20} />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-base font-supaterm-medium text-foreground" numberOfLines={2}>
                {name}
              </Text>
              <View className="flex-row items-center gap-1.5">
                {model ? null : (
                  <View
                    className="size-2 rounded-full"
                    style={{ backgroundColor: colors[provider] }}
                  />
                )}
                <Text className="shrink text-sm tabular-nums text-foreground-muted">
                  {[share, detail].filter(Boolean).join(" · ")}
                </Text>
              </View>
            </View>
            <View className="max-w-[46%] items-end gap-0.5">
              <Text className="text-base font-supaterm-medium tabular-nums text-foreground">
                {cost ? amount : tokens}
              </Text>
              <Text className="text-sm tabular-nums text-foreground-muted">
                {cost ? tokenLabel(entry.totalTokens, tokens, m) : amount}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}
