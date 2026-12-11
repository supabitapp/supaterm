import type {
  StorageCleanupReport,
  StorageCleanupSettings,
  WorktreeCleanupRules,
} from "@supaterm/contracts";
import { resolvePastedPath } from "@supaterm/shared/path";
import { resolveWorktreeCleanup } from "@supaterm/shared/projectSettings";
import { useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { formatBytes } from "../../lib/formatBytes";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { useNowMinute } from "../../hooks/useNowMinute";
import { InlineConfirmButton } from "../InlineConfirm";
import { StartTruncatedPath } from "../StartTruncatedPath";
import { useDebouncedValue } from "../../state/queries";
import { AnimatedHeight } from "../AnimatedHeight";
import { toastManager } from "../ui/toast";
import { useFormattingLocale } from "../../i18n/I18nProvider";

import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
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
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { SettingsGroup } from "./SettingsGroup";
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
import { msg, T, useGT, useMessages, plural, part } from "gt-react";
import { m, type MessageResolver } from "../../i18n/messages";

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
      control={
        <Input
          key={`${scopeKey}:${mixed}:${settings.worktreesDirectory}`}
          aria-label={gt`Worktree location`}
          autoCapitalize="none"
          spellCheck={false}
          placeholder={mixed ? gt`Mixed` : gt`Default`}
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
  // Saving an age can start a cleanup sweep, so turning a rule on only opens a draft.
  // While its first save is in flight this holds that submission.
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
      className="flex items-center gap-2"
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        if (held && draft !== null) commit(draft);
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
          className="w-auto"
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
              // Any typed or pasted edit replaces a held age: NumberField commits it on blur itself,
              // and text it cannot parse yet must not leave the held age to be saved.
              onChange={() => {
                setHeld(false);
                setEdited(true);
              }}
              onPaste={() => setHeld(false)}
              onBlur={() => setEdited(false)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter") {
                  // Blurring lets NumberField parse the visible text and commit it once. It
                  // skips an unedited value, so an untouched draft is committed here.
                  const input = event.currentTarget;
                  const shown =
                    draft !== null && input.value === new Intl.NumberFormat().format(draft);
                  if (enabling === "draft" && shown) commit(draft);
                  commitNumberFieldOnEnter(event);
                }
              }}
            />
            <span aria-hidden="true" className="self-center pr-2 text-xs">
              {gt`${plural({ count: draft ?? 0 }, { one: "day", other: "days" })}`}
            </span>
            <NumberFieldIncrement aria-label={gt`Increase ${{ label }}`} />
          </NumberFieldGroup>
        </NumberField>
      ) : null}
      <Switch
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

function lastRunSummary(
  entries: readonly { readonly label: string; readonly counts: string }[],
  machineCount: number,
  resolve: MessageResolver = m,
) {
  const first = entries[0];
  if (!first) return "";
  if (machineCount <= 1) return first.counts;
  if (entries.length === machineCount && entries.every((entry) => entry.counts === first.counts)) {
    return resolve(msg`${{ counts: first.counts }} on every machine`);
  }
  return entries.map((entry) => `${entry.label}: ${entry.counts}`).join(" · ");
}

function CleanupResults({
  reports,
}: {
  reports: readonly { readonly label: string; readonly report: StorageCleanupReport }[];
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const showMachine = reports.length > 1;
  const rows = reports.flatMap(({ label, report }) =>
    report.entries.map((entry, index) => ({ label, entry, index })),
  );
  const notes = reports.flatMap(({ label, report }) =>
    report.omittedCount > 0
      ? [
          gt`${plural(
            { omitted: report.omittedCount },
            {
              one: part`${{ environment: label }}: ${{ count: report.omittedCount.toLocaleString(locale) }} more result.`,
              other: part`${{ environment: label }}: ${{ count: report.omittedCount.toLocaleString(locale) }} more results.`,
            },
          )}`,
        ]
      : report.entries.length === 0
        ? [gt`${{ environment: label }}: Nothing needed cleanup.`]
        : [],
  );
  return (
    <>
      {rows.length > 0 && (
        <div className="@container/cleanup-results px-1 sm:px-2">
          <Table aria-label={gt`Last run results`} className="table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead>
                  <T context="table column, the folder or files cleanup looked at">Item</T>
                </TableHead>
                <TableHead className="hidden w-28 @3xl/cleanup-results:table-cell">
                  <T context="table column">Project</T>
                </TableHead>
                <TableHead className="hidden w-40 @3xl/cleanup-results:table-cell">
                  <T context="table column">Thread</T>
                </TableHead>
                {showMachine && (
                  <TableHead className="hidden w-32 @3xl/cleanup-results:table-cell">
                    <T context="table column">Machine</T>
                  </TableHead>
                )}
                <TableHead className="w-24 text-right">
                  <T context="table column, disk space">Size</T>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ label, entry, index }) => {
                const name =
                  entry.kind === "worktree"
                    ? gt`Worktrees`
                    : entry.kind === "logs"
                      ? gt`Rotated logs`
                      : gt`Browser artifacts`;
                const project = entry.projectPath?.split(/[\\/]/).findLast(Boolean);
                const context = [project, entry.threadTitle, showMachine ? label : null].filter(
                  Boolean,
                );
                return (
                  <TableRow key={`${label}:${entry.path ?? entry.kind}:${entry.threadId ?? index}`}>
                    <TableCell className="align-top whitespace-normal">
                      {entry.kind === "worktree" && entry.path ? (
                        <StartTruncatedPath
                          path={entry.path}
                          className="block text-sm text-foreground select-text"
                        />
                      ) : (
                        <span className="block truncate text-sm text-foreground">{name}</span>
                      )}
                      <span
                        className={`block wrap-anywhere select-text ${entry.outcome === "failed" ? "text-destructive" : "text-muted-foreground"}`}
                      >
                        {entry.reason}
                      </span>
                      {context.length > 0 && (
                        <span className="block truncate text-muted-foreground @3xl/cleanup-results:hidden">
                          {context.join(" · ")}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="hidden align-top @3xl/cleanup-results:table-cell">
                      {entry.projectPath && (
                        <StartTruncatedPath
                          path={entry.projectPath}
                          className="block text-muted-foreground select-text"
                        />
                      )}
                    </TableCell>
                    <TableCell className="hidden align-top @3xl/cleanup-results:table-cell">
                      <span className="block truncate text-muted-foreground select-text">
                        {entry.threadTitle}
                      </span>
                    </TableCell>
                    {showMachine && (
                      <TableCell className="hidden align-top whitespace-normal @3xl/cleanup-results:table-cell">
                        <span className="block text-muted-foreground wrap-anywhere">{label}</span>
                      </TableCell>
                    )}
                    <TableCell className="text-right align-top">
                      {(entry.outcome === "removed" ||
                        (entry.outcome === "kept" && entry.bytes !== null)) && (
                        <span className="tabular-nums text-muted-foreground">
                          {entry.bytes !== null && (
                            <span className="block">{formatBytes(entry.bytes)}</span>
                          )}
                          {entry.kind !== "worktree" && entry.files !== null && (
                            <span className="block">
                              {gt`${plural(
                                { count: entry.files },
                                {
                                  one: part`${{ formatted: entry.files.toLocaleString(locale) }} file`,
                                  other: part`${{ formatted: entry.files.toLocaleString(locale) }} files`,
                                },
                              )}`}
                            </span>
                          )}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {notes.map((note) => (
        <p key={note} className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
          {note}
        </p>
      ))}
    </>
  );
}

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
      counts: report
        ? report.counts.failed > 0
          ? gt`${{ removed: report.counts.removed }} removed, ${{ kept: report.counts.kept }} kept, ${{ failed: report.counts.failed }} failed`
          : gt`${{ removed: report.counts.removed }} removed, ${{ kept: report.counts.kept }} kept`
        : "",
      description: report
        ? report.counts.failed > 0
          ? gt`${plural(
              { count: report.counts.failed },
              {
                one: part`Last run ${{ when: formatRelativeTimeLabel(report.finishedAt, nowMs, messages) }}. ${{ bytes: formatBytes(report.bytesFreed) }} recovered. ${{ count: report.counts.failed }} item couldn't be removed.`,
                other: part`Last run ${{ when: formatRelativeTimeLabel(report.finishedAt, nowMs, messages) }}. ${{ bytes: formatBytes(report.bytesFreed) }} recovered. ${{ count: report.counts.failed }} items couldn't be removed.`,
              },
            )}`
          : gt`Last run ${{ when: formatRelativeTimeLabel(report.finishedAt, nowMs, messages) }}. ${{ bytes: formatBytes(report.bytesFreed) }} recovered.`
        : query?.failed
          ? gt`Could not load the last run.`
          : query?.loading
            ? gt`Loading last run…`
            : gt`Cleanup hasn't run yet.`,
    };
  });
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
              description: String(squashAtomCommandFailure(result)),
            });
          }
        }),
    ).finally(() => setPending(false));
  };
  return (
    <SettingsSection id="storage-cleanup" title={gt`Cleanup`} variant="plain">
      <SettingsGroup>
        <SettingsRow
          {...searchableSetting("storage-delete-now")}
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
            <InlineConfirmButton
              size="sm"
              variant="outline"
              disabled={pending || !hasRules || !state.some((entry) => entry.allowed)}
              label={pending ? gt`Deleting…` : gt`Delete now`}
              confirmLabel={gt`Confirm delete`}
              tooltip={gt`Run the cleanup rules now`}
              confirmTooltip={gt`Click again to delete everything the cleanup rules match. Removed worktrees and files can't be restored.`}
              onConfirm={() => void deleteNow()}
            />
          }
        />
      </SettingsGroup>
      {summaries.some(({ report }) => report !== null) && (
        <FoldedSettingsSection
          id="storage-cleanup-last-run"
          title={gt`Last run`}
          headerPlacement="inside"
          summary={lastRunSummary(
            summaries.filter(({ report }) => report !== null),
            connectedEnvironments.length,
            messages,
          )}
        >
          <CleanupResults
            reports={summaries.flatMap(({ label, report }) => (report ? [{ label, report }] : []))}
          />
        </FoldedSettingsSection>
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
              <SelectTrigger size="sm" aria-label={gt`Automatic worktree cleanup`}>
                <SelectValue>
                  {mixedModes
                    ? gt`Mixed`
                    : mode === "inherit"
                      ? gt`Inherit`
                      : mode === "off"
                        ? gt`Off`
                        : gt`Custom`}
                </SelectValue>
              </SelectTrigger>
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
              <Switch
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
              <Switch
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
              <Switch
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
                  ? gt`Includes ignored files, except node_modules.`
                  : settings.worktreeKeepWhen === "tracked-changes"
                    ? gt`Deletes untracked and ignored files, including .env.`
                    : gt`Keeps edits and untracked files. Deletes ignored files, including .env.`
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
                  <SelectTrigger size="sm" aria-label={gt`Keep worktrees with local changes`}>
                    <SelectValue>
                      {ruleStatus("worktreeKeepWhen")
                        ? gt`Mixed`
                        : messages(KEEP_WHEN_LABELS[settings.worktreeKeepWhen])}
                    </SelectValue>
                  </SelectTrigger>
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
