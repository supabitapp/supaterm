import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type EnvironmentMachineKind, resolveEnvironmentMachineKind } from "@supaterm/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";
import { View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import { formatBytes } from "../../lib/formatBytes";
import { useInlineConfirm } from "../../lib/useInlineConfirm";
import {
  clearClientCacheAtom,
  clientCacheSummaryAtom,
  type EnvironmentClientCacheSummary,
} from "../../state/client-cache-state";
import { environmentActionLabelsAtom } from "../../state/presentation";
import { useServerConfigs } from "../../state/entities";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { T, useGT } from "gt-react-native";

export function SettingsClientStorageRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const summaryResult = useAtomValue(clientCacheSummaryAtom);
  const clearResult = useAtomValue(clearClientCacheAtom);
  const clearCache = useAtomSet(clearClientCacheAtom);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const serverConfigs = useServerConfigs();
  const labels = useAtomValue(environmentActionLabelsAtom);
  const isClearing = clearResult.waiting;
  const confirm = useInlineConfirm<"all">();
  const summary = AsyncResult.isSuccess(summaryResult) ? summaryResult.value : null;
  const environmentSummaries = useMemo(
    () =>
      [...(summary?.environments ?? [])].sort((left, right) => {
        const leftLabel = savedConnectionsById[left.environmentId]?.environmentLabel ?? "";
        const rightLabel = savedConnectionsById[right.environmentId]?.environmentLabel ?? "";
        return leftLabel.localeCompare(rightLabel);
      }),
    [savedConnectionsById, summary?.environments],
  );

  return (
    <SettingsScreen title={gt`Client Storage`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection
          title={gt`Environment caches`}
          problem={
            AsyncResult.isFailure(clearResult)
              ? gt`Client storage is temporarily unavailable. Try again after restarting the app.`
              : undefined
          }
          footer={gt`Clearing caches never removes environment connections, credentials, account data, or appearance preferences.`}
        >
          {AsyncResult.isFailure(summaryResult) ? (
            <ListRowLayout
              icon="exclamationmark.triangle"
              label={<T>Storage unavailable</T>}
              meta={
                <Text
                  textRole="footnote"
                  className="text-foreground-muted"
                  lineBreakStrategyIOS="push-out"
                >
                  <T>Restart the app and try again.</T>
                </Text>
              }
            />
          ) : !summary ? (
            <ListRowLayout
              leading={<AppActivityIndicator />}
              label={<T>Inspecting cached data…</T>}
            />
          ) : (
            <>
              <View>
                {environmentSummaries.map((environment, index) => (
                  <Animated.View
                    key={environment.environmentId}
                    entering={FadeIn.duration(140)}
                    exiting={FadeOut.duration(120)}
                    layout={LinearTransition.duration(180)}
                  >
                    {index > 0 ? <ListRowSeparator hasLeading /> : null}
                    <CacheEnvironmentRow
                      environment={environment}
                      environmentLabel={
                        labels.get(environment.environmentId) ??
                        savedConnectionsById[environment.environmentId]?.environmentLabel ??
                        environment.environmentId
                      }
                      machine={resolveEnvironmentMachineKind(
                        serverConfigs.get(environment.environmentId) ?? null,
                      )}
                      disabled={isClearing}
                      onClear={() =>
                        clearCache({
                          type: "environment",
                          environmentId: environment.environmentId,
                        })
                      }
                    />
                  </Animated.View>
                ))}
              </View>
              {environmentSummaries.length === 0 ? (
                <ListRowLayout
                  icon="checkmark.circle"
                  label={<T>No cached data</T>}
                  meta={
                    <Text
                      textRole="footnote"
                      className="text-foreground-muted"
                      lineBreakStrategyIOS="push-out"
                    >
                      <T>Offline cache records will appear here after environments are used.</T>
                    </Text>
                  }
                />
              ) : null}
            </>
          )}
        </SettingsSection>

        {summary && environmentSummaries.length > 1 ? (
          <SettingsSection title={gt`All environments`}>
            <SettingsActionRow
              icon="trash"
              label={
                confirm.armed === "all"
                  ? gt`Confirm clearing all caches`
                  : gt`Clear ${{ size: formatBytes(summary.payloadBytes) }}`
              }
              tone="danger"
              disabled={isClearing || summary.recordCount === 0}
              loading={isClearing}
              {...confirm.bind("all", () => clearCache({ type: "all" }))}
            />
          </SettingsSection>
        ) : null}
      </ScrollView>
    </SettingsScreen>
  );
}

function CacheEnvironmentRow(props: {
  readonly environment: EnvironmentClientCacheSummary;
  readonly environmentLabel: string;
  readonly machine: EnvironmentMachineKind;
  readonly disabled: boolean;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  const confirm = useInlineConfirm<"clear">();
  const armed = confirm.armed === "clear";
  const binding = confirm.bind("clear", props.onClear);
  const size = formatBytes(props.environment.payloadBytes);
  return (
    <SettingsActionRow
      {...binding}
      icon={ENVIRONMENT_MACHINE_SYMBOLS[props.machine]}
      label={props.environmentLabel}
      description={size}
      actionLabel={armed ? gt`Confirm` : gt`Clear`}
      tone={armed ? "danger" : "default"}
      disabled={props.disabled}
      accessibilityLabel={
        armed
          ? gt`Confirm clearing cache for ${{ environment: props.environmentLabel }}`
          : props.environmentLabel
      }
      accessibilityHint={binding.accessibilityHint ?? gt`Clear ${{ size }} of cached data`}
    />
  );
}
