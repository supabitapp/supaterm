import {
  backgroundCompactionDescription,
  managedCapabilityDenial,
} from "@supaterm/client-runtime/contract-labels";
import { firstManagedDenial } from "@supaterm/client-runtime/managed-policy";
import { OrchestrationSkillsSection } from "./components/OrchestrationSkillsSection";
import { ThreadBehaviorSettingsRows } from "./ThreadSettingsSections";
import { AUTO_MARK_DONE_KEYS } from "./autoMarkDoneSettingsSync";
import { useNavigation } from "@react-navigation/native";
import { SettingsRow } from "./components/SettingsRow";
import { AuthSettingsWriteScope, codexMcpToolApprovalKey } from "@supaterm/contracts";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import {
  IDLE_COMPACTION_MODES,
  type ResponseStreamingMode,
  type ServerSettings,
  type ServerSettingsPatch,
  type ThreadEnvMode,
  type WorktreeSubmodules,
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
  type ProjectScopedServerSettingKey,
} from "@supaterm/contracts";
import { useRef, useState } from "react";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  RUNTIME_MODE_CHOICES,
  withManagedRuntimeModeLimits,
} from "../threads/thread-settings-options";
import { SettingsScreen } from "./components/SettingsScreen";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { BranchNamingSettings } from "./components/BranchNamingSettings";
import { ThreadTitleInstructionsSettings } from "./components/ThreadTitleInstructionsSettings";
import { DatabaseStorageNotice } from "./components/DatabaseStorageNotice";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SymbolView } from "../../components/ui/AppSymbol";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { IssueTrackerSection } from "./components/IssueTrackerSection";
import { SettingsProjectOverridesSection } from "./components/SettingsProjectOverridesSection";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { useSettingsWriter } from "./useSettingsWriter";
import {
  managedSettingReason,
  planMobileScopedSettingsClear,
  planMobileScopedSettingsPatch,
  resolveMobileSettingsTargets,
  uniformMobileSetting,
  type ScopedMobileSettingsTarget,
} from "./settings-scoped-server";
import { msg, T, useGT, useMessages, Var, type Msg } from "gt-react-native";
import {
  SUPATERM_TOOLS_TITLE,
  alwaysAllowedCount,
  projectToolApprovals,
  revokeToolApprovalWrites,
} from "@supaterm/client-runtime/state/shared-settings";

type SettingsPage = "threads" | "source-control" | "worktrees" | "maintenance";

const PAGE_TITLES: Record<SettingsPage, string | Msg> = {
  threads: msg({ context: "settings page title" })`Threads`,
  "source-control": msg("Source control & issues"),
  worktrees: msg("Worktrees"),
  maintenance: msg("Maintenance"),
};

const PAGE_PROJECT_KEYS: Record<SettingsPage, readonly ProjectScopedServerSettingKey[]> = {
  threads: [
    "defaultThreadEnvMode",
    "defaultRuntimeMode",
    "responseStreamingMode",
    "enableAgentBrowserAccess",
    "threadTitleInstructions",
    ...AUTO_MARK_DONE_KEYS,
  ],
  "source-control": ["defaultAutoPull", "removeAgentCreditsOnMerge"],
  worktrees: [
    "newWorktreesStartFromOrigin",
    "worktreeSubmodules",
    "branchNamingMode",
    "branchNamePrefix",
    "branchNamePrefixFromRepository",
    "branchNameInstructions",
  ],
  maintenance: ["continueThreadsAfterServerUpdate"],
};

const SUBMODULE_CHOICES: ReadonlyArray<{
  readonly mode: WorktreeSubmodules | null;
  readonly label: string | Msg;
  readonly description: string;
}> = [
  {
    mode: null,
    label: msg({ context: "use the inherited value" })`Inherit`,
    description: msg("Use the repository's supaterm.json, or initialize recursively."),
  },
  {
    mode: "recursive",
    label: msg({ context: "initialize submodules recursively" })`Recursive`,
    description: msg("Initialize nested submodules too."),
  },
  {
    mode: "top-level",
    label: msg("Top level only"),
    description: msg("Skip submodules declared inside other submodules."),
  },
  {
    mode: "none",
    label: msg({ context: "do not initialize submodules" })`Skip`,
    description: msg("Leave submodules empty for a setup script."),
  },
];

const WORKSPACE_CHOICES: ReadonlyArray<{
  readonly mode: ThreadEnvMode | null;
  readonly label: string | Msg;
  readonly description: string;
}> = [
  {
    mode: null,
    label: msg({ context: "use the inherited value" })`Inherit`,
    description: msg("Use the repository's supaterm.json, or the current checkout."),
  },
  {
    mode: "local",
    label: msg("Current checkout"),
    description: msg("Start new threads in the existing workspace."),
  },
  {
    mode: "worktree",
    label: msg("New worktree"),
    description: msg("Give each new thread a separate checkout."),
  },
];

const STREAMING_CHOICES: ReadonlyArray<{
  readonly mode: ResponseStreamingMode;
  readonly label: string;
  readonly description: string;
}> = [
  {
    mode: "turn",
    label: msg("After the turn"),
    description: msg("Show the answer when the agent finishes."),
  },
  {
    mode: "paragraph",
    label: msg("Finished paragraphs"),
    description: msg("Show each paragraph or code block as it completes."),
  },
];

export function SettingsThreadsRouteScreen() {
  return <ServerSettingsDetail page="threads" />;
}

export function SettingsEnvironmentSourceControlRouteScreen() {
  return <ServerSettingsDetail page="source-control" />;
}

export function SettingsWorktreesRouteScreen() {
  return <ServerSettingsDetail page="worktrees" />;
}

export function SettingsEnvironmentMaintenanceRouteScreen() {
  return <ServerSettingsDetail page="maintenance" />;
}

function ServerSettingsDetail(props: { readonly page: SettingsPage }) {
  const gt = useGT();
  const m = useMessages();
  const environmentMenu = useSettingsEnvironmentMenu();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { selectedTargets, scopeConfigPending, projectGroups, selectedProjectKey } =
    useSettingsEnvironmentFilter();
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const writableEnvironments = useEnvironmentsWithScope(selectedTargets, AuthSettingsWriteScope);
  const projectSelected = selectedProjectKey !== null;
  const targets = resolveMobileSettingsTargets(
    selectedTargets,
    projectSelected ? (selectedProject?.members.map((member) => member.project) ?? []) : null,
  );
  const [pendingWrites, setPendingWrites] = useState(0);
  const writeInFlight = useRef(false);

  const queuedPatch = useRef<{ key: string; patch: ServerSettingsPatch } | null>(null);
  const targetsKey = targets
    .map((target) => `${target.environment.environmentId}:${target.projectId}`)
    .join(",");
  const [pendingTargets, setPendingTargets] = useState<
    readonly ScopedMobileSettingsTarget[] | null
  >(null);
  const canWriteSettings =
    targets.length > 0 &&
    targets.every((target) => writableEnvironments.has(target.environment.environmentId));
  const displayTargets = pendingWrites > 0 && pendingTargets !== null ? pendingTargets : targets;
  const hasConnectedSelection = targets.length > 0;
  const reference = displayTargets[0] ?? null;
  const uniform = <K extends keyof ServerSettings>(key: K) =>
    uniformMobileSetting(displayTargets, key);
  // `uniform` folds a real null into "mixed"; nullable keys need the distinction.
  const isMixed = (key: keyof ServerSettings) =>
    reference === null ||
    displayTargets.some((entry) => entry.settings[key] !== reference.settings[key]);
  const writeSettings = useSettingsWriter();
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const rememberedApprovals =
    props.page === "threads" ? projectToolApprovals(targets, projectGroups) : [];
  const write = (patch: ServerSettingsPatch) => {
    if (writeInFlight.current) {
      const queued = queuedPatch.current;
      queuedPatch.current = {
        key: targetsKey,
        patch: queued?.key === targetsKey ? { ...queued.patch, ...patch } : patch,
      };
      return;
    }
    if (
      !hasConnectedSelection ||
      !targets.every((target) =>
        readEnvironmentScope(target.environment.environmentId, AuthSettingsWriteScope),
      )
    )
      return;
    const writes = planMobileScopedSettingsPatch(targets, projectSelected, patch);
    if (writes.length === 0) return;
    writeInFlight.current = true;
    setPendingTargets(targets);
    setPendingWrites((count) => count + 1);
    void writeSettings(targets, writes).finally(() => {
      writeInFlight.current = false;
      setPendingTargets(null);
      setPendingWrites((count) => count - 1);
      const queued = queuedPatch.current;
      queuedPatch.current = null;

      if (queued?.key === targetsKey) write({ ...patch, ...queued.patch });
    });
  };
  const clearProjectOverrides = () => {
    if (
      writeInFlight.current ||
      !targets.every((target) =>
        readEnvironmentScope(target.environment.environmentId, AuthSettingsWriteScope),
      )
    )
      return;
    const writes = planMobileScopedSettingsClear(targets, PAGE_PROJECT_KEYS[props.page]);
    if (writes.length === 0) return;
    writeInFlight.current = true;
    setPendingTargets(targets);
    setPendingWrites((count) => count + 1);
    void writeSettings(targets, writes).finally(() => {
      writeInFlight.current = false;

      queuedPatch.current = null;
      setPendingTargets(null);
      setPendingWrites((count) => count - 1);
    });
  };
  const disabled = !canWriteSettings || pendingWrites > 0 || !hasConnectedSelection;
  const managed = (...keys: string[]) => managedSettingReason(targets, keys, m);
  // A locked row keeps its explanation and says who manages it.
  const managedSubtitle = (key: string, subtitle: string, reason = managed(key)) =>
    reason === undefined ? subtitle : gt`${{ subtitle }} ${{ reason }}`;
  // Links bring people in from outside, through the relay, so a policy against either turns them off.
  // Turning them off still works under that policy.
  const shareLinksDenial =
    uniform("guestSharingEnabled") === true
      ? undefined
      : firstManagedDenial(
          targets.map((target) => target.environment.serverConfig.managedPolicy),
          (policy) =>
            managedCapabilityDenial(policy, "remoteClients", m) ??
            managedCapabilityDenial(policy, "relay", m),
        );
  const runtimeModeChoices = withManagedRuntimeModeLimits(
    RUNTIME_MODE_CHOICES,
    targets.map((target) => target.environment.serverConfig.managedPolicy),
    m,
  );
  const idleCompactionLabels = {
    onReturn: gt`When you return`,
    beforeCacheExpires: gt`Before the cache expires (beta)`,
    off: gt`Never`,
  };
  const disabledFor = (key: string) =>
    disabled ||
    managed(key) !== undefined ||
    (projectSelected &&
      !PROJECT_SCOPED_SERVER_SETTING_KEYS.includes(
        key as (typeof PROJECT_SCOPED_SERVER_SETTING_KEYS)[number],
      ));

  return (
    <SettingsScreen title={m(PAGE_TITLES[props.page])} menus={[environmentMenu]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {!hasConnectedSelection || reference === null ? (
          <Text className="px-2 text-base text-foreground-muted">
            {scopeConfigPending
              ? gt`Loading…`
              : projectSelected
                ? gt`Select a project with a checkout on a connected environment.`
                : gt`Use the filter above to select a connected environment.`}
          </Text>
        ) : (
          <>
            <ManagedPolicyNotice targets={targets} />
            {projectSelected ? (
              <SettingsProjectOverridesSection
                projectLabel={selectedProject?.label ?? gt`Unavailable project`}
                hasOverrides={targets.some((target) =>
                  PAGE_PROJECT_KEYS[props.page].some((key) => target.sources[key] === "project"),
                )}
                pending={pendingWrites > 0}
                disabled={!canWriteSettings}
                onClear={clearProjectOverrides}
              />
            ) : null}
            {props.page === "threads" ? (
              <>
                <SettingsSection
                  title={gt`Default workspace`}
                  footer={managed("defaultThreadEnvMode")}
                  trailing={
                    pendingWrites === 0 && isMixed("defaultThreadEnvMode") ? (
                      <MixedValuesLabel projectSelected={projectSelected} />
                    ) : null
                  }
                >
                  {WORKSPACE_CHOICES.flatMap((choice) =>
                    choice.mode !== null || !projectSelected ? [choice] : [],
                  ).map((choice, index) => (
                    <SettingsChoiceRow
                      key={choice.mode ?? "inherit"}
                      label={m(choice.label)}
                      description={m(choice.description)}
                      selected={
                        !isMixed("defaultThreadEnvMode") &&
                        uniform("defaultThreadEnvMode") === choice.mode
                      }
                      separated={index > 0}
                      disabled={disabledFor("defaultThreadEnvMode")}
                      onPress={() => write({ defaultThreadEnvMode: choice.mode })}
                    />
                  ))}
                </SettingsSection>
                <SettingsSection
                  title={gt`Default permissions`}
                  footer={managed("defaultRuntimeMode")}
                  trailing={
                    pendingWrites === 0 && uniform("defaultRuntimeMode") === null ? (
                      <MixedValuesLabel projectSelected={projectSelected} />
                    ) : null
                  }
                >
                  {runtimeModeChoices.map((choice, index) => (
                    <SettingsChoiceRow
                      key={choice.mode}
                      label={m(choice.label)}
                      description={choice.disabledReason ?? m(choice.description)}
                      selected={uniform("defaultRuntimeMode") === choice.mode}
                      separated={index > 0}
                      disabled={
                        disabledFor("defaultRuntimeMode") || choice.disabledReason !== undefined
                      }
                      onPress={() => write({ defaultRuntimeMode: choice.mode })}
                    />
                  ))}
                </SettingsSection>
                <ThreadTitleInstructionsSettings
                  key={targetsKey}
                  instructions={uniform("threadTitleInstructions")}
                  disabled={disabledFor("threadTitleInstructions")}
                  onChange={write}
                />
                <SettingsSection
                  title={gt`Response streaming`}
                  footer={managed("responseStreamingMode")}
                  trailing={
                    pendingWrites === 0 && uniform("responseStreamingMode") === null ? (
                      <MixedValuesLabel projectSelected={projectSelected} />
                    ) : null
                  }
                >
                  {STREAMING_CHOICES.map((choice, index) => (
                    <SettingsChoiceRow
                      key={choice.mode}
                      label={m(choice.label)}
                      description={m(choice.description)}
                      selected={uniform("responseStreamingMode") === choice.mode}
                      separated={index > 0}
                      disabled={disabledFor("responseStreamingMode")}
                      onPress={() => write({ responseStreamingMode: choice.mode })}
                    />
                  ))}
                </SettingsSection>
                <SettingsSection title={gt`Composer`}>
                  <SettingsSwitchRow
                    label={gt`Next prompt suggestions`}
                    subtitle={managedSubtitle(
                      "promptSuggestionsEnabled",
                      projectSelected
                        ? gt`Environment-wide setting. Select All projects to change it.`
                        : gt`After Claude or Codex replies, suggest what you might send next. Threads on other providers get no suggestions.`,
                    )}
                    value={uniform("promptSuggestionsEnabled")}
                    disabled={disabledFor("promptSuggestionsEnabled")}
                    onValueChange={(value) => write({ promptSuggestionsEnabled: value })}
                  />
                </SettingsSection>
                <OrchestrationSkillsSection
                  key={selectedTargets
                    .map((target) => target.environmentId)
                    .sort()
                    .join(",")}
                  environments={selectedTargets}
                />
                <SettingsSection title={gt`Preview browser`}>
                  <SettingsSwitchRow
                    label={gt`Agent browser access`}
                    subtitle={managedSubtitle(
                      "enableAgentBrowserAccess",
                      gt`Let agents use the preview browser. New Claude sessions can also access signed-in sites via Claude in Chrome.`,
                    )}
                    value={uniform("enableAgentBrowserAccess")}
                    disabled={disabledFor("enableAgentBrowserAccess")}
                    onValueChange={(value) => write({ enableAgentBrowserAccess: value })}
                  />
                </SettingsSection>
                {!projectSelected && (
                  <SettingsSection title={gt`Labs`}>
                    {displayTargets.every(
                      (target) =>
                        target.environment.serverConfig.environment.capabilities
                          .backgroundCompaction === true,
                    ) && (
                      <>
                        <SettingsSwitchRow
                          label={gt`Background compaction`}
                          subtitle={managedSubtitle(
                            "backgroundCompactionEnabled",
                            m(backgroundCompactionDescription),
                          )}
                          value={uniform("backgroundCompactionEnabled")}
                          disabled={disabledFor("backgroundCompactionEnabled")}
                          onValueChange={(value) => write({ backgroundCompactionEnabled: value })}
                        />
                        <ListRowSeparator />
                      </>
                    )}
                    {displayTargets.every(
                      (target) =>
                        target.environment.serverConfig.environment.capabilities
                          .deleteOldToolCalls === true,
                    ) && (
                      <>
                        <SettingsSwitchRow
                          label={gt`Delete old tool calls`}
                          subtitle={managedSubtitle(
                            "deleteOldToolCalls",
                            gt`Permanently delete tool calls and reasoning after a subagent is idle for 2 days or another thread for 30 days, and long tool input and output from before a compaction after 2 days. Messages and answers stay. Runs only when the database is over 1 GiB.`,
                          )}
                          value={uniform("deleteOldToolCalls")}
                          disabled={disabledFor("deleteOldToolCalls")}
                          onValueChange={(value) => write({ deleteOldToolCalls: value })}
                        />
                        <ListRowSeparator />
                      </>
                    )}
                    <SettingsSwitchRow
                      label={gt`Open on another device`}
                      subtitle={managedSubtitle(
                        "guestSharingEnabled",
                        gt`Open a thread on another device with a link that works in any browser, with no pairing. Follow it live or work with the agent from there. Turning it off pauses every link.`,
                        managed("guestSharingEnabled") ?? shareLinksDenial,
                      )}
                      value={uniform("guestSharingEnabled")}
                      disabled={
                        disabledFor("guestSharingEnabled") || shareLinksDenial !== undefined
                      }
                      onValueChange={(value) => write({ guestSharingEnabled: value })}
                    />
                    {displayTargets.every(
                      (target) =>
                        target.environment.serverConfig.environment.capabilities
                          .agentMcpServerUpdates === true,
                    ) && (
                      <>
                        <ListRowSeparator />
                        <SettingsSwitchRow
                          label={gt`MCP gateway`}
                          subtitle={managedSubtitle(
                            "mcpGatewayEnabled",
                            gt`Supaterm handles HTTP MCP sign-in. Sign in again here if you signed in elsewhere. Once Supaterm knows the tools, Claude starts command servers on first use. To start a server every session, use Settings → Tools. Changes apply when the agent restarts.`,
                          )}
                          value={uniform("mcpGatewayEnabled")}
                          disabled={disabledFor("mcpGatewayEnabled")}
                          onValueChange={(value) => write({ mcpGatewayEnabled: value })}
                        />
                      </>
                    )}
                  </SettingsSection>
                )}
                {!projectSelected && (
                  <SettingsSection
                    title={gt`Compact idle Claude threads`}
                    footer={managedSubtitle(
                      "idleCompaction",
                      gt`Choose when Claude compacts an idle thread with at least 200,000 tokens.`,
                    )}
                  >
                    {IDLE_COMPACTION_MODES.map(({ value }, index) => (
                      <SettingsChoiceRow
                        key={value}
                        label={idleCompactionLabels[value]}
                        selected={uniform("idleCompaction") === value}
                        separated={index > 0}
                        disabled={disabledFor("idleCompaction")}
                        onPress={() => write({ idleCompaction: value })}
                      />
                    ))}
                  </SettingsSection>
                )}
                <ThreadBehaviorSettingsRows
                  targets={displayTargets}
                  projectSelected={projectSelected}
                  disabled={disabled}
                  write={write}
                />
                {rememberedApprovals.length > 0 ? (
                  <SettingsSection>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: approvalsOpen }}
                      accessibilityLabel={[
                        m(SUPATERM_TOOLS_TITLE),
                        m(alwaysAllowedCount(rememberedApprovals.length)),
                      ].join(", ")}
                      className="min-h-14 flex-row items-center gap-3 px-4 py-3 active:opacity-60"
                      onPress={() => setApprovalsOpen(!approvalsOpen)}
                    >
                      <SymbolView
                        name="wrench.and.screwdriver"
                        size={22}
                        tintColorClassName="accent-icon"
                      />
                      <Text textRole="body" className="flex-1 text-foreground">
                        {m(SUPATERM_TOOLS_TITLE)}
                      </Text>
                      <Text
                        textRole="footnote"
                        className="max-w-[40%] text-right text-foreground-muted"
                      >
                        {m(alwaysAllowedCount(rememberedApprovals.length))}
                      </Text>
                      <SymbolView
                        name={approvalsOpen ? "chevron.down" : "chevron.right"}
                        size={16}
                        tintColorClassName="accent-chevron"
                      />
                    </Pressable>
                    {approvalsOpen ? (
                      <>
                        {rememberedApprovals.map((entry) => {
                          const { approval, environmentId, detail } = entry;
                          const disabled = !writableEnvironments.has(environmentId);
                          return (
                            <View
                              key={JSON.stringify([
                                environmentId,
                                codexMcpToolApprovalKey(approval),
                              ])}
                              className="min-h-16 flex-row items-center gap-2 border-t border-border-subtle ps-4 pe-1"
                            >
                              <View className="min-w-0 flex-1 gap-1 py-3">
                                <Text textRole="body" className="text-foreground">
                                  {approval.tool}
                                </Text>
                                <Text textRole="footnote" className="text-foreground-muted">
                                  {detail}
                                </Text>
                              </View>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`${gt`Revoke approval for ${{ tool: approval.tool }}`} · ${detail}`}
                                className="min-h-[48px] justify-center px-3 active:opacity-60 disabled:opacity-45"
                                disabled={disabled}
                                onPress={() =>
                                  void writeSettings(targets, revokeToolApprovalWrites([entry]))
                                }
                              >
                                <Text className="text-sm font-supaterm-medium text-primary-text">{gt`Revoke`}</Text>
                              </Pressable>
                            </View>
                          );
                        })}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt`Reset all`}
                          className="min-h-[48px] items-center justify-center border-t border-border-subtle px-4 active:opacity-60 disabled:opacity-45"
                          disabled={
                            !rememberedApprovals.every(({ environmentId }) =>
                              writableEnvironments.has(environmentId),
                            )
                          }
                          onPress={() =>
                            void writeSettings(
                              targets,
                              revokeToolApprovalWrites(rememberedApprovals),
                            )
                          }
                        >
                          <Text
                            textRole="body"
                            className="text-danger-foreground"
                          >{gt`Reset all`}</Text>
                        </Pressable>
                      </>
                    ) : null}
                  </SettingsSection>
                ) : null}
              </>
            ) : null}

            {props.page === "source-control" ? (
              <>
                <SettingsSection title={gt`Repositories`}>
                  <SettingsSwitchRow
                    label={gt`Automatically pull`}
                    subtitle={managedSubtitle(
                      "defaultAutoPull",
                      gt`Fast-forward the default branch unless that would overwrite local changes.`,
                    )}
                    value={uniform("defaultAutoPull")}
                    disabled={disabledFor("defaultAutoPull")}
                    onValueChange={(value) => write({ defaultAutoPull: value })}
                  />
                  <ListRowSeparator />
                  <SettingsSwitchRow
                    label={gt`Clone into host folders`}
                    subtitle={managedSubtitle(
                      "ghqCloneLayout",
                      gt`Clones go to ${{ path: "github.com/owner/repo" }} under the Add project folder, like ${{ tool: "ghq" }}.`,
                    )}
                    value={uniform("ghqCloneLayout")}
                    disabled={disabledFor("ghqCloneLayout")}
                    onValueChange={(value) => write({ ghqCloneLayout: value })}
                  />
                </SettingsSection>
                <SettingsSection title={gt`Pull requests`}>
                  <SettingsSwitchRow
                    label={gt`Remove agent credits when merging`}
                    subtitle={managedSubtitle(
                      "removeAgentCreditsOnMerge",
                      gt`Remove recognized agent credits from merge and squash messages on hosts that support it, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.`,
                    )}
                    value={uniform("removeAgentCreditsOnMerge")}
                    disabled={disabledFor("removeAgentCreditsOnMerge")}
                    onValueChange={(value) => write({ removeAgentCreditsOnMerge: value })}
                  />
                </SettingsSection>
                {projectSelected ? null : <IssueTrackerSection environments={selectedTargets} />}
              </>
            ) : null}

            {props.page === "worktrees" ? (
              <>
                <SettingsSection title={gt`New worktrees`}>
                  <SettingsSwitchRow
                    label={gt`Start from remote`}
                    subtitle={managedSubtitle(
                      "newWorktreesStartFromOrigin",
                      gt`Uses the latest commit of the base branch’s tracked remote branch, even if its name differs. Otherwise uses the same-named branch on origin. Uses your local branch if that remote branch is missing.`,
                    )}
                    value={uniform("newWorktreesStartFromOrigin")}
                    disabled={disabledFor("newWorktreesStartFromOrigin")}
                    onValueChange={(value) => write({ newWorktreesStartFromOrigin: value })}
                  />
                  {displayTargets.every(
                    (target) =>
                      target.environment.serverConfig.environment.capabilities
                        .fastWorktreeCheckout === true,
                  ) ? (
                    <>
                      <ListRowSeparator />
                      <SettingsSwitchRow
                        label={gt`Fast worktree checkout`}
                        subtitle={managedSubtitle(
                          "fastWorktreeCheckout",
                          projectSelected
                            ? gt`Environment-wide setting. Select All projects to change it.`
                            : gt`On a Mac, clone new worktrees from a cache on the same volume. Supaterm falls back to Git when needed. Turning this off deletes the cache.`,
                        )}
                        value={uniform("fastWorktreeCheckout")}
                        disabled={disabledFor("fastWorktreeCheckout")}
                        onValueChange={(value) => write({ fastWorktreeCheckout: value })}
                      />
                    </>
                  ) : null}
                </SettingsSection>
                <BranchNamingSettings
                  key={targetsKey}
                  mode={uniform("branchNamingMode")}
                  prefixFromRepository={uniform("branchNamePrefixFromRepository")}
                  prefix={uniform("branchNamePrefix")}
                  instructions={uniform("branchNameInstructions")}
                  disabled={{
                    mode:
                      disabledFor("branchNamingMode") ||
                      disabledFor("branchNamePrefixFromRepository"),
                    prefix: disabledFor("branchNamePrefix"),
                    instructions: disabledFor("branchNameInstructions"),
                  }}
                  onChange={write}
                />
                <SettingsSection
                  title={gt`Worktree submodules`}
                  footer={managed("worktreeSubmodules")}
                  trailing={
                    pendingWrites === 0 && isMixed("worktreeSubmodules") ? (
                      <MixedValuesLabel projectSelected={projectSelected} />
                    ) : null
                  }
                >
                  {SUBMODULE_CHOICES.flatMap((choice) =>
                    choice.mode !== null || !projectSelected ? [choice] : [],
                  ).map((choice, index) => (
                    <SettingsChoiceRow
                      key={choice.mode ?? "inherit"}
                      label={m(choice.label)}
                      description={m(choice.description)}
                      selected={
                        !isMixed("worktreeSubmodules") &&
                        uniform("worktreeSubmodules") === choice.mode
                      }
                      separated={index > 0}
                      disabled={disabledFor("worktreeSubmodules")}
                      onPress={() => write({ worktreeSubmodules: choice.mode })}
                    />
                  ))}
                </SettingsSection>
              </>
            ) : null}

            {props.page === "maintenance" ? (
              <>
                {!projectSelected ? <DatabaseStorageNotice targets={selectedTargets} /> : null}
                {!projectSelected ? (
                  <SettingsSection title={gt`Manage environments`}>
                    {selectedTargets.map((target, index) => (
                      <View key={target.environmentId}>
                        {index > 0 ? <ListRowSeparator hasLeading /> : null}
                        <SettingsRow
                          icon="server.rack"
                          label={target.label}
                          value={gt`Server and provider updates`}
                          valuePosition="below"
                          onPress={() =>
                            navigation.navigate("SettingsEnvironmentDetail", {
                              environmentId: target.environmentId,
                            })
                          }
                        />
                      </View>
                    ))}
                  </SettingsSection>
                ) : null}
                <SettingsSection title={gt`Updates`}>
                  <SettingsSwitchRow
                    label={gt`Check provider updates`}
                    subtitle={managedSubtitle(
                      "enableProviderUpdateChecks",
                      projectSelected
                        ? gt`Environment-wide setting. Select All projects to change it.`
                        : gt`Check installed provider CLIs for newer versions and fetch model catalog updates. When off, new models may not appear.`,
                    )}
                    value={uniform("enableProviderUpdateChecks")}
                    disabled={disabledFor("enableProviderUpdateChecks")}
                    onValueChange={(value) => write({ enableProviderUpdateChecks: value })}
                  />
                  <ListRowSeparator />
                  <SettingsSwitchRow
                    label={gt`Continue after restart`}
                    subtitle={managedSubtitle(
                      "continueThreadsAfterServerUpdate",
                      gt`Resume interrupted threads after an update or restart.`,
                    )}
                    value={uniform("continueThreadsAfterServerUpdate")}
                    disabled={disabledFor("continueThreadsAfterServerUpdate")}
                    onValueChange={(value) => write({ continueThreadsAfterServerUpdate: value })}
                  />
                </SettingsSection>
                <SettingsSection>
                  <SettingsSwitchRow
                    label={gt`Keep awake while agents work`}
                    subtitle={managedSubtitle(
                      "keepAwakeWhileAgentsWork",
                      projectSelected
                        ? gt`Environment-wide setting. Select All projects to change it.`
                        : gt`Stop the computer from sleeping while agents work. Closing a laptop lid still sleeps it.`,
                    )}
                    value={uniform("keepAwakeWhileAgentsWork")}
                    disabled={disabledFor("keepAwakeWhileAgentsWork")}
                    onValueChange={(value) => write({ keepAwakeWhileAgentsWork: value })}
                  />
                </SettingsSection>
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function MixedValuesLabel(props: { readonly projectSelected: boolean }) {
  const gt = useGT();
  return (
    <Text
      accessibilityLabel={
        props.projectSelected
          ? gt`Selected project checkouts use different values`
          : gt`Selected environments use different values`
      }
      className="px-2 text-sm text-foreground-muted android:px-4"
    >
      <T>Mixed</T>
    </Text>
  );
}

function ManagedPolicyNotice(props: { readonly targets: readonly ScopedMobileSettingsTarget[] }) {
  const organizations = [
    ...new Set(
      props.targets.flatMap((target) => {
        const policy = target.environment.serverConfig.managedPolicy;
        return policy !== undefined && policy.lockedSettings.length > 0
          ? [policy.organization]
          : [];
      }),
    ),
  ];
  if (organizations.length === 0) return null;
  return (
    <Text className="px-2 text-sm text-foreground-muted android:px-4">
      <T>
        Some settings are managed by <Var>{organizations.join(", ")}</Var> and cannot be changed
        here.
      </T>
    </Text>
  );
}
