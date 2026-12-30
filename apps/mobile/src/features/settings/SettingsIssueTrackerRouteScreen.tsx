import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { IssueTrackerAccounts } from "./components/IssueTrackerList";
import { useAtomValue } from "@effect/atom-react";
import type { StaticScreenProps } from "@react-navigation/native";
import {
  hasIssueTrackerTeams,
  issueTrackerBindings,
  issueTrackerSummary,
} from "@supaterm/client-runtime/state/issue-trackers";
import { configuredSecretSources } from "@supaterm/client-runtime/secret-request";
import { AuthProvidersManageScope, AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../state/environments";
import { issueTrackerEnvironment } from "../../state/issueTrackers";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import {
  IssueTrackerCredentialForm,
  IssueTrackerProjectRows,
} from "./components/IssueTrackerSection";
import { SettingsNote } from "./components/SettingsNote";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import type { SettingsTarget } from "./settings-environment-filter";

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
  <SettingsNote>
    <T>Connect this environment to change its settings.</T>
  </SettingsNote>
);

export function SettingsIssueTrackerRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly tracker: string;
  readonly accountId?: string;
}>) {
  const messages = useMessages();
  const gt = useGT();
  const { environmentId } = route.params;
  const { environment, canWrite } = useDetailEnvironment(environmentId);
  const query = useEnvironmentQuery(
    issueTrackerEnvironment.connections({ environmentId, input: {} }),
  );
  const canEdit = useAtomValue(issueTrackerEnvironment.connect.permissionAtom(environmentId));
  const tracker = [...(query.data?.trackers ?? []), ...(query.data?.accounts ?? [])].find(
    (entry) => entry.tracker === route.params.tracker && entry.accountId === route.params.accountId,
  );
  const canUseReferences = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const sources =
    canUseReferences &&
    environment?.serverConfig.environment.capabilities.issueTrackerSecretReferences === true
      ? configuredSecretSources(environment.serverConfig.settings.secretProviders, messages)
      : [];
  const disabled = !canWrite || !canEdit;
  const usable = tracker?.connected === true && tracker.account !== null;
  const canAddAccount =
    tracker !== undefined &&
    route.params.accountId === undefined &&
    (tracker.connected ||
      (query.data?.accounts ?? []).some((account) => account.tracker === tracker.tracker)) &&
    environment?.serverConfig.environment.capabilities.issueTrackerAccounts === true;
  return (
    <DetailPage title={tracker?.displayName ?? gt`Issue tracker`}>
      {!environment || !tracker ? (
        <Unavailable />
      ) : (
        <>
          <View className="gap-2">
            <SettingsSection title={tracker.credential.label}>
              <IssueTrackerCredentialForm
                key={JSON.stringify([
                  environmentId,
                  tracker.accountId,
                  tracker.connected,
                  tracker.secretReference,
                ])}
                sources={sources}
                environments={[
                  {
                    environmentId,
                    label: environment.label,
                    machine: resolveEnvironmentMachineKind(environment.serverConfig),
                    online: true,
                  },
                ]}
                tracker={tracker}
                disabled={disabled}
              />
            </SettingsSection>
            <SettingsNote selectable tone={tracker.connected && !usable ? "danger" : "muted"}>
              {issueTrackerSummary(tracker, issueTrackerBindings(query.data), messages)}
            </SettingsNote>
          </View>
          {usable && hasIssueTrackerTeams(tracker, issueTrackerBindings(query.data)) ? (
            <SettingsSection
              title={gt`Projects`}
              footer={gt`Pick one or more ${{ tracker: tracker.displayName }} ${{ scopes: `${tracker.scopeNoun}s` }} for each project. Their issues list beside the repository's own, and agents file new issues in the first one unless asked for another.`}
            >
              <IssueTrackerProjectRows
                environmentId={environmentId}
                tracker={tracker}
                bindings={issueTrackerBindings(query.data)}
                refreshing={query.isPending}
                refreshFailed={query.error !== null}
                disabled={disabled}
              />
            </SettingsSection>
          ) : null}
          {route.params.accountId === undefined ? (
            <IssueTrackerAccounts
              environmentId={environmentId}
              accounts={(query.data?.accounts ?? []).filter(
                (account) => account.tracker === tracker.tracker,
              )}
            />
          ) : null}
          {canAddAccount ? (
            <SettingsSection
              title={gt`Another account`}
              footer={gt`Connect a second ${{ tracker: tracker.displayName }} workspace or user.`}
            >
              <IssueTrackerCredentialForm
                sources={sources}
                environments={[
                  {
                    environmentId,
                    label: environment.label,
                    machine: resolveEnvironmentMachineKind(environment.serverConfig),
                    online: true,
                  },
                ]}
                tracker={tracker}
                disabled={disabled}
                addAccount
              />
            </SettingsSection>
          ) : null}
        </>
      )}
    </DetailPage>
  );
}
