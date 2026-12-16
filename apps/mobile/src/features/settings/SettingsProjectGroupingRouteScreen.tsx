import { THREAD_GROUPING_OPTIONS } from "@supaterm/client-runtime/state/thread-grouping";
import { useMobileThreadGrouping } from "../../state/thread-grouping";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  isManagedSettingPath,
  type SidebarProjectGroupingMode,
} from "@supaterm/contracts";
import { AsyncResult } from "effect/reactivity";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SettingsScreen } from "./components/SettingsScreen";
import {
  mobileProjectGroupingModePatch,
  resolveMobileProjectGroupingSettings,
} from "../../state/project-grouping";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { AppText as Text } from "../../components/ui/AppText";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { NewThreadSettingsSection } from "./ThreadSettingsSections";
import { LanguageSettingsSection } from "./SettingsLanguageRouteScreen";
import { SettingsSubpagesSection, useSettingsSubpages } from "./settings-subpages";
import { msg, useGT, useMessages } from "gt-react-native";

const GROUPING_OPTIONS: ReadonlyArray<{
  readonly mode: SidebarProjectGroupingMode;
  readonly label: string;
  readonly description: string;
}> = [
  {
    mode: "repository",
    label: msg("Group by repository"),
    description: msg("Matching repositories appear as one project."),
  },
  {
    mode: "repository_path",
    label: msg("Group by repository path"),
    description: msg("Keep monorepo paths separate."),
  },
  {
    mode: "separate",
    label: msg("Keep separate"),
    description: msg("Show every workspace as its own project."),
  },
];

export function SettingsProjectGroupingRouteScreen() {
  const m = useMessages();
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const subpages = useSettingsSubpages();
  const { grouping, setGrouping, loaded } = useMobileThreadGrouping();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const selectedMode = AsyncResult.isSuccess(preferencesResult)
    ? resolveMobileProjectGroupingSettings(preferencesResult.value).sidebarProjectGroupingMode
    : null;

  return (
    <SettingsScreen title={gt`General`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSubpagesSection rows={subpages.general} />
        <LanguageSettingsSection />
        <SettingsSection title={gt`Thread grouping`}>
          {THREAD_GROUPING_OPTIONS.map((option, index) => (
            <SettingsChoiceRow
              key={option.value}
              label={m(option.label)}
              selected={grouping === option.value}
              separated={index > 0}
              disabled={!loaded}
              onPress={() => setGrouping(option.value)}
            />
          ))}
        </SettingsSection>
        <SettingsSection title={gt`Project grouping`}>
          {GROUPING_OPTIONS.map((option, index) => (
            <SettingsChoiceRow
              key={option.mode}
              label={m(option.label)}
              description={m(option.description)}
              selected={selectedMode === option.mode}
              separated={index > 0}
              disabled={!preferencesReady}
              onPress={() => {
                void savePreferences(mobileProjectGroupingModePatch(option.mode));
              }}
            />
          ))}
        </SettingsSection>
        <NewThreadSettingsSection />
        <ThreadGroupsBetaSection />
      </ScrollView>
    </SettingsScreen>
  );
}

/** One switch per connected machine that offers the beta, since each machine's own setting decides. */
function ThreadGroupsBetaSection() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const supported = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.capabilities.threadGroups === true,
  );
  const writable = useEnvironmentsWithScope(supported, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "threadGroupsEnabled beta update",
    reportFailure: true,
  });
  if (supported.length === 0) return null;
  return (
    <View className="gap-3">
      <SettingsSection title={gt`Beta: ${{ feature: gt`Thread groups` }}`}>
        {supported.map((environment) => {
          const policy = environment.serverConfig?.managedPolicy;
          const managed = isManagedSettingPath(policy, "threadGroupsEnabled");
          return (
            <SettingsSwitchRow
              key={environment.environmentId}
              icon="square.grid.2x2"
              label={environment.label}
              {...(managed
                ? {
                    subtitle: gt`Managed by ${{ organization: policy?.organization }}.`,
                  }
                : {})}
              value={environment.serverConfig?.settings.threadGroupsEnabled === true}
              disabled={managed || !writable.has(environment.environmentId)}
              onValueChange={(value) =>
                void updateSettings({
                  environmentId: environment.environmentId,
                  input: { patch: { threadGroupsEnabled: value } },
                })
              }
            />
          );
        })}
      </SettingsSection>
      <Text className="px-4 text-sm text-foreground-muted">
        {Platform.OS === "ios"
          ? gt`Keep a machine's related threads together in the thread list, with threads from other projects and machines. Its agents can read and change groups. Turn it on for each machine. Long-press a thread and choose More → Add to group, or More → Group if already grouped. Forks and agent-started threads join automatically. Subagents stay separate.`
          : gt`Keep a machine's related threads together in the thread list, with threads from other projects and machines. Its agents can read and change groups. Turn it on for each machine. Long-press a thread and, under More (then Organize if shown), choose Add to group or Move to group. Forks and agent-started threads join automatically. Subagents stay separate.`}
      </Text>
    </View>
  );
}
