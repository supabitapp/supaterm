import { useAtomValue } from "@effect/atom-react";
import type { StaticScreenProps } from "@react-navigation/native";
import {
  sourceControlClients,
  sourceControlProviderName,
} from "@supaterm/client-runtime/source-control-clients";
import {
  hasSourceControlHostSettings,
  sourceControlItemStatus,
} from "@supaterm/client-runtime/source-control-hosts";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { isManagedSettingPath } from "@supaterm/contracts/managedPolicy";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import type { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { MatrixListRow } from "./components/EnvironmentMatrix";
import { IssueTrackerOverview } from "./components/IssueTrackerList";
import { SourceControlAccountSections } from "./components/SourceControlAccounts";
import {
  SourceControlCredentialSheet,
  SourceControlCredentialsSection,
} from "./components/SourceControlCredentials";
import { SourceControlHostSections } from "./components/SourceControlProviderList";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsIssueTrackerRouteScreen } from "./SettingsIssueTrackerRouteScreen";
import { type SettingsTarget, useSettingsEnvironmentFilter } from "./settings-environment-filter";

/** The environment a detail page edits, once it is connected, and whether this session may. */
function useDetailEnvironment(environmentId: EnvironmentId) {
  const { environments } = useEnvironments();
  const environment = environments.find(
    (entry): entry is SettingsTarget =>
      entry.environmentId === environmentId &&
      entry.connection.phase === "connected" &&
      entry.serverConfig !== null,
  );
  const writable = useEnvironmentsWithScope(
    environment ? [environment] : [],
    AuthSettingsWriteScope,
  );
  return { environment, canWrite: writable.has(environmentId) };
}

function DetailPage(props: { readonly title: string; readonly children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <SettingsScreen title={props.title}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {props.children}
      </ScrollView>
    </SettingsScreen>
  );
}

const Unavailable = () => (
  <Text className="px-2 text-base text-foreground-muted">
    <T>Connect this environment to change its settings.</T>
  </Text>
);

/** One forge on one environment: how it is doing, its credentials and its logins. */
function SourceControlProviderSettings(props: {
  readonly environmentId: EnvironmentId;
  readonly kind: SourceControlProviderKind;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, kind } = props;
  const { environment, canWrite } = useDetailEnvironment(environmentId);
  const definition = sourceControlClients.find(kind);
  const discovery = useEnvironmentQuery(
    sourceControlEnvironment.discovery({ environmentId, input: {} }),
  );
  const canUpdate = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const item = discovery.data?.sourceControlProviders.find((entry) => entry.kind === kind);
  const credentials = definition?.credentials;
  const disabled = !canWrite || !canUpdate;
  const policy = environment?.serverConfig.managedPolicy;
  const status =
    item && environment
      ? sourceControlItemStatus(item, environment.serverConfig.settings, messages)
      : undefined;
  // Keeps the environment it opened with, so a dropped connection keeps what was typed.
  const [form, setForm] = useState<{
    readonly credentialId: string | null;
    readonly environment: SettingsTarget;
  } | null>(null);
  const sheet =
    form === null || !definition ? null : (
      <SourceControlCredentialSheet
        key={`credential:${form.credentialId ?? "add"}`}
        environment={environment ?? form.environment}
        definition={definition}
        credentialId={form.credentialId}
        onSaved={discovery.refresh}
        onClose={() => setForm(null)}
      />
    );
  if (!environment || !definition) {
    return (
      <>
        <Unavailable key="unavailable" />
        {sheet}
      </>
    );
  }
  return (
    <>
      {status === undefined ? null : status.details === null ? (
        <Text className="px-2 text-sm text-foreground-muted">{status.line}</Text>
      ) : (
        <SettingsSection>
          <MatrixListRow
            oneLine
            title={status.line}
            chevron
            onPress={() => Dialog.alert(sourceControlProviderName(kind), status.details ?? "")}
          />
        </SettingsSection>
      )}
      {credentials || definition.settings ? (
        <SourceControlCredentialsSection
          environment={environment}
          definition={definition}
          title={credentials ? gt`Tokens` : gt`Credentials`}
          disabled={disabled}
          onOpen={(credentialId) => setForm({ credentialId, environment })}
        />
      ) : null}
      {credentials && item?.status === "available" ? (
        <SourceControlAccountSections
          environment={environment}
          definition={definition}
          credentials={credentials}
          auth={item.auth}
          scanning={discovery.isPending}
          managed={
            isManagedSettingPath(policy, "sourceControlHosts")
              ? gt`Managed by ${{ organization: policy?.organization }}.`
              : undefined
          }
          disabled={disabled}
          onScan={discovery.refresh}
        />
      ) : null}
      {sheet}
    </>
  );
}

/** One forge for everything the Settings filter selects. */
export function SettingsSourceControlHostRouteScreen({
  route,
}: StaticScreenProps<{ readonly kind: SourceControlProviderKind }>) {
  const { kind } = route.params;
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const [first, ...others] = selectedTargets;
  // Stays while its connection drops, which leaves nothing selected, so an open form keeps its text.
  const [only, setOnly] = useState(first?.environmentId);
  const next = others.length === 0 ? first?.environmentId : undefined;
  if (first !== undefined && next !== only) setOnly(next);
  const settingsOf = hasSourceControlHostSettings(kind) ? only : undefined;
  return (
    <DetailPage title={sourceControlProviderName(kind)}>
      {first !== undefined ? (
        <SourceControlHostSections kind={kind} environments={selectedTargets} />
      ) : settingsOf === undefined ? (
        <Unavailable />
      ) : null}
      {settingsOf === undefined ? null : (
        <SourceControlProviderSettings key={settingsOf} environmentId={settingsOf} kind={kind} />
      )}
    </DetailPage>
  );
}

export function SettingsSourceControlProviderRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly kind: SourceControlProviderKind;
}>) {
  const { environmentId, kind } = route.params;
  return (
    <DetailPage title={sourceControlProviderName(kind)}>
      <SourceControlProviderSettings environmentId={environmentId} kind={kind} />
    </DetailPage>
  );
}

export function SettingsIssueTrackerOverviewRouteScreen({
  route,
}: StaticScreenProps<{ readonly tracker: string; readonly name: string }>) {
  const { tracker, name } = route.params;
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const [only, ...others] = selectedTargets;
  if (only && others.length === 0)
    return (
      <SettingsIssueTrackerRouteScreen
        key={only.environmentId}
        route={{ params: { environmentId: only.environmentId, tracker } }}
      />
    );
  return (
    <DetailPage title={name}>
      {only ? (
        <IssueTrackerOverview tracker={tracker} environments={selectedTargets} />
      ) : (
        <Unavailable />
      )}
    </DetailPage>
  );
}
