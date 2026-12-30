import {
  describeWorktreeCleanup,
  parseWorktreeCleanupAge,
  WORKTREE_KEEP_WHEN,
  type WorktreeCleanupAgeRule,
  worktreeCleanupAgeLabel,
  worktreeCleanupAges,
} from "@supaterm/client-runtime/worktree-cleanup-settings";
import { settingSwitch } from "@supaterm/client-runtime/scoped-switch";
import type { ServerSettingsPatch, WorktreeCleanupRules } from "@supaterm/contracts/settings";
import { resolveWorktreeCleanup } from "@supaterm/shared/projectSettings";
import { type Msg, msg, useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ScopedSwitchRow } from "../../components/ui/ScopedSwitchRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSelectRow } from "./components/SettingsSelectRow";
import type { ScopedMobileSettingsTarget } from "./settings-scoped-server";
import type { WorktreeTexts } from "./useWorktreeTexts";

/** The folder new worktrees go in, as a row. */
export function WorktreeLocationRow(props: {
  readonly field: ReturnType<WorktreeTexts["field"]>;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  return (
    <ListInputRow
      label={gt({ context: "folder new worktrees go in" })`Location`}
      accessibilityLabel={gt`Worktree location`}
      keyboard="verbatim"
      value={props.field.text}
      onChangeText={props.field.setText}
      placeholder={
        props.field.mixed
          ? gt({ context: "values differ across targets" })`Mixed`
          : gt({ context: "worktrees go in the Supaterm home folder" })`Default`
      }
      disabled={props.disabled}
    />
  );
}

const PROJECT_MODES = {
  inherit: msg({ context: "use the inherited value" })`Inherit`,
  off: msg({ context: "cleanup rule state" })`Off`,
  custom: msg({ context: "a project has its own cleanup rules" })`Custom`,
} satisfies Record<string, string | Msg>;

const OTHER_AGE = "other";

/** When worktrees are deleted by themselves: for the environments, or for the selected project. */
export function WorktreeCleanupSection(props: {
  readonly targets: readonly ScopedMobileSettingsTarget[];
  readonly projectSelected: boolean;
  readonly disabled: boolean;
  readonly managed: (...paths: string[]) => string | undefined;
  readonly write: (patch: ServerSettingsPatch) => unknown;
  /** Drops the project's own rules. */
  readonly onInherit: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { projectSelected, managed, write } = props;
  const cleanup = describeWorktreeCleanup(
    props.targets.map(({ environment, projectId, settings, sources }) => ({
      projectId,
      settings,
      sources,
      capabilities: environment.serverConfig.environment.capabilities,
    })),
  );
  if (cleanup === null) return null;
  const title = gt`Delete worktrees`;
  const { rules, isMixed, projectMode } = cleanup;
  const mixed = gt({ context: "values differ across targets" })`Mixed`;
  const save = (patch: Partial<WorktreeCleanupRules>) =>
    write(
      projectSelected
        ? { worktreeCleanup: { mode: "custom", rules: patch } }
        : { storageCleanup: patch },
    );
  const lockOf = (rule: keyof WorktreeCleanupRules) =>
    projectSelected
      ? managed("worktreeCleanup")
      : managed("worktreeCleanup", `storageCleanup.${rule}`);
  const disabledFor = (rule: keyof WorktreeCleanupRules) =>
    props.disabled || lockOf(rule) !== undefined;
  const toggle = (
    rule: "worktreeOnDelete" | "worktreeOnMerge" | "worktreeUnchanged",
    label: string,
  ) => (
    <ScopedSwitchRow
      label={label}
      state={{
        ...settingSwitch(
          props.targets,
          (settings) => resolveWorktreeCleanup(settings, null)[rule],
          lockOf(rule),
          m,
        ),
        disabled: disabledFor(rule),
      }}
      saving={false}
      onChange={(value) => save({ [rule]: value })}
    />
  );
  const age = (rule: WorktreeCleanupAgeRule, label: string) => {
    const saved = isMixed(rule) ? undefined : rules[rule];
    const askForAge = (initialValue: string) =>
      void Dialog.prompt({
        title: gt`Days before deleting`,
        initialValue,
        confirmText: gt`Save`,
        onConfirm: (text) => {
          const days = parseWorktreeCleanupAge(rule, text);
          if (days !== null) save({ [rule]: days });
          else Dialog.alert(gt`Enter a number of days`);
        },
      });
    return (
      <SettingsSelectRow
        label={label}
        value={saved === undefined ? mixed : m(worktreeCleanupAgeLabel(saved))}
        disabled={disabledFor(rule)}
        actions={[
          ...worktreeCleanupAges(rule, saved ?? null).map((days) => ({
            id: String(days),
            title: m(worktreeCleanupAgeLabel(days)),
            state: days === saved ? ("on" as const) : ("off" as const),
          })),
          { id: OTHER_AGE, title: gt({ context: "enter another number of days" })`Other…` },
        ]}
        onSelect={(id) => {
          if (id === OTHER_AGE) askForAge(saved == null ? "" : String(saved));
          else save({ [rule]: id === "null" ? null : Number(id) });
        }}
      />
    );
  };
  const showsRules = !projectSelected || projectMode === "custom";
  const showsKeep = showsRules;
  const lock =
    managed("worktreeCleanup") ??
    (projectSelected
      ? undefined
      : managed(...Object.keys(rules).map((rule) => `storageCleanup.${rule}`)));
  return (
    <SettingsSection
      separated
      title={title}
      footer={
        lock ??
        (showsKeep && !isMixed("worktreeKeepWhen")
          ? m(WORKTREE_KEEP_WHEN[rules.worktreeKeepWhen].description)
          : gt`Branches and thread history are kept.`)
      }
    >
      {projectSelected ? (
        <SettingsSelectRow
          label={gt`Cleanup rules`}
          value={projectMode === null ? mixed : m(PROJECT_MODES[projectMode])}
          disabled={props.disabled || managed("worktreeCleanup") !== undefined}
          actions={(["inherit", "off", "custom"] as const).map((mode) => ({
            id: mode,
            title: m(PROJECT_MODES[mode]),
            state: mode === projectMode ? ("on" as const) : ("off" as const),
          }))}
          onSelect={(mode) => {
            if (mode === "inherit") props.onInherit();
            else if (mode === "off") write({ worktreeCleanup: { mode: "off" } });
            else write({ worktreeCleanup: { mode: "custom", rules: {} } });
          }}
        />
      ) : null}
      {showsRules ? toggle("worktreeOnDelete", gt`With deleted threads`) : null}
      {showsRules ? toggle("worktreeOnMerge", gt`After merging`) : null}
      {showsRules ? toggle("worktreeUnchanged", gt`Without changes`) : null}
      {showsRules ? age("worktreeAfterDays", gt`Thread inactive`) : null}
      {showsRules ? age("worktreeDoneAfterDays", gt`Thread marked done`) : null}
      {showsKeep ? (
        <SettingsSelectRow
          label={gt`Keep if it has`}
          value={
            isMixed("worktreeKeepWhen")
              ? mixed
              : m(WORKTREE_KEEP_WHEN[rules.worktreeKeepWhen].label)
          }
          disabled={disabledFor("worktreeKeepWhen")}
          actions={Object.entries(WORKTREE_KEEP_WHEN).map(([id, { label, description }]) => ({
            id,
            title: m(label),
            subtitle: m(description),
            state:
              !isMixed("worktreeKeepWhen") && id === rules.worktreeKeepWhen
                ? ("on" as const)
                : ("off" as const),
          }))}
          onSelect={(id) =>
            save({ worktreeKeepWhen: id as WorktreeCleanupRules["worktreeKeepWhen"] })
          }
        />
      ) : null}
    </SettingsSection>
  );
}
