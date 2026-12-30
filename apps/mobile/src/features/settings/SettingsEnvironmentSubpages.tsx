import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  connectionListStatus,
  type EnvironmentPresentation,
} from "@supaterm/client-runtime/connection";
import { linkedEnvironmentsUnavailable } from "@supaterm/client-runtime/link-request";
import { AuthAccessReadScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentServerConfig } from "../../state/entities";
import { linkDraftAtom } from "../../state/linkDraft";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { useConnectionDiagnosis } from "../connection/ConnectionDiagnosisDetails";
import { LinkedEnvironmentsList } from "../connection/LinkedEnvironmentsList";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { useEnvironmentActions } from "./environmentActions";

type EnvironmentProps = StaticScreenProps<{ readonly environmentId: EnvironmentId }>;

function Page(props: {
  readonly title: string;
  readonly subtitle?: string;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <SettingsScreen title={props.title} subtitle={props.subtitle}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {props.children}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

export function SettingsLinkedEnvironmentsRouteScreen({ route }: EnvironmentProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId } = route.params;
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  const unavailable = linkedEnvironmentsUnavailable(
    {
      saved: presentation !== null,
      connected: presentation?.connection.phase === "connected",
      canRead: useEnvironmentScope(environmentId, AuthAccessReadScope),
      config: useEnvironmentServerConfig(environmentId),
    },
    useMessages(),
  );
  if (presentation === null || unavailable !== null) {
    return (
      <Page title={gt`Linked environments`}>
        <Text className="px-2 text-base text-foreground-muted">{unavailable}</Text>
      </Page>
    );
  }
  return (
    <SettingsScreen title={gt`Linked environments`} subtitle={presentation.entry.target.label}>
      <LinkedEnvironmentsList
        environmentId={environmentId}
        environmentLabel={presentation.entry.target.label}
        onLink={(draft) => {
          if (draft !== null) appAtomRegistry.set(linkDraftAtom(environmentId), draft);
          navigation.navigate("SettingsLinkEnvironment", { environmentId });
        }}
      />
    </SettingsScreen>
  );
}

export function SettingsEnvironmentDiagnosisRouteScreen({ route }: EnvironmentProps) {
  const gt = useGT();
  const presentation = useAtomValue(
    environmentPresentations.presentationAtom(route.params.environmentId),
  );
  return (
    <Page title={gt`Diagnostics`} subtitle={presentation?.entry.target.label}>
      {presentation === null ? (
        <Text className="px-2 text-base text-foreground-muted">
          <T>This environment is no longer saved on this device.</T>
        </Text>
      ) : (
        <Diagnosis presentation={presentation} />
      )}
    </Page>
  );
}

function Diagnosis({ presentation }: { readonly presentation: EnvironmentPresentation }) {
  const gt = useGT();
  const m = useMessages();
  const { run } = useEnvironmentActions();
  const [expanded, setExpanded] = useState(false);
  const { environmentId, label } = presentation.entry.target;
  const { diagnosis } = useConnectionDiagnosis(environmentId, presentation);
  if (diagnosis === null) {
    return (
      <Text className="px-2 text-base text-foreground-muted">
        {connectionListStatus(presentation.connection, presentation.entry.enabled, m)}
      </Text>
    );
  }
  const hopStatus = {
    ok: { icon: "checkmark.circle", detail: gt({ context: "a connection step" })`Works` },
    unchecked: { icon: "minus", detail: gt`Not checked` },
    failed: {
      icon: "xmark.circle",
      detail: gt({ context: "a connection step" })`Failed`,
      detailTone: "danger",
    },
    offline: { icon: "icloud.slash", detail: gt({ context: "connection status" })`Offline` },
    unreachable: { icon: "icloud.slash", detail: gt`Unreachable` },
  } as const;
  return (
    <>
      <Text
        textRole={diagnosis.isError ? "title" : "body"}
        className={diagnosis.isError ? "px-2 font-supaterm-bold" : "px-2 text-foreground-muted"}
      >
        {diagnosis.headline}
      </Text>
      <SettingsSection separated separatorInset="text">
        {diagnosis.hops.map(({ hop, label, result }) => {
          const status =
            result === "failed" && !diagnosis.isError
              ? hop === "device"
                ? "offline"
                : "unreachable"
              : result;
          return <ListRowLayout key={hop} label={label} {...hopStatus[status]} />;
        })}
      </SettingsSection>
      <View className="gap-3 px-2">
        <Text accessibilityRole="header" textRole="headline" className="font-supaterm-medium">
          {gt`What to try`}
        </Text>
        {diagnosis.steps.map((step, index) => (
          <View key={step} className="flex-row gap-3">
            <Text textRole="body" className="tabular-nums text-foreground-muted">
              {index + 1}.
            </Text>
            <Text textRole="body" className="flex-1">
              {step}
            </Text>
          </View>
        ))}
      </View>
      <Button
        fullWidth
        tone={diagnosis.isError ? "contrast" : "secondary"}
        icon="arrow.clockwise"
        label={diagnosis.isError ? gt`Try now` : gt`Reconnect`}
        onPress={() => run("reconnect", environmentId)}
      />
      <SettingsSection separated separatorInset="text">
        <ListActionRow
          icon="stethoscope"
          label={gt({ context: "facts about a failed connection" })`Details`}
          expanded={expanded}
          onPress={() => setExpanded(!expanded)}
        />
        {expanded ? (
          <Text selectable className="p-4 font-mono text-xs text-foreground-secondary">
            {diagnosis.facts.map(([name, value]) => `${name}: ${value}`).join("\n")}
          </Text>
        ) : null}
        <ListActionRow
          icon="doc.on.doc"
          label={gt`Copy diagnostics`}
          onPress={() => run("copy-diagnostics", environmentId, { diagnosis, label })}
        />
      </SettingsSection>
    </>
  );
}
