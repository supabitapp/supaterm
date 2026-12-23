import { useNavigation } from "@react-navigation/native";
import { providerClients } from "@supaterm/client-runtime/provider-clients";
import { normalizeProviderAccentColor } from "@supaterm/client-runtime/state/provider-instance-display";
import { filterLedgerRows } from "@supaterm/shared/usageLimitLedger";
import {
  runwayShape,
  type RunwayEntry,
  type RunwayOutlook,
} from "@supaterm/shared/usageLimitRunway";
import { runwayClock, runwayDisplay, runwayTicks } from "@supaterm/shared/usageLimitRunwayCopy";
import type { LimitPool } from "@supaterm/shared/usageLimits";
import { ledgerCountdown } from "@supaterm/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react-native";
import { useId, useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Defs, Path, Pattern, Polygon, Rect } from "react-native-svg";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { usageProviderKind, useProviderColors } from "./usageProviders";

type RunwayLane = ReturnType<typeof runwayDisplay>["lanes"][number];
type RunwayRow = RunwayLane["rows"][number];

const LANE_PREVIEW_ROWS = 12;
const SEARCH_MIN_ACCOUNTS = 9;

const TITLE_TONE: Record<RunwayOutlook["kind"], string> = {
  spent: "font-supaterm-medium text-danger-foreground",
  short: "font-supaterm-medium text-warning-foreground",
  locked: "text-foreground-muted",
  stale: "text-foreground-muted",
  late: "text-foreground-muted",
  lasts: "text-foreground-muted",
};

export const limitProviderLabel = (driver: LimitPool["driver"]) =>
  driver === "claudeAgent" ? "Claude Code" : (providerClients.get(driver)?.label ?? driver);

function Burndown({
  entry,
  now,
  span,
  color,
}: {
  readonly entry: RunwayEntry;
  readonly now: number;
  readonly span: number;
  readonly color: string;
}) {
  const hatch = `hatch-${useId()}`;
  const dark = useAppearancePreferences().themeAppearance === "dark";
  const { held, gap, refill, reset } = runwayShape(entry, now, span);
  const { kind } = entry.outlook;
  const paused = kind === "stale" || kind === "locked";
  const ink = dark ? "#ffffff" : "#000000";
  const alarm = kind === "spent" ? "#ef4444" : "#f59e0b";
  return (
    <>
      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        style={{ position: "absolute" }}
      >
        {held ? (
          <Polygon points={held} fill={paused ? ink : color} fillOpacity={paused ? 0.15 : 0.85} />
        ) : null}
        {refill ? <Polygon points={refill} fill={color} fillOpacity={0.2} /> : null}
      </Svg>
      {gap ? (
        <View
          className="absolute inset-y-0 overflow-hidden rounded-sm"
          style={{ left: `${gap.from}%`, width: `${gap.to - gap.from}%` }}
        >
          <Svg width="100%" height="100%">
            <Defs>
              <Pattern id={hatch} width={8} height={8} patternUnits="userSpaceOnUse">
                <Path
                  d="M-2 2 2 -2 M0 8 8 0 M6 10 10 6"
                  stroke={alarm}
                  strokeOpacity={0.5}
                  strokeWidth={1}
                />
              </Pattern>
            </Defs>
            <Rect width="100%" height="100%" fill={alarm} fillOpacity={0.12} />
            <Rect width="100%" height="100%" fill={`url(#${hatch})`} />
          </Svg>
        </View>
      ) : null}
      {reset === null ? null : (
        <View className="absolute inset-y-0 w-px bg-foreground/60" style={{ left: `${reset}%` }} />
      )}
    </>
  );
}

function RunwayRowView({
  row,
  lane,
  now,
  ticks,
  wide,
  first,
  showCredits,
  onPress,
}: {
  readonly row: RunwayRow;
  readonly lane: RunwayLane;
  readonly now: number;
  readonly ticks: ReturnType<typeof runwayTicks>;
  readonly wide: boolean;
  readonly first: boolean;
  readonly showCredits: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const colors = useProviderColors();
  const { entry, title, name, balance, verdict } = row;
  const { account } = entry.row;
  const credits = showCredits ? account.limits.resetCredits?.availableCount : 0;
  const creditsLabel = credits ? `${gt`Reset credits`} · ${credits}` : null;
  const color =
    normalizeProviderAccentColor(account.accentColor) ??
    colors[usageProviderKind(entry.pool.driver) ?? "codex"];
  const label = (
    <View className={cn("min-w-0 flex-row items-center gap-2.5", wide ? "w-52" : "flex-1")}>
      <ProviderIcon provider={entry.pool.driver} size={18} />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-base text-foreground">
          {title}
        </Text>
        <Text numberOfLines={1} className="text-xs tabular-nums text-foreground-muted">
          <Text
            className={cn(
              "text-xs tabular-nums",
              entry.cell.low && !entry.cell.stale ? "text-warning-foreground" : "text-foreground",
            )}
          >
            {balance}
          </Text>
          {` · ${name}`}
        </Text>
      </View>
    </View>
  );
  const outcome = (
    <View className={wide ? "w-52" : "max-w-[55%] shrink-0 items-end"}>
      <Text className={cn("text-sm", !wide && "text-right", TITLE_TONE[entry.outlook.kind])}>
        {verdict.title}
      </Text>
      {verdict.detail ? (
        <Text className="text-xs tabular-nums text-foreground-muted">{verdict.detail}</Text>
      ) : null}
      {creditsLabel ? (
        <Text className="text-xs tabular-nums text-foreground-muted">{creditsLabel}</Text>
      ) : null}
    </View>
  );
  const chart = (
    <View className={cn("h-8", wide && "min-w-0 flex-1")}>
      {ticks.map((tick) => (
        <View
          key={tick.at}
          className="absolute -inset-y-1.5 w-px bg-border-subtle"
          style={{ left: `${tick.left}%` }}
        />
      ))}
      <View className="absolute inset-x-0 bottom-0 h-px bg-foreground/15" />
      <Burndown entry={entry} now={now} span={lane.span} color={color} />
    </View>
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, name, balance, verdict.title, verdict.detail, creditsLabel]
        .filter(Boolean)
        .join(", ")}
      accessibilityHint={gt`Show account details`}
      onPress={onPress}
      className={cn(
        "py-3 active:opacity-60",
        wide ? "flex-row items-center gap-5" : "gap-2.5",
        !first && "border-t border-border-subtle",
      )}
    >
      {wide ? (
        <>
          {label}
          {chart}
          {outcome}
        </>
      ) : (
        <>
          <View className="flex-row items-start justify-between gap-3">
            {label}
            {outcome}
          </View>
          {chart}
        </>
      )}
    </Pressable>
  );
}

function RunwayLaneView({
  lane,
  now,
  wide,
  creditRows,
  onOpenAccount,
}: {
  readonly lane: RunwayLane;
  readonly now: number;
  readonly wide: boolean;
  readonly creditRows: ReadonlySet<string>;
  readonly onOpenAccount: (accountKey: string) => void;
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const ticks = runwayTicks(lane, now, {});
  const rows = all ? lane.rows : lane.rows.slice(0, LANE_PREVIEW_ROWS);
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" className="px-4 text-sm text-foreground-muted">
        {lane.title}
      </Text>
      <View className="rounded-[24px] border-continuous bg-grouped-card px-4 pt-3 pb-1">
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className={cn("h-4", wide && "mx-[228px]")}
        >
          <Text className="text-xs text-foreground-muted">
            {gt({ context: "start of a timeline" })`Now`}
          </Text>
          {ticks.map((tick) =>
            tick.left > 14 && tick.left < 95 ? (
              <View
                key={tick.at}
                className="absolute top-0 w-16 items-center"
                style={{ left: `${tick.left}%`, marginLeft: -32 }}
              >
                <Text numberOfLines={1} className="text-xs tabular-nums text-foreground-muted">
                  {tick.label}
                </Text>
              </View>
            ) : null,
          )}
        </View>
        {rows.map((row, index) => (
          <RunwayRowView
            key={row.entry.key}
            row={row}
            lane={lane}
            now={now}
            ticks={ticks}
            wide={wide}
            first={index === 0}
            showCredits={creditRows.has(row.entry.key)}
            onPress={() => onOpenAccount(row.entry.row.account.key)}
          />
        ))}
        {lane.rows.length > LANE_PREVIEW_ROWS ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setAll(!all)}
            className="min-h-[46px] justify-center border-t border-border-subtle"
          >
            <Text className="text-center text-sm text-primary">
              {all ? gt`Show less` : gt`Show all ${{ count: lane.rows.length }} limits`}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function UsageLimitRunway({
  pools,
  now,
  used,
  clock,
  reveal,
  wide,
  environmentIds,
}: {
  readonly pools: readonly LimitPool[];
  readonly now: number;
  readonly used: boolean;
  /** Shows times of day instead of countdowns. */
  readonly clock: boolean;
  readonly reveal: boolean;
  readonly wide: boolean;
  readonly environmentIds: readonly string[] | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const [query, setQuery] = useState("");
  const [low, setLow] = useState(false);
  const time = clock ? runwayClock(now, {}, m) : (at: number) => ledgerCountdown(at, now, m);
  const { headline, detail, lanes, descriptions } = runwayDisplay(
    pools,
    now,
    { reveal, showUsed: used, time, providerLabel: limitProviderLabel },
    m,
  );
  const searchable =
    pools.reduce((count, pool) => count + pool.accounts.length, 0) >= SEARCH_MIN_ACCOUNTS;
  const shown = searchable
    ? lanes.flatMap((lane) => {
        const rows = lane.rows.filter(
          (row) => filterLedgerRows([row.entry.row], query, low).length > 0,
        );
        return rows.length > 0 ? [{ ...lane, rows }] : [];
      })
    : lanes;
  // An account sits on several lanes, so its credits go on the first, where it runs out soonest.
  const firstRows = new Map<string, string>();
  for (const { entry } of lanes.flatMap((lane) => lane.rows)) {
    const account = entry.row.account.key;
    if (!firstRows.has(account)) firstRows.set(account, entry.key);
  }
  const creditRows = new Set(firstRows.values());
  return (
    <View className="gap-6">
      <View className="gap-1 px-1 pt-3">
        <Text
          accessibilityRole="header"
          className="text-2xl font-supaterm-semibold text-foreground"
        >
          {headline}
        </Text>
        {detail ? <Text className="text-sm text-foreground-muted">{detail}</Text> : null}
      </View>
      {searchable ? (
        <View className="flex-row items-center gap-4 rounded-full bg-grouped-card px-4">
          <AppTextInput
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={gt`Find account`}
            placeholder={gt`Find account`}
            className="min-h-[46px] flex-1 text-base text-foreground"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: low }}
            onPress={() => setLow(!low)}
            className="min-h-[46px] justify-center"
          >
            <Text
              className={low ? "text-sm text-warning-foreground" : "text-sm text-foreground-muted"}
            >
              {gt`Low`} ≤10%
            </Text>
          </Pressable>
        </View>
      ) : null}
      {shown.map((lane) => (
        <RunwayLaneView
          key={lane.kind}
          lane={lane}
          now={now}
          wide={wide}
          creditRows={creditRows}
          onOpenAccount={(accountKey) =>
            navigation.navigate("SettingsUsageAccount", { accountKey, environmentIds })
          }
        />
      ))}
      {shown.length === 0 ? (
        <Text className="py-4 text-center text-sm text-foreground-muted">
          {gt`No matching accounts`}
        </Text>
      ) : null}
      {descriptions.map(({ title, description }) => (
        <Text key={title} className="px-4 text-xs text-foreground-muted">
          {title}: {description}
        </Text>
      ))}
    </View>
  );
}
