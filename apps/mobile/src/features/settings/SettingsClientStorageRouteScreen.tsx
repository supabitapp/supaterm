import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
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
  const clearAllLabel = summary
    ? gt`Clear ${{ size: formatBytes(summary.payloadBytes) }}`
    : gt`Clear caches`;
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
        <SettingsSection title={gt`Environment caches`}>
          {AsyncResult.isFailure(summaryResult) ? (
            <View className="items-center gap-2 px-6 py-8">
              <SymbolView
                name="exclamationmark.triangle"
                size={28}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
                weight="regular"
              />
              <Text className="text-center text-base text-foreground">
                <T>Storage unavailable</T>
              </Text>
              <Text className="text-center text-sm text-foreground-muted">
                <T>Restart the app and try again.</T>
              </Text>
            </View>
          ) : !summary ? (
            <View className="items-center gap-3 px-6 py-8">
              <AppActivityIndicator />
              <Text className="text-center text-sm text-foreground-muted">
                <T>Inspecting cached data…</T>
              </Text>
            </View>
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
                <View className="items-center gap-2 px-6 py-8">
                  <SymbolView
                    name="checkmark.circle"
                    size={28}
                    tintColorClassName="accent-icon"
                    type="monochrome"
                    weight="regular"
                  />
                  <Text className="text-center text-base text-foreground">
                    <T>No cached data</T>
                  </Text>
                  <Text className="text-center text-sm text-foreground-muted">
                    <T>Offline cache records will appear here after environments are used.</T>
                  </Text>
                </View>
              ) : null}
            </>
          )}
        </SettingsSection>

        <View className="gap-2">
          <SettingsSection title={gt`All environments`}>
            <SettingsActionRow
              icon="trash"
              label={confirm.armed === "all" ? gt`Confirm clearing all caches` : clearAllLabel}
              tone="danger"
              disabled={isClearing || !summary || summary.recordCount === 0}
              loading={isClearing}
              {...confirm.bind("all", () => clearCache({ type: "all" }))}
            />
          </SettingsSection>
          <Text textRole="footnote" className="px-4 text-foreground-muted">
            <T>
              Clearing caches never removes environment connections, credentials, account data, or
              appearance preferences.
            </T>
          </Text>
          {AsyncResult.isFailure(summaryResult) || AsyncResult.isFailure(clearResult) ? (
            <Text selectable textRole="footnote" className="px-4 text-danger-foreground">
              <T>Client storage is temporarily unavailable. Try again after restarting the app.</T>
            </Text>
          ) : null}
        </View>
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
