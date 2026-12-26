import { useAtomValue } from "@effect/atom-react";
import {
  AVAILABLE_CONNECTION_STATE,
  type ConnectionDiagnosis,
  connectionDiagnosisText,
  connectionRouteKind,
  presentConnectionDiagnosis,
  type EnvironmentPresentation,
  usableRoutes,
} from "@supaterm/client-runtime/connection";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import Constants from "expo-constants";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { environmentCatalog } from "../../connection/catalog";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { T, useGT, useMessages } from "gt-react-native";

const HOP_MARK = { ok: "✓", failed: "✕", unchecked: "–" } as const;

/** Same model as the web Settings row; null while connected, off, or not failed. */
export function useConnectionDiagnosis(
  environmentId: EnvironmentId,
  presentation: EnvironmentPresentation | null,
) {
  const messages = useMessages();
  const state = AsyncResult.getOrElse(
    useAtomValue(environmentCatalog.stateAtom(environmentId)),
    () => AVAILABLE_CONNECTION_STATE,
  );
  if (presentation === null || !presentation.entry.enabled) return { diagnosis: null, state };
  const phase = presentation.connection.phase;
  if (phase === "connected" || phase === "unsupported") return { diagnosis: null, state };
  const routes = usableRoutes(presentation.entry);
  const relayOnly =
    routes.length === 1 && routes.some((route) => connectionRouteKind(route) === "relay");
  const diagnosis = presentConnectionDiagnosis(
    {
      hostLabel: presentation.entry.target.label,
      state,
      via: relayOnly ? "relay" : "direct",
      clientVersion: Constants.expoConfig?.version,
      serverVersion: presentation.serverConfig?.environment.serverVersion,
    },
    messages,
  );
  return { diagnosis, state };
}

export function ConnectionDiagnosisDetails(props: {
  readonly hostLabel: string;
  readonly diagnosis: ConnectionDiagnosis;
}) {
  const gt = useGT();
  const { diagnosis } = props;
  return (
    <View className="gap-3">
      {!diagnosis.isError ? (
        <Text className="text-sm text-foreground">{diagnosis.headline}</Text>
      ) : null}
      <View className="gap-0.5">
        {diagnosis.hops.map((hop) => (
          <Text
            key={hop.hop}
            className={cn(
              "text-sm",
              diagnosis.isError && hop.result === "failed"
                ? "text-danger-foreground"
                : "text-foreground-muted",
            )}
          >
            {`${HOP_MARK[hop.result]}  ${hop.label}${
              hop.result === "failed"
                ? ` · ${gt({ context: "connection check result" })`Failed`}`
                : hop.result === "unchecked"
                  ? ` · ${gt({ context: "connection check result" })`Not checked`}`
                  : ""
            }`}
          </Text>
        ))}
      </View>
      <View className="gap-0.5">
        <Text className="text-sm font-supaterm-bold text-foreground">
          <T>What to try</T>
        </Text>
        {diagnosis.steps.map((step, index) => (
          <Text key={step} className="text-sm text-foreground-muted">
            {`${index + 1}. ${step}`}
          </Text>
        ))}
      </View>
      <Text selectable className="font-mono text-xs text-foreground-muted">
        {diagnosis.facts.map(([label, value]) => `${label}: ${value}`).join("\n")}
      </Text>
      <Button
        label={gt`Copy diagnostics`}
        icon="doc.on.doc"
        onPress={() => {
          copyTextWithHaptic(connectionDiagnosisText(props.hostLabel, diagnosis), {
            target: "connection-diagnostics",
          });
        }}
      />
    </View>
  );
}
