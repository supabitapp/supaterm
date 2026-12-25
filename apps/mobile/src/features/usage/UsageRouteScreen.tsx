import { usageSourceMessages, formatUsageContractMismatch } from "@supaterm/shared/usageFormatCopy";
import { useEnvironmentSymbol } from "../../state/environmentSymbol";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ChatGptUsageSummary } from "./ChatGptUsageSummary";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { USAGE_CONTRACT_VERSION, type UsageProviderKind } from "@supaterm/contracts/usage";
import { type RouteProp, useIsFocused, useRoute } from "@react-navigation/native";
import { toggleUsageProvider } from "@supaterm/client-runtime/state/usage";
import {
  updatingProvidersLabel,
  usageEnvironmentProgress,
  usageProgress,
} from "@supaterm/client-runtime/state/usage-progress";
import { isCompatibleUsageContractVersion } from "@supaterm/shared/usageMerge";
import { makeWindow } from "@supaterm/shared/usageFormat";
import type { UsageTimelineMetric } from "@supaterm/shared/usageTimeline";
import { use, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useReducedMotionPreference } from "../../lib/useReducedMotionPreference";
import { AppText as Text } from "../../components/ui/AppText";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useUsage, type EnvironmentUsageStatus } from "../../state/usage";
import type { UsageAccessPrompt } from "@supaterm/client-runtime/state/usage-access";
import { UsageAccessCard } from "./UsageAccessCard";
import { UsageSpend } from "./UsageSpend";
import { toggleUsageEnvironment } from "./usageEnvironmentSelection";
import { useRefreshLimits } from "./UsageLimitsSection";
import { UsageLimitsSection } from "./UsageLimitsPooled";
import { PROVIDER_LABEL } from "./providerColors";
import { PROVIDER_ORDER } from "./usageProviders";
import { msg, T, useMessages, useGT, Var, type Msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

type UsageView = UsageTimelineMetric | "limits";
const VIEW_OPTIONS = [
  { value: "cost", label: msg({ context: "usage view tab" })`Cost` },
  { value: "tokens", label: msg({ context: "usage view tab" })`Tokens` },
  { value: "limits", label: msg({ context: "usage view tab, subscription limits" })`Limits` },
] as const satisfies readonly { value: UsageView; label: string | Msg }[];

const WINDOW_OPTIONS = [
  {
    value: 1,
    label: msg({ context: "short label for the past 24 hours" })`24h`,
    accessibilityLabel: msg("Past 24 hours"),
  },
  {
    value: 7,
    label: msg({ context: "short label for the past 7 days" })`7d`,
    accessibilityLabel: msg("Past 7 days"),
  },
  {
    value: 30,
    label: msg({ context: "short label for the past 30 days" })`30d`,
    accessibilityLabel: msg("Past 30 days"),
  },
  {
    value: 90,
    label: msg({ context: "short label for the past 90 days" })`90d`,
    accessibilityLabel: msg("Past 90 days"),
  },
] as const;

// Below this the page keeps the phone's single column.
const WIDE_WIDTH = 600;
// Room for seven labeled bars between the label and outcome columns.
const LANES_WIDTH = 860;
const MAX_CONTENT_WIDTH = 1080;
const USAGE_MESSAGE_CLASS =
  "w-full max-w-[320px] self-center py-8 text-center text-base text-foreground-muted";
const providerLabel = (provider: UsageProviderKind) => PROVIDER_LABEL[provider];

export function UsageRouteScreen(props: { readonly workspace?: boolean }) {
  const route = useRoute<RouteProp<{ Usage: { tab?: string } | undefined }, "Usage">>();
  return <UsageScreen workspace={props.workspace} tabParam={route.params?.tab} />;
}

function UsageScreen(props: {
  readonly workspace?: boolean;
  readonly tabParam: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const viewOptions = VIEW_OPTIONS.map((option) => ({ ...option, label: m(option.label) }));
  const windowOptions = WINDOW_OPTIONS.map((option) => ({
    ...option,
    label: m(option.label),
    accessibilityLabel: m(option.accessibilityLabel),
  }));
  const insets = useSafeAreaInsets();
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const [selection, setSelection] = useState(() => ({
    params: props.tabParam,
    view: (props.tabParam === "usage" ? "cost" : "limits") as UsageView,
  }));
  if (selection.params !== props.tabParam) {
    setSelection({
      params: props.tabParam,
      view: props.tabParam === "usage" ? "cost" : "limits",
    });
  }
  const { view } = selection;
  const setView = (view: UsageView) => setSelection({ params: props.tabParam, view });
  const [measuredWidth, setWidth] = useState(0);
  // A workspace pane knows its width in the render that resizes it; measuring lags a frame.
  const width = useWorkspaceSettledContentWidth() ?? measuredWidth;
  const wide = width >= WIDE_WIDTH;
  const [windowSelection, setWindowSelection] = useState(() => ({
    days: 30,
    window: makeWindow(30),
  }));
  const { days: windowDays, window } = windowSelection;
  const isPast24Hours = windowDays === 1;
  const [selectedEnvironmentIds, setSelectedEnvironmentIds] =
    useState<ReadonlySet<EnvironmentId> | null>(null);
  const [hiddenProviders, setHiddenProviders] = useState<ReadonlySet<UsageProviderKind>>(
    () => new Set(),
  );
  const { merged, environments, selectedEnvironments, isPending, refresh } = useUsage(
    window,
    selectedEnvironmentIds,
    hiddenProviders,
    !headerOnly,
  );
  const isFocused = useIsFocused();
  const limits = useRefreshLimits(
    selectedEnvironmentIds,
    isFocused && view === "limits" && !headerOnly,
  );
  const sourceMessages = usageSourceMessages(
    selectedEnvironments.flatMap((environment) => environment.summary?.sources ?? []),
    m,
  );
  const canReadDiagnostics = selectedEnvironments.some(
    (environment) => environment.canReadDiagnostics,
  );
  const accessPrompts: UsageAccessPrompt[] = selectedEnvironments.flatMap((environment) =>
    environment.accessRequests.map((request) => ({
      ...request,
      environmentId: environment.environmentId,
      environmentLabel: environment.label,
    })),
  );

  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const refreshingRef = useRef(false);
  const showingLimits = view === "limits";
  const metric: UsageTimelineMetric = view === "tokens" ? "tokens" : "cost";
  const progress = usageProgress(
    selectedEnvironments,
    {
      refreshing: refreshingUsage,
      providerLabel,
    },
    m,
  );
  const selectWindow = (days: number) => {
    setWindowSelection({
      days,
      window: makeWindow(days, undefined, days === 1 ? "hour" : "day"),
    });
  };
  const refreshWindow = () => {
    if (refreshingRef.current) return;
    const nextWindow = makeWindow(windowDays, undefined, isPast24Hours ? "hour" : "day");
    if (
      nextWindow.sinceDay !== window.sinceDay ||
      nextWindow.untilDay !== window.untilDay ||
      nextWindow.sinceTime !== window.sinceTime ||
      nextWindow.untilTime !== window.untilTime
    ) {
      setWindowSelection({ days: windowDays, window: nextWindow });
    }
    refreshingRef.current = true;
    setRefreshingUsage(true);
    void refresh(nextWindow).finally(() => {
      refreshingRef.current = false;
      setRefreshingUsage(false);
    });
  };

  const showEnvironmentFilter = environments.length > 0 || selectedEnvironmentIds !== null;
  const providerGroup = {
    id: "providers",
    title: gt`Providers`,
    items: [null, ...PROVIDER_ORDER].map((provider) => ({
      id: `provider:${provider ?? "all"}`,
      title: provider === null ? gt`All providers` : PROVIDER_LABEL[provider],
      selected: provider === null ? hiddenProviders.size === 0 : !hiddenProviders.has(provider),
      onPress: () => setHiddenProviders((hidden) => toggleUsageProvider(hidden, provider)),
    })),
  };
  const symbolOf = useEnvironmentSymbol();
  const filterMenu = {
    title: showingLimits ? gt`Filter usage environments` : gt`Filters`,
    icon:
      selectedEnvironmentIds === null && (showingLimits || hiddenProviders.size === 0)
        ? ("line.3.horizontal.decrease" as const)
        : ("line.3.horizontal.decrease.circle.fill" as const),
    items: [
      {
        id: "all",
        title: gt`All environments`,
        selected: selectedEnvironmentIds === null,
        onPress: () => setSelectedEnvironmentIds(null),
      },
      ...environments.map((environment) => ({
        id: `environment:${environment.environmentId}`,
        title: environment.label,
        icon: symbolOf(environment.environmentId),
        subtitle: usageEnvironmentStatus(environment, refreshingUsage, m),
        selected:
          selectedEnvironmentIds === null || selectedEnvironmentIds.has(environment.environmentId),
        onPress: () =>
          setSelectedEnvironmentIds((selected) =>
            toggleUsageEnvironment(selected, environments, environment.environmentId),
          ),
      })),
      ...(showingLimits ? [] : [providerGroup]),
    ],
  };

  return (
    <SettingsScreen
      title={gt({ context: "screen title" })`Usage`}
      menus={showEnvironmentFilter ? [filterMenu] : undefined}
      workspaceRoot={props.workspace}
    >
      {headerOnly ? null : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          refreshControl={
            showingLimits || canReadDiagnostics ? (
              <RefreshControl
                refreshing={showingLimits ? limits.refreshing : refreshingUsage}
                onRefresh={showingLimits ? () => void limits.refresh() : refreshWindow}
              />
            ) : undefined
          }
        >
          <View
            className={showingLimits ? "w-full gap-1 self-center" : "w-full gap-4 self-center"}
            style={{ maxWidth: MAX_CONTENT_WIDTH }}
          >
            {wide ? (
              <View className="flex-row items-center gap-3">
                {showingLimits ? (
                  <View className="flex-1" />
                ) : (
                  <SegmentedControl
                    options={windowOptions}
                    selected={windowDays}
                    onSelect={selectWindow}
                    size="comfortable"
                    className="flex-1"
                  />
                )}
                <SegmentedControl
                  options={viewOptions}
                  selected={view}
                  onSelect={setView}
                  size="comfortable"
                  role="tab"
                  className="flex-1"
                />
              </View>
            ) : (
              <SegmentedControl
                options={viewOptions}
                selected={view}
                onSelect={setView}
                role="tab"
                size="comfortable"
              />
            )}
            <Animated.View
              key={showingLimits ? "limits" : "usage"}
              entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
              className="gap-4"
            >
              {accessPrompts.length > 0 ? <UsageAccessCard prompts={accessPrompts} /> : null}
              {showingLimits ? (
                <UsageLimitsSection
                  now={limits.now}
                  failedLabels={limits.failedLabels}
                  selectedEnvironmentIds={selectedEnvironmentIds}
                  wide={wide}
                />
              ) : accessPrompts.length > 0 ? null : (
                <>
                  {wide ? null : (
                    <SegmentedControl
                      options={windowOptions}
                      selected={windowDays}
                      onSelect={selectWindow}
                      size="comfortable"
                    />
                  )}
                  {hiddenProviders.has("codex") ? null : (
                    <ChatGptUsageSummary selectedEnvironmentIds={selectedEnvironmentIds} />
                  )}
                  {merged.duplicateSources.length > 0 ? (
                    <Text className="text-sm text-foreground-muted">
                      <T>
                        Counted once across environments sharing a transcript directory:{" "}
                        <Var>{merged.duplicateSources.join(", ")}</Var>
                      </T>
                    </Text>
                  ) : null}
                  {isPending ? (
                    <Text className={USAGE_MESSAGE_CLASS}>
                      <T>Scanning provider transcripts…</T>
                    </Text>
                  ) : selectedEnvironments.length === 0 ? (
                    <Text className={USAGE_MESSAGE_CLASS}>
                      {environments.length === 0
                        ? gt`Connect an environment to see usage.`
                        : gt`Select an environment to see usage.`}
                    </Text>
                  ) : !canReadDiagnostics ||
                    // A failed read is unknown usage, not zero.
                    selectedEnvironments.every((environment) => environment.summary === null) ? (
                    <View className="w-full max-w-[320px] gap-2 self-center py-8">
                      {selectedEnvironments.map((environment) => (
                        <Text
                          key={environment.environmentId}
                          className="text-center text-base text-foreground-muted"
                        >
                          {selectedEnvironments.length > 1 ? `${environment.label}: ` : null}
                          {m(environment.error)}
                        </Text>
                      ))}
                    </View>
                  ) : hiddenProviders.size > 0 &&
                    merged.providers.length === 0 &&
                    sourceMessages.length === 0 &&
                    progress.label === null ? (
                    <Text className={USAGE_MESSAGE_CLASS}>
                      <T>No activity matches these filters.</T>
                    </Text>
                  ) : (
                    <>
                      {sourceMessages.map((message) => (
                        <Text key={message} className="text-sm text-foreground-muted">
                          {message}
                        </Text>
                      ))}
                      <UsageUpdating dimmed={progress.dimmed} label={progress.label}>
                        <UsageSpend
                          merged={merged}
                          window={window}
                          metric={metric}
                          wide={width >= LANES_WIDTH}
                          scanning={progress.label !== null}
                        />
                      </UsageUpdating>
                    </>
                  )}
                </>
              )}
            </Animated.View>
          </View>
        </ScrollView>
      )}
    </SettingsScreen>
  );
}

function UsageUpdating({
  dimmed,
  label,
  children,
}: {
  readonly dimmed: boolean;
  readonly label: string | null;
  readonly children: ReactNode;
}) {
  const reduceMotion = useReducedMotionPreference();
  // The delay keeps a quick refresh from flashing the content.
  const dimStyle = {
    opacity: dimmed ? 0.5 : 1,
    transitionProperty: "opacity",
    transitionDuration: reduceMotion ? 0 : 150,
    transitionDelay: dimmed ? 150 : 0,
  } as const;

  return (
    <View>
      <Animated.View style={dimStyle} className="gap-6" accessibilityState={{ busy: dimmed }}>
        {children}
      </Animated.View>
      {label !== null ? (
        <Animated.View
          entering={FadeIn.delay(150).duration(150).reduceMotion(ReduceMotion.System)}
          accessibilityLiveRegion="polite"
          pointerEvents="none"
          className="absolute right-4 top-4 h-5 max-w-[55%] flex-row items-center gap-1.5"
        >
          <AppActivityIndicator size="small" colorClassName="accent-adaptive-sky-600-400" />
          <Text className="shrink text-sm text-adaptive-sky-600-400" numberOfLines={1}>
            {label}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

function usageEnvironmentStatus(
  environment: EnvironmentUsageStatus,
  refreshing: boolean,
  resolve: MessageResolver,
): string {
  if (
    environment.summary &&
    !isCompatibleUsageContractVersion(environment.summary.contractVersion, USAGE_CONTRACT_VERSION)
  ) {
    return formatUsageContractMismatch(
      environment.label,
      {
        direction:
          environment.summary.contractVersion < USAGE_CONTRACT_VERSION
            ? "serverBehind"
            : "clientBehind",
      },
      resolve,
    );
  }
  if (environment.error)
    return environment.summary
      ? resolve(msg`${{ error: resolve(environment.error) }} Showing saved totals.`)
      : resolve(environment.error);
  if (!environment.isConnected)
    return environment.summary
      ? resolve(msg("Disconnected · showing saved usage"))
      : resolve(msg("Waiting for connection…"));
  const progress = usageEnvironmentProgress(environment, refreshing);
  if (progress.phase === "loading") return resolve(msg("Loading usage…"));
  if (progress.phase === "stale") return resolve(msg("Updating usage…"));
  if (progress.phase === "partway")
    return updatingProvidersLabel(progress.providers, providerLabel, resolve);
  return resolve(msg("Usage up to date"));
}
