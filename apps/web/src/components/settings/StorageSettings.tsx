import { SettingsGroup } from "./SettingsGroup";
import { Button } from "../ui/button";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { StorageCleanupSettings, WorktreeCleanupRules } from "@supaterm/contracts/settings";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { resolvePastedPath } from "@supaterm/shared/path";
import { resolveWorktreeCleanup } from "@supaterm/shared/projectSettings";
import { useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  isAtomCommandInterrupted,
  atomCommandFailureMessage,
} from "@supaterm/client-runtime/state/runtime";
import { visibleLinkedThreads } from "@supaterm/client-runtime/state/threads";
import { formatBytes } from "../../lib/formatBytes";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useAnyEnvironmentHiding, useEnvironmentThreadRefs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { useThreadTitle } from "../../state/threadTitles";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "@supaterm/client-runtime/relative-time";
import { useNowMinute } from "../../hooks/useNowMinute";
import { InlineConfirmButton } from "../InlineConfirm";
import { useDebouncedValue } from "../../state/queries";
import { AnimatedHeight } from "../AnimatedHeight";
import { toastManager } from "../ui/toast";

import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Select, SelectItem, SelectPopup } from "../ui/select";
import { SettingsSelectTrigger } from "./SettingsSelectTrigger";
import { SettingsSwitch } from "./SettingsSwitch";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { DatabaseStorageNotice } from "./DatabaseStorageNotice";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { SettingsDisclosure } from "./SettingsDisclosure";
import { CleanupResults } from "./StorageCleanupResults";
import type { ScopedSettingsTarget } from "./scopedSettings";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";
import {
  useClearScopedSettings,
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { commitNumberFieldOnEnter } from "./commitNumberFieldOnEnter";
import { getMessages, msg, T, useGT, useMessages, plural } from "gt-react";

export function WorktreesDirectoryRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const { connectedEnvironments, targets } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["worktreesDirectory"]);
  const edited = useRef(false);
  const draft = useRef("");
  if (connectedEnvironments.some((environment) => environment.serverConfig == null)) return null;
  const scopeKey = targets.map((target) => target.environmentId).join(",");
  const defaults = connectedEnvironments.map(
    (environment) => environment.serverConfig?.defaultWorktreesDirectory,
  );
  const defaultDirectory = defaults.every((path) => path === defaults[0]) ? defaults[0] : undefined;
  const directory = settings.worktreesDirectory || defaultDirectory;

  return (
    <SettingsRow
      {...searchableSetting("storage-worktrees-location")}
      description={gt`Where new worktrees are created. Existing worktrees stay put.`}
      serverScoped
      settingKeys={["worktreesDirectory"]}
      resetAction={
        mixed || settings.worktreesDirectory !== "" ? (
          <SettingResetButton
            label={gt({ context: "setting name in a reset button label" })`worktree location`}
            onClick={() => updateSettings({ worktreesDirectory: "" })}
          />
        ) : null
      }
      field={
        <SharedTooltipTrigger
          render={<span className="flex min-w-0 [&_input:not(:focus)]:text-ellipsis" />}
          label={directory}
          disabled={mixed || !directory}
          variant="path"
        >
          <Input
            key={`${scopeKey}:${mixed}:${settings.worktreesDirectory}`}
            size="sm"
            aria-label={gt`Worktree location`}
            autoCapitalize="none"
            spellCheck={false}
            placeholder={mixed ? gt`Mixed` : (defaultDirectory ?? gt`Default`)}
            dir="ltr"
            defaultValue={mixed ? "" : settings.worktreesDirectory}
            onFocus={(event) => {
              draft.current = event.target.value;
            }}
            onChange={(event) => {
              edited.current = true;
              draft.current = resolvePastedPath(draft.current, event.target.value);
              event.target.value = draft.current;
            }}
            onBlur={(event) => {
              const value = event.target.value.trim();
              if (edited.current && (mixed || value !== settings.worktreesDirectory))
                updateSettings({ worktreesDirectory: value });
              edited.current = false;
            }}
          />
        </SharedTooltipTrigger>
      }
    />
  );
}

type SaveOptions = Parameters<ReturnType<typeof useUpdateScopedSettings>>[1];

function RetentionControl({
  label,
  value,
  onChange,
  minimum = 1,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null, onFailed: () => void) => void;
  minimum?: number;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(value);
  const [savedValue, setSavedValue] = useState(value);
  // Saving an age can start a cleanup sweep, so turning a rule on only opens a draft, saved by
  // Enter or by focus leaving the row. While its first save is in flight this holds that submission.
  const [enabling, setEnabling] = useState<"draft" | "edited" | { days: number } | null>(null);
  // Holds an age until Enter or focus leaves the row: one edited before focus moved to the
  // switch, so switching off never saves it first, or one stepped toward a rule's first age,
  // so raising it from 8 never saves a shorter age on the way.
  const [held, setHeld] = useState(false);
  // Hides a saved rule's age once it is switched off, so no blur can save it after null.
  const [switchedOff, setSwitchedOff] = useState(false);
  const [edited, setEdited] = useState(false);
  // Base UI NumberField keeps unparseable text (""/"+") internally, so Escape remounts it.
  const [resetKey, setResetKey] = useState(0);
  if (savedValue !== value) {
    setSavedValue(value);
    setDraft(value);
    setEnabling(null);
    setHeld(false);
    setSwitchedOff(false);
  }
  const pending = typeof enabling === "object" ? enabling : null;
  const on = (value !== null && !switchedOff) || enabling !== null;
  if (!on && edited) setEdited(false);
  const row = useRef<HTMLDivElement>(null);
  const refocusInput = useRef(false);

  const commit = (next: number) => {
    const days = Math.min(3650, Math.max(minimum, Math.round(next)));
    setDraft(days);
    setHeld(false);
    if (days === pending?.days) return;
    if (value !== null) {
      onChange(days, () => {});
      return;
    }
    const submission = { days };
    setEnabling(submission);
    onChange(days, () => setEnabling((current) => (current === submission ? null : current)));
  };

  const switchOff = () => {
    setDraft(value);
    setHeld(false);
    setEnabling(null);
    if (value === null && pending === null) return;
    setSwitchedOff(true);
    onChange(null, () => setSwitchedOff(false));
  };

  return (
    <div
      ref={row}
      className="ms-auto flex min-h-8 min-w-0 items-center gap-2 sm:min-h-7 sm:gap-3"
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        const untouched = enabling === "draft";
        // Another window taking focus leaves the field active, and is not a choice of the shown age.
        if (untouched && event.target === event.target.ownerDocument.activeElement) return;
        if ((held || untouched) && draft !== null) commit(draft);
        else setEnabling((current) => (typeof current === "string" ? null : current));
      }}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.nativeEvent.isComposing ||
          event.keyCode === 229 ||
          (!held && !edited && typeof enabling !== "string")
        ) {
          return;
        }
        // An unhandled Escape closes the settings page.
        event.preventDefault();
        event.stopPropagation();
        setDraft(pending?.days ?? value);
        setHeld(false);
        setEdited(false);
        setEnabling((current) => (typeof current === "string" ? null : current));
        if (edited && typeof enabling !== "string") {
          refocusInput.current = event.target instanceof HTMLInputElement;
          setResetKey((current) => current + 1);
        }
      }}
    >
      {on ? (
        <NumberField
          key={resetKey}
          value={draft}
          min={minimum}
          max={3650}
          step={1}
          size="sm"
          className="w-auto min-w-0"
          onValueChange={(next, { reason }) => {
            setDraft(next);
            if (reason === "input-paste") setEdited(true);
            setEnabling((current) => (current === "draft" ? "edited" : current));
          }}
          onValueCommitted={(next, { reason, event }) => {
            setEdited(false);
            if (next === null) setDraft(value);
            else if (
              reason === "input-blur"
                ? event instanceof FocusEvent &&
                  event.relatedTarget instanceof Node &&
                  row.current?.contains(event.relatedTarget)
                : value === null
            ) {
              setDraft(next);
              setHeld(true);
            } else commit(next);
          }}
        >
          <NumberFieldGroup>
            <NumberFieldDecrement aria-label={gt`Decrease ${{ label }}`} />
            <NumberFieldInput
              ref={(node) => {
                if (!node || !refocusInput.current) return;
                refocusInput.current = false;
                node.focus();
                node.select();
              }}
              aria-label={gt`${{ label }} in days`}
              autoFocus={value === null}
              size={5}
              className="w-auto grow-0 text-right"
              // Any typed or pasted edit replaces a held or untouched age: NumberField commits it on
              // blur itself, and text it cannot parse yet must not leave that age to be saved.
              onChange={() => {
                setHeld(false);
                setEnabling((current) => (current === "draft" ? "edited" : current));
                setEdited(true);
              }}
              onPaste={() => setHeld(false)}
              onBlur={() => setEdited(false)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                // Blurring lets NumberField parse the visible text and commit it once. It skips an
                // unedited value, so the row's blur saves an untouched draft.
                commitNumberFieldOnEnter(event);
              }}
            />
            <span
              aria-hidden="true"
              className="self-center pr-2 text-base text-muted-foreground sm:text-sm"
            >
              {gt`${plural({ count: draft ?? 0 }, { one: "day", other: "days" })}`}
            </span>
            <NumberFieldIncrement aria-label={gt`Increase ${{ label }}`} />
          </NumberFieldGroup>
        </NumberField>
      ) : null}
      <SettingsSwitch
        aria-label={label}
        checked={on}
        // Keeps focus in the age field, so switching off never commits an edited age first.
        onMouseDown={(event) => event.preventDefault()}
        onCheckedChange={(enabled) => {
          if (enabled) {
            setDraft(8);
            setEnabling("draft");
          } else switchOff();
        }}
      />
    </div>
  );
}

const KEEP_WHEN_LABELS = {
  "any-local-files": msg("Any local files"),
  "uncommitted-changes": msg("Uncommitted changes"),
  "tracked-changes": msg("Edited tracked files"),
} as const;

const storageCleanupReportsAtom = environmentAtomList(
  "web-storage-cleanup-reports",
  (environmentId) => serverEnvironment.storageCleanupReport({ environmentId, input: {} }),
);
const storageCleanupPermissionsAtom = environmentAtomList(
  "web-storage-cleanup-permissions",
  serverEnvironment.runStorageCleanup.permissionAtom,
);

function CleanupSection() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const messages = useMessages();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  const { connectedEnvironments } = useSettingsScope();
  const [pending, setPending] = useState(false);
  const run = useAtomCommand(serverEnvironment.runStorageCleanup);
  const supported = connectedEnvironments.filter((environment) => environment.serverConfig != null);
  const supportedIds = supported.map(({ environmentId }) => environmentId);
  const reports = useAtomValue(storageCleanupReportsAtom(environmentIdsKey(supportedIds)));
  const permissions = useAtomValue(storageCleanupPermissionsAtom(environmentIdsKey(supportedIds)));
  const state = supportedIds.map((environmentId, index) => {
    const query = reports[index]!;
    return {
      environmentId,
      allowed: permissions[index]!,
      report: query._tag === "Success" ? query.value : null,
      loading: query.waiting,
      failed: query._tag === "Failure",
    };
  });
  const hasRules = supported.some((environment) => {
    const settings = environment.serverConfig?.settings;
    if (!settings) return false;
    const enabled = (rules: WorktreeCleanupRules) =>
      rules.worktreeAfterDays !== null ||
      rules.worktreeDoneAfterDays !== null ||
      rules.worktreeOnMerge ||
      rules.worktreeOnDelete ||
      rules.worktreeUnchanged;
    return (
      settings.storageCleanup.browserArtifactsAfterDays !== null ||
      settings.storageCleanup.logsAfterDays !== null ||
      enabled(resolveWorktreeCleanup(settings, null)) ||
      Object.values(settings.projectSettingsOverrides).some(
        (override) =>
          override.worktreeCleanup?.mode === "custom" && enabled(override.worktreeCleanup.rules),
      )
    );
  });
  if (supported.length === 0) return null;
  const summaries = supported.map((environment) => {
    const query = state.find((entry) => entry.environmentId === environment.environmentId);
    const report = query?.report ?? null;
    return {
      environment,
      report,
      label: settingsScopeEnvironmentLabel(environment, connectedEnvironments),
      description: report
        ? report.counts.failed > 0
          ? gt`Last run ${{ when: formatRelativeTimeLabel(report.finishedAt, messages, nowMs) }} · ${{ removed: report.counts.removed }} removed, ${{ kept: report.counts.kept }} kept, ${{ failed: report.counts.failed }} failed · ${{ bytes: formatBytes(report.bytesFreed) }} recovered`
          : gt`Last run ${{ when: formatRelativeTimeLabel(report.finishedAt, messages, nowMs) }} · ${{ removed: report.counts.removed }} removed, ${{ kept: report.counts.kept }} kept · ${{ bytes: formatBytes(report.bytesFreed) }} recovered`
        : query?.failed
          ? gt`Could not load the last run.`
          : query?.loading
            ? gt`Loading last run…`
            : gt`Cleanup hasn't run yet.`,
    };
  });
  const lastRuns = summaries.flatMap((summary) =>
    summary.report ? [{ ...summary, report: summary.report }] : [],
  );
  const deleteNow = async () => {
    if (pending) return;
    setPending(true);
    await Promise.all(
      supported
        .filter((environment) =>
          state.some((entry) => entry.environmentId === environment.environmentId && entry.allowed),
        )
        .map(async (environment) => {
          const result = await run({ environmentId: environment.environmentId, input: {} });
          if (result._tag === "Success") {
            const failures = result.value.entries.filter((entry) => entry.outcome === "failed");
            if (failures.length > 0)
              toastManager.add({
                type: "error",
                title: gt`Cleanup failed on ${{ label: environment.label }}`,
                description: failures[0]!.reason,
              });
          } else if (!isAtomCommandInterrupted(result)) {
            toastManager.add({
              type: "error",
              title: gt`Could not run cleanup on ${{ label: environment.label }}`,
              description: atomCommandFailureMessage(result, await getMessages()),
            });
          }
        }),
    ).finally(() => setPending(false));
  };
  return (
    <SettingsSection id="storage-cleanup" title={gt`Cleanup`} variant="plain">
      <SettingsGroup>
        <SettingsRow
          {...setting("storage-delete-now")}
          description={
            <span>
              {!hasRules
                ? gt`Turn on a cleanup rule to use this.`
                : summaries.map(({ environment, label, description }) => (
                    <span key={environment.environmentId} className="block">
                      {supported.length > 1 ? `${label}: ` : ""}
                      {description}
                    </span>
                  ))}
            </span>
          }
          control={
            <Button
              variant="outline"
              size="sm"
              disabled={pending || !hasRules || !state.some((entry) => entry.allowed)}
              onClick={() => void deleteNow()}
            >
              {pending ? gt`Deleting…` : gt`Delete now`}
            </Button>
          }
        />
      </SettingsGroup>
      {lastRuns.length > 0 && (
        <SettingsDisclosure id="storage-cleanup-last-run" title={gt`Results`}>
          <CleanupResults reports={lastRuns} />
        </SettingsDisclosure>
      )}
    </SettingsSection>
  );
}

function hasUnconfiguredEnvironment(
  environments: ReadonlyArray<{ readonly serverConfig: object | null }>,
) {
  return environments.some((environment) => environment.serverConfig == null);
}

/** Narrows a mixed selection to the machines that can be configured. */
function StorageCleanupScopeNotice() {
  const gt = useGT();
  const { connectedEnvironments } = useSettingsScope();
  return (
    <SettingsScopeNotice
      inline
      target="environment"
      eligibleEnvironmentIds={connectedEnvironments
        .filter((environment) => environment.serverConfig != null)
        .map((environment) => environment.environmentId)}
    >
      {gt`Connect to the selected environments to configure storage cleanup.`}
    </SettingsScopeNotice>
  );
}

export function WorktreeCleanupSection() {
  const messages = useMessages();
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const { scope, connectedEnvironments, targets, target } = useSettingsScope();
  const scopedSettings = useScopedSettings();
  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  const settings = {
    ...scopedSettings.storageCleanup,
    ...resolveWorktreeCleanup(scopedSettings, null),
  };
  const projectMode = (entry: ScopedSettingsTarget | null) =>
    entry?.sources.worktreeCleanup === "project"
      ? (entry.settings.worktreeCleanup?.mode ?? "inherit")
      : "inherit";
  const mode = projectMode(target);
  const mixedModes = targets.some((entry) => projectMode(entry) !== mode);
  const updateSettings = useUpdateScopedSettings();
  const clearSettings = useClearScopedSettings();
  const ruleStatus = (key: keyof StorageCleanupSettings) =>
    targets.some(
      (target) =>
        ({ ...target.settings.storageCleanup, ...resolveWorktreeCleanup(target.settings, null) })[
          key
        ] !== settings[key],
    )
      ? gt`Mixed across selected machines`
      : undefined;
  const update = (patch: Partial<StorageCleanupSettings>, options?: SaveOptions) =>
    updateSettings({ storageCleanup: patch }, options);
  // A policy locks these through worktreeCleanup, which also reaches each project's own rules.
  const lockablePath = (key: keyof WorktreeCleanupRules) =>
    isProjectScope ? ["worktreeCleanup"] : ["worktreeCleanup", `storageCleanup.${key}`];
  const updateWorktree = (patch: Partial<WorktreeCleanupRules>, options?: SaveOptions) =>
    isProjectScope
      ? updateSettings({ worktreeCleanup: { mode: "custom", rules: patch } }, options)
      : update(patch, options);

  if (hasUnconfiguredEnvironment(connectedEnvironments)) {
    return (
      <SettingsSection id="storage-worktrees" title={gt`Cleanup`} variant="plain">
        {isProjectScope ? (
          <SettingsScopeNotice inline target="all">
            {gt`Connect to the selected machines to configure project worktree cleanup.`}
          </SettingsScopeNotice>
        ) : (
          <StorageCleanupScopeNotice />
        )}
      </SettingsSection>
    );
  }

  return (
    <SettingsSection id="storage-worktrees" title={gt`Cleanup`}>
      {isProjectScope && (
        <SettingsRow
          title={gt`Automatic worktree cleanup`}
          description={
            mode === "off"
              ? gt`Keep this project's worktrees until you delete them manually.`
              : mode === "custom"
                ? gt`Use these rules for this project.`
                : gt`Use each machine's worktree cleanup settings.`
          }
          serverScoped
          settingKeys={["worktreeCleanup"]}
          mixed={mixedModes}
          control={
            <Select
              value={mixedModes ? null : mode}
              onValueChange={(next) => {
                if (next === "inherit") clearSettings(["worktreeCleanup"]);
                else if (next === "off") updateSettings({ worktreeCleanup: { mode: "off" } });
                else if (next === "custom")
                  updateSettings({ worktreeCleanup: { mode: "custom", rules: {} } });
              }}
            >
              <SettingsSelectTrigger label={gt`Automatic worktree cleanup`}>
                {mixedModes
                  ? gt`Mixed`
                  : mode === "inherit"
                    ? gt`Inherit`
                    : mode === "off"
                      ? gt`Off`
                      : gt`Custom`}
              </SettingsSelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="inherit">
                  <T>Inherit</T>
                </SelectItem>
                <SelectItem value="off">
                  <T>Off</T>
                </SelectItem>
                <SelectItem value="custom">
                  <T>Custom</T>
                </SelectItem>
              </SelectPopup>
            </Select>
          }
        />
      )}
      {(!isProjectScope || (!mixedModes && mode === "custom")) && (
        <>
          <SettingsRow
            title={gt`Delete worktrees with deleted threads`}
            status={ruleStatus("worktreeOnDelete")}
            managedPaths={lockablePath("worktreeOnDelete")}
            description={gt`Worktrees with local changes are kept.`}
            serverScoped={!isProjectScope}
            control={
              <SettingsSwitch
                aria-label={gt`Delete worktrees with deleted threads`}
                checked={settings.worktreeOnDelete}
                onCheckedChange={(worktreeOnDelete) => updateWorktree({ worktreeOnDelete })}
              />
            }
          />
          <SettingsRow
            title={gt`Delete inactive worktrees`}
            status={ruleStatus("worktreeAfterDays")}
            managedPaths={lockablePath("worktreeAfterDays")}
            description={gt`Remove worktrees whose threads have gone inactive. Branches are kept.`}
            serverScoped={!isProjectScope}
            control={
              <RetentionControl
                label={gt`Delete inactive worktrees`}
                value={settings.worktreeAfterDays}
                onChange={(worktreeAfterDays, onFailed) =>
                  updateWorktree({ worktreeAfterDays }, { onFailed })
                }
              />
            }
          />
          <SettingsRow
            title={gt`Delete done worktrees`}
            status={ruleStatus("worktreeDoneAfterDays")}
            managedPaths={lockablePath("worktreeDoneAfterDays")}
            description={gt`Remove worktrees this many days after their thread is marked done. Set 0 days to remove them at the next cleanup. Branches and thread history are kept.`}
            serverScoped={!isProjectScope}
            control={
              <RetentionControl
                label={gt`Delete done worktrees`}
                value={settings.worktreeDoneAfterDays}
                minimum={0}
                onChange={(worktreeDoneAfterDays, onFailed) =>
                  updateWorktree({ worktreeDoneAfterDays }, { onFailed })
                }
              />
            }
          />
          <SettingsRow
            title={gt`Delete merged worktrees`}
            status={ruleStatus("worktreeOnMerge")}
            managedPaths={lockablePath("worktreeOnMerge")}
            description={gt`Remove worktrees once their commits land in the default branch.`}
            serverScoped={!isProjectScope}
            control={
              <SettingsSwitch
                aria-label={gt`Delete merged worktrees`}
                checked={settings.worktreeOnMerge}
                onCheckedChange={(worktreeOnMerge) => updateWorktree({ worktreeOnMerge })}
              />
            }
          />
          <SettingsRow
            title={gt`Delete unchanged worktrees`}
            status={ruleStatus("worktreeUnchanged")}
            managedPaths={lockablePath("worktreeUnchanged")}
            description={gt`Remove worktrees with no commits beyond the default branch.`}
            serverScoped={!isProjectScope}
            control={
              <SettingsSwitch
                aria-label={gt`Delete unchanged worktrees`}
                checked={settings.worktreeUnchanged}
                onCheckedChange={(worktreeUnchanged) => updateWorktree({ worktreeUnchanged })}
              />
            }
          />
          {connectedEnvironments.every((environment) => environment.serverConfig != null) && (
            <SettingsRow
              {...searchableSetting("storage-worktree-keep-when")}
              status={ruleStatus("worktreeKeepWhen")}
              managedPaths={lockablePath("worktreeKeepWhen")}
              description={
                settings.worktreeKeepWhen === "any-local-files"
                  ? gt`Includes ignored files, except node_modules. Kept worktrees lose only node_modules.`
                  : settings.worktreeKeepWhen === "tracked-changes"
                    ? gt`Deletes untracked and ignored files, including .env. Kept worktrees lose only installed packages and build caches.`
                    : gt`Keeps edits and untracked files. Deletes ignored files, including .env. Kept worktrees lose only installed packages and build caches.`
              }
              serverScoped={!isProjectScope}
              control={
                <Select
                  value={ruleStatus("worktreeKeepWhen") ? null : settings.worktreeKeepWhen}
                  onValueChange={(next) => {
                    if (
                      next === "any-local-files" ||
                      next === "uncommitted-changes" ||
                      next === "tracked-changes"
                    )
                      updateWorktree({ worktreeKeepWhen: next });
                  }}
                >
                  <SettingsSelectTrigger label={gt`Keep worktrees with local changes`}>
                    {ruleStatus("worktreeKeepWhen")
                      ? gt`Mixed`
                      : messages(KEEP_WHEN_LABELS[settings.worktreeKeepWhen])}
                  </SettingsSelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    <SelectItem value="any-local-files">
                      <T>Any local files</T>
                    </SelectItem>
                    <SelectItem value="uncommitted-changes">
                      <T>Uncommitted changes</T>
                    </SelectItem>
                    <SelectItem value="tracked-changes">
                      <T>Edited tracked files</T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              }
            />
          )}
        </>
      )}
    </SettingsSection>
  );
}

/** Retention for logs and captures, and the manual cleanup run, which covers worktrees too. */
export function StorageCleanupSections() {
  const gt = useGT();
  const { scope, connectedEnvironments, targets } = useSettingsScope();
  const scopedSettings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const settings = scopedSettings.storageCleanup;
  const targetIdsKey = environmentIdsKey(targets.map((target) => target.environmentId).sort());
  const artifactsMixed =
    targets.length > 1 &&
    targets.some(
      (target) =>
        target.settings.storageCleanup.browserArtifactsAfterDays !==
        settings.browserArtifactsAfterDays,
    );
  const logsMixed =
    targets.length > 1 &&
    targets.some(
      (target) => target.settings.storageCleanup.logsAfterDays !== settings.logsAfterDays,
    );
  const settledArtifactsStatus = useDebouncedValue(`${targetIdsKey}:${artifactsMixed}`, 300);
  const settledLogsStatus = useDebouncedValue(`${targetIdsKey}:${logsMixed}`, 300);
  const artifactsStatus =
    targets.length > 1 && settledArtifactsStatus === `${targetIdsKey}:true`
      ? gt`Mixed across selected machines`
      : undefined;
  const logsStatus =
    targets.length > 1 && settledLogsStatus === `${targetIdsKey}:true`
      ? gt`Mixed across selected machines`
      : undefined;
  if (scope.kind === "project" || scope.kind === "checkout") return null;
  const update = (patch: Partial<StorageCleanupSettings>, options: SaveOptions) =>
    updateSettings({ storageCleanup: patch }, options);
  if (hasUnconfiguredEnvironment(connectedEnvironments)) {
    return (
      <SettingsSection id="storage-artifacts" title={gt`Artifacts and logs`} variant="plain">
        <StorageCleanupScopeNotice />
      </SettingsSection>
    );
  }

  // Machines report their databases after the page renders, so the notice goes last to push nothing down.
  return (
    <>
      <SettingsSection id="storage-artifacts" title={gt`Artifacts and logs`}>
        <AnimatedHeight>
          <SettingsRow
            title={gt`Delete old browser artifacts`}
            status={artifactsStatus}
            managedPaths={["storageCleanup.browserArtifactsAfterDays"]}
            description={gt`Older capture links stop opening.`}
            serverScoped
            control={
              <RetentionControl
                label={gt`Delete old browser artifacts`}
                value={settings.browserArtifactsAfterDays}
                onChange={(browserArtifactsAfterDays, onFailed) =>
                  update({ browserArtifactsAfterDays }, { onFailed })
                }
              />
            }
          />
        </AnimatedHeight>
        <AnimatedHeight>
          <SettingsRow
            title={gt`Delete old rotated logs`}
            status={logsStatus}
            managedPaths={["storageCleanup.logsAfterDays"]}
            description={gt`Current logs are kept.`}
            serverScoped
            control={
              <RetentionControl
                label={gt`Delete old rotated logs`}
                value={settings.logsAfterDays}
                onChange={(logsAfterDays, onFailed) => update({ logsAfterDays }, { onFailed })}
              />
            }
          />
        </AnimatedHeight>
      </SettingsSection>
      <CleanupSection />
      <DatabaseStorageNotice environments={connectedEnvironments} />
    </>
  );
}
