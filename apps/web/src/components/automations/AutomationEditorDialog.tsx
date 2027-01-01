import { scheduledTaskGateScriptExample } from "@supaterm/client-runtime/scheduled-task-templates";
import { scheduledRunAtDraft } from "@supaterm/client-runtime/scheduled-task-time-zone";
import { managedCapabilityDenial } from "@supaterm/client-runtime/contract-labels";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import {
  type EnvironmentId,
  type ProjectId,
  type ScheduledTaskId,
  type ThreadId,
  trimAsciiWhitespace,
} from "@supaterm/contracts/baseSchemas";
import { clampManagedRuntimeMode } from "@supaterm/contracts/managedPolicy";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import {
  MAX_WEBHOOK_FILTERS,
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  scheduledTaskThreadMode,
  type ScheduledTask,
  type ScheduledTaskSendMode,
  type ScheduledTaskThreadMode,
  type ScheduledTaskUpsertInput,
} from "@supaterm/contracts/scheduledTask";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { PlusIcon, TrashIcon } from "@supaterm/icons";
import * as Equal from "effect/Equal";
import { WebhookEndpointField } from "./WebhookDetails";
import {
  DEFAULT_WEBHOOK_PROMPT,
  emptyWebhookFilterDraft,
  parseWebhookFilterDrafts,
  removeWebhookFilterDraft,
  WEBHOOK_FILTER_OPS,
  webhookFilterDraftsChanged,
  type WebhookFilterDraft,
  cannotInheritWebhookSettings,
} from "@supaterm/client-runtime/scheduled-task-webhook";
import { useAtomValue } from "@effect/atom-react";
import { type ReactNode, useRef, useState } from "react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { ChevronDownIcon, MessageSquareIcon } from "@supaterm/icons";
import { fileBasename, resolvePastedPath } from "@supaterm/shared/path";
import {
  resolveWorktreeRepositorySelection,
  scheduledTaskWorkspaceStrategy,
  type WorktreeRepositoryChoice,
  type WorktreeRepositorySelection,
} from "@supaterm/client-runtime/state/thread-repositories";
import { msg, plural, T, useGT, useMessages } from "gt-react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useWorktreeRepositoryChoices } from "../../hooks/useWorktreeRepositoryChoices";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironment, type EnvironmentPresentation } from "../../state/environments";
import {
  useDestinationThreadShells,
  useProjects,
  useQuietThreadShellSelector,
  useThreadModelSelection,
} from "../../state/entities";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { usePaginatedBranches, useThreadSearch } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import {
  nextLocalHour,
  scheduleTimeZoneLabel,
} from "@supaterm/client-runtime/scheduled-task-time-zone";
import { scheduledTaskDefaultModel } from "@supaterm/client-runtime/scheduled-task-model";
import { scheduledTaskWorktreeBaseRef } from "@supaterm/client-runtime/scheduled-task-worktree";
import {
  SCHEDULED_TASK_SEND_MODE_COPY,
  SCHEDULED_TASK_SEND_MODES,
} from "@supaterm/client-runtime/scheduled-task-send-mode";
import type { RebasedDraft } from "@supaterm/client-runtime/scheduled-task-draft-rebase";
import { scheduledTaskDestinationRows } from "@supaterm/client-runtime/scheduled-task-destination";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { threadFamilies } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { WorktreeBaseBranchPicker } from "../WorktreeBaseBranchPicker";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { createModelSelection, pickModelSelection } from "@supaterm/shared/model";
import { cn } from "../../lib/utils";
import { markdownProseDirection, textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { DisclosureChevron } from "../ui/disclosure-chevron";
import { Input } from "../ui/input";
import { InputGroup } from "../ui/input-group";
import { Label } from "../ui/label";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Separator } from "../ui/separator";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ToggleGroup, Toggle } from "../ui/toggle-group";
import type { ResolvedSettingsScope } from "../settings/settingsScope";
import { settingsScopeEnvironmentLabels } from "../settings/settingsScopeAxis";
import {
  WEBHOOK_SIGNATURE_DEFAULTS,
  changeDraftProject,
  defaultAutomationProjectId,
  matchesAutomationScope,
  scheduleDraft,
  scheduleDraftErrors,
  scheduleFromDraft,
  taskToDraft,
  rebaseTaskDraft,
  unbindDraftFromThread,
  WEEKDAY_LABELS,
  type AutomationTemplate,
  type DraftState,
  type WorkspaceMode,
} from "./automations.logic";

/** JS day-of-week (0 = Sunday) rendered Monday-first, matching how people read a week. */
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAY_SHORT = [
  msg({ context: "two-letter weekday abbreviation" })`Su`,
  msg({ context: "two-letter weekday abbreviation" })`Mo`,
  msg({ context: "two-letter weekday abbreviation" })`Tu`,
  msg({ context: "two-letter weekday abbreviation" })`We`,
  msg({ context: "two-letter weekday abbreviation" })`Th`,
  msg({ context: "two-letter weekday abbreviation" })`Fr`,
  msg({ context: "two-letter weekday abbreviation" })`Sa`,
] as const;

const WORKSPACE_MODE_LABELS: Record<WorkspaceMode, string> = {
  worktree: msg("Create a new worktree"),
  root: msg("Use the project checkout"),
  existing_worktree: msg("Use a specific checkout"),
};

const EMPTY_DRAFT: DraftState = {
  editingId: null,
  title: "",
  prompt: "",
  enabled: true,
  scheduleMode: "fixed",
  intervalMinutes: "15",
  timeOfDay: "09:00",
  runAt: "",
  savedRunAt: null,
  weekdays: new Set([1, 2, 3, 4, 5]),
  projectId: "",
  threadId: "",
  savedThreadId: "",
  threadMode: "new_thread",
  sendMode: "queue",
  workspaceMode: "worktree",
  baseRef: "",
  startFromOrigin: true,
  repositories: undefined,
  existingWorktreePath: "",
  modelSelection: null,
  runtimeMode: "full-access",
  gateScript: "",
  signatureEnabled: false,
  ...WEBHOOK_SIGNATURE_DEFAULTS,
  signatureSecret: "",
  maxDeliveryAgeMinutes: "",
  replayKey: "",
  coalesceKey: "",
  coalesceWindowSeconds: "",
  filters: [],
  savedFilters: [],
};

function WebhookFiltersField({
  filters,
  onChange,
}: {
  filters: ReadonlyArray<WebhookFilterDraft>;
  onChange: (filters: ReadonlyArray<WebhookFilterDraft>) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const update = (index: number, patch: Partial<WebhookFilterDraft>) =>
    onChange(filters.map((filter, at) => (at === index ? { ...filter, ...patch } : filter)));
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <Label>
            <T>Filters</T>
          </Label>
          <p className="text-xs text-muted-foreground">
            <T>
              Run only when every filter matches. Other requests are logged as filtered. Separate
              “is one of” values with commas; a value can't contain a comma.
            </T>
          </p>
        </div>
        <Button
          className="shrink-0"
          variant="outline"
          size="sm"
          disabled={filters.length >= MAX_WEBHOOK_FILTERS}
          onClick={() => onChange([...filters, emptyWebhookFilterDraft()])}
        >
          <PlusIcon />
          <T>Add filter</T>
        </Button>
      </div>
      {filters.map((filter, index) => (
        // Always stacked: the dialog stays narrow on wide windows, so a single line
        // would cut off typical paths and values. The grid wrappers size each control
        // without restyling it; a grid item stretches to its minmax(0, 1fr) track.
        <div key={filter.id} className="space-y-2 pt-1">
          <div className="flex items-center gap-2">
            <div className="grid min-w-0 flex-1 grid-cols-1">
              <Input
                size="sm"
                aria-label={gt`Filter ${{ number: index + 1 }} path`}
                placeholder="body.action"
                value={filter.path}
                onChange={(event) => update(index, { path: event.target.value })}
              />
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={gt`Remove filter ${{ number: index + 1 }}`}
              onClick={() => onChange(removeWebhookFilterDraft(filters, filter.id))}
            >
              <TrashIcon />
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Select
              value={filter.op}
              onValueChange={(op) => {
                const known = WEBHOOK_FILTER_OPS.find((option) => option.op === op);
                if (known) update(index, { op: known.op });
              }}
            >
              <div className="grid w-44 shrink-0 grid-cols-1">
                <SelectTrigger size="sm" aria-label={gt`Filter ${{ number: index + 1 }} test`}>
                  <SelectValue>
                    {messages(
                      WEBHOOK_FILTER_OPS.find((option) => option.op === filter.op)?.label ?? "",
                    )}
                  </SelectValue>
                </SelectTrigger>
              </div>
              <SelectPopup>
                {WEBHOOK_FILTER_OPS.map((option) => (
                  <SelectItem key={option.op} value={option.op}>
                    {messages(option.label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {filter.op === "exists" ? null : (
              <div className="grid min-w-0 flex-1 grid-cols-1">
                <Input
                  size="sm"
                  aria-label={gt`Filter ${{ number: index + 1 }} value`}
                  // oxlint-disable-next-line supaterm/no-untranslated-copy -- webhook action values, matched literally
                  placeholder={filter.op === "in" ? "opened, reopened" : "opened"}
                  value={filter.value}
                  onChange={(event) => update(index, { value: event.target.value })}
                />
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Labelled field: a caption sitting above its control. */
function Field({
  label,
  hint,
  description,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  description?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="flex items-baseline justify-between" htmlFor={htmlFor}>
        <span>{label}</span>
        {hint ? (
          <span className="font-normal text-2xs text-muted-foreground/80">{hint}</span>
        ) : null}
      </Label>
      {children}
      {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
    </div>
  );
}

function FieldGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="space-y-3">
      <h3 className="text-sm font-semibold text-foreground">{label}</h3>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

/**
 * The tracked repositories each run's new worktree takes, and any saved one the project no longer
 * offers, which the task keeps until it is unchecked. Hidden when there is nothing to list.
 */
function ScheduledTaskRepositories({
  choices,
  selection,
  onChange,
}: {
  readonly choices: ReadonlyArray<WorktreeRepositoryChoice>;
  readonly selection: WorktreeRepositorySelection;
  readonly onChange: (repositories: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  if (choices.length === 0 && selection.unavailable.length === 0) return null;
  const selected = new Set([...selection.selected, ...selection.unavailable]);
  const toggle = (path: string, checked: boolean) =>
    onChange(
      [...choices.map((choice) => choice.repositoryPath), ...selection.unavailable].filter(
        (candidate) => (candidate === path ? checked : selected.has(candidate)),
      ),
    );
  return (
    <div className="space-y-1.5">
      <Label>
        <T>Repositories</T>
      </Label>
      <div className="max-h-52 overflow-y-auto rounded-md border">
        {choices.map((choice) => (
          <label
            key={choice.repositoryPath}
            className="flex cursor-pointer items-baseline gap-2 px-2.5 py-1.5 text-sm not-last:border-b"
          >
            <Checkbox
              className="self-center"
              checked={selected.has(choice.repositoryPath)}
              onCheckedChange={(checked) => toggle(choice.repositoryPath, checked)}
            />
            <span dir="auto" className="min-w-0 truncate">
              {choice.name}
            </span>
            {choice.relativePath !== undefined && choice.relativePath !== choice.name ? (
              <span dir="ltr" className="min-w-0 truncate text-xs text-muted-foreground">
                {choice.relativePath}
              </span>
            ) : null}
          </label>
        ))}
        {selection.unavailable.map((path) => (
          <label
            key={path}
            className="flex cursor-pointer items-baseline gap-2 px-2.5 py-1.5 text-sm not-last:border-b"
          >
            <Checkbox
              className="self-center"
              checked
              onCheckedChange={(checked) => toggle(path, checked)}
            />
            <span dir="auto" className="min-w-0 truncate">
              {fileBasename(path)}
            </span>
            <span className="min-w-0 truncate text-xs text-warning-foreground">
              <T>Unavailable</T>
            </span>
          </label>
        ))}
      </div>
      <p
        className={cn(
          "text-xs",
          selection.needsChoice || selection.unavailable.length > 0
            ? "text-warning-foreground"
            : "text-muted-foreground",
        )}
      >
        {selection.unavailable.length > 0
          ? gt`Runs fail until each unavailable repository is back or unchecked.`
          : selection.needsChoice
            ? gt`Choose the repositories each run works on.`
            : gt`Each gets its own worktree on the run's branch.`}
      </p>
    </div>
  );
}

const THREAD_MODE_LABELS: Record<ScheduledTaskThreadMode, string> = {
  new_thread: msg("New thread each run"),
  continue: msg("One thread, continuing the conversation"),
  fresh_session: msg("One thread, fresh session each run"),
};

const selectShellTitle = (shell: EnvironmentThreadShell | null) =>
  shell === null ? null : shell.title.trim();

function useScheduledTaskThreadTitle(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): string | null {
  const ref = threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const shellTitle = useQuietThreadShellSelector(ref, selectShellTitle);
  // The shell can omit older done threads; their family read still carries the row.
  const family = useEnvironmentQuery(
    ref !== null && shellTitle === null
      ? threadFamilies.familyAtom(environmentId, ref.threadId)
      : null,
  );
  return (
    shellTitle ?? family.data?.threads.find((row) => row.id === threadId)?.title.trim() ?? null
  );
}

function ScheduledTaskDestination({
  environmentId,
  projectId,
  threadId,
  threadMode: mode,
  disabled,
  onSelect,
  onThreadModeChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: string;
  readonly threadId: ThreadId | null;
  readonly threadMode: ScheduledTaskThreadMode;
  readonly disabled: boolean;
  readonly onSelect: (threadId: ThreadId | null) => void;
  /** Absent on servers that predate thread modes. */
  readonly onThreadModeChange: ((mode: ScheduledTaskThreadMode) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const threadTitle = useScheduledTaskThreadTitle(environmentId, threadId);
  const threadMode = onThreadModeChange ? mode : scheduledTaskThreadMode({ threadId });
  const currentLabel =
    ref !== null
      ? threadTitle || gt`Thread ${{ threadId: ref.threadId }}`
      : threadMode === "new_thread"
        ? gt`New thread each run`
        : gt`Started by the first run`;
  const shells = useDestinationThreadShells(open);
  // Mounts older done threads matching the query, which shells may leave out.
  useThreadSearch(open && projectId ? [environmentId] : [], query, {
    titlesOnly: true,
    ...(projectId
      ? { projectIdsByEnvironment: { [environmentId]: [projectId as ProjectId] } }
      : {}),
  });
  const rows = scheduledTaskDestinationRows(shells, {
    environmentId,
    projectId,
    current: threadId === null ? null : { id: threadId, title: currentLabel },
    query,
    untitledTitle: gt`Untitled thread`,
    newThreadTitle: onThreadModeChange ? undefined : m(THREAD_MODE_LABELS.new_thread),
  });
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };
  const detail =
    threadMode === "new_thread"
      ? gt`Each run starts a new thread with this workspace and model.`
      : ref === null
        ? threadMode === "continue"
          ? gt`The first run starts a thread with this workspace and model. Later runs continue that conversation.`
          : gt`The first run starts a thread with this workspace and model. Later runs post there, each in a fresh session without earlier runs’ context.`
        : threadMode === "continue"
          ? gt`Each run continues this conversation, in its workspace and with its current model.`
          : gt`Each run starts a fresh session in this thread, without earlier runs' context.`;
  return (
    <Field label={gt`Destination`} htmlFor="scheduled-task-destination">
      {onThreadModeChange ? (
        <Select
          value={threadMode}
          onValueChange={(value) => onThreadModeChange(value as ScheduledTaskThreadMode)}
        >
          <SelectTrigger size="sm" id="scheduled-task-destination">
            <SelectValue>{m(THREAD_MODE_LABELS[threadMode])}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {(Object.keys(THREAD_MODE_LABELS) as ScheduledTaskThreadMode[]).map((mode) => (
              <SelectItem key={mode} value={mode}>
                {m(THREAD_MODE_LABELS[mode])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
      {!onThreadModeChange || threadMode !== "new_thread" ? (
        <Combobox
          items={rows}
          filteredItems={rows}
          itemToStringLabel={(row) => row.title}
          isItemEqualToValue={(a, b) => a.id === b.id}
          filter={null}
          autoHighlight
          open={open && !disabled}
          onOpenChange={handleOpenChange}
          value={rows.find((row) => row.id === threadId) ?? null}
          onValueChange={(row) => {
            if (row !== null && row.id !== threadId) onSelect(row.id);
            handleOpenChange(false);
          }}
        >
          <ComboboxTrigger
            id={
              onThreadModeChange
                ? "scheduled-task-destination-thread"
                : "scheduled-task-destination"
            }
            aria-label={onThreadModeChange ? gt`Destination thread` : undefined}
            disabled={disabled}
            render={<Button variant="outline" size="sm" />}
            className="w-full justify-between"
          >
            <MessageSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-start" dir={textDirection(currentLabel)}>
              {currentLabel}
            </span>
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          </ComboboxTrigger>
          <ComboboxPopup align="start" side="bottom" className="w-80">
            <ComboboxSearchInput
              aria-label={gt`Search threads`}
              placeholder={gt`Search all threads...`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <ComboboxEmpty>
              <T>No threads found.</T>
            </ComboboxEmpty>
            <ComboboxList scrollAreaClassName="max-h-72">
              {rows.map((row, index) => (
                <ComboboxItem key={row.id ?? ""} index={index} value={row}>
                  <span className="block truncate" dir={textDirection(row.title)}>
                    {row.title}
                  </span>
                </ComboboxItem>
              ))}
            </ComboboxList>
          </ComboboxPopup>
        </Combobox>
      ) : null}
      <div className="space-y-1 text-xs">
        <p className="text-muted-foreground">{detail}</p>
        {threadMode !== "new_thread" ? (
          <p className="text-muted-foreground">
            <T>Deleting the thread also deletes this task.</T>
          </p>
        ) : null}
      </div>
    </Field>
  );
}

/**
 * Creates or edits one automation. `scope` narrows the projects it offers, so
 * a project-scoped page creates into that project by default.
 */
export function AutomationEditorDialog({
  finalFocus,
  initialEnvironmentId,
  task,
  template,
  scope,
  connectedEnvironments,
  onClose,
}: {
  readonly finalFocus?: (() => boolean) | undefined;
  readonly initialEnvironmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
  readonly template?: AutomationTemplate | undefined;
  readonly scope: ResolvedSettingsScope;
  readonly connectedEnvironments: readonly EnvironmentPresentation[];
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [environmentId, setEnvironmentId] = useState(initialEnvironmentId);
  const environment = useEnvironment(environmentId);
  // Older servers reject one-time schedules, so offer Once only where it can save.
  const offersOnce =
    environment?.serverConfig?.environment.capabilities.oneTimeSchedules === true ||
    task?.schedule.type === "once";
  const offersWebhooks =
    environment?.serverConfig?.environment.capabilities.webhookTasks === true ||
    task?.schedule.type === "webhook";
  const offersThreadModes =
    environment?.serverConfig?.environment.capabilities.scheduledTaskThreadModes === true;
  const offersGateScripts =
    environment?.serverConfig?.environment.capabilities.scheduledTaskGateScripts === true;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const tasksQuery = useEnvironmentQuery(
    connected ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
  );
  const liveTask = tasksQuery.data?.tasks.find((row) => row.id === task?.id) ?? null;
  const managedPolicy = environment?.serverConfig?.managedPolicy;
  const webhookDenial = managedCapabilityDenial(managedPolicy, "webhookTasks", m);
  const runAtZone = scheduleTimeZoneLabel(tasksQuery.data?.timeZone);
  const allProjects = useProjects();
  const projectsOn = (id: EnvironmentId) =>
    allProjects.filter(
      (project) => project.environmentId === id && matchesAutomationScope(scope, id, project.id),
    );
  const scopedProjects = projectsOn(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "scheduled task upsert",
  });
  const [session, setSession] = useState<
    RebasedDraft<DraftState> & { readonly task: ScheduledTask | null }
  >(() => {
    const opened: DraftState = task
      ? taskToDraft(task)
      : {
          ...EMPTY_DRAFT,
          ...(template && {
            title: template.title,
            prompt: template.prompt,
            ...scheduleDraft(template.schedule),
          }),
          projectId: defaultAutomationProjectId(scopedProjects, scope),
        };
    return { task, base: opened, draft: opened };
  });
  const { draft } = session;
  const setDraft = (update: (current: DraftState) => DraftState) =>
    setSession((current) => ({ ...current, draft: update(current.draft) }));
  // Only a loaded list counts: while disconnected `liveTask` is the task as it was when opened.
  const updatedTask = liveTask;
  if (updatedTask && updatedTask !== session.task) {
    setSession({ ...rebaseTaskDraft(session, updatedTask), task: updatedTask });
  }
  // Pinned first. The chosen project stays listed after it is archived or leaves the scope.
  const projects = allProjects
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        ((project.archivedAt == null && matchesAutomationScope(scope, environmentId, project.id)) ||
          project.id === draft.projectId ||
          project.id === session.task?.projectId),
    )
    .toSorted((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));
  const [advancedOpen, setAdvancedOpen] = useState(
    () =>
      draft.signatureEnabled ||
      draft.replayKey !== "" ||
      draft.coalesceKey !== "" ||
      draft.coalesceWindowSeconds !== "",
  );
  const [saving, setSaving] = useState(false);
  const submissionPending = useRef(false);
  const editingTaskMissing =
    draft.editingId !== null &&
    tasksQuery.data !== null &&
    !tasksQuery.data.tasks.some((entry) => entry.id === draft.editingId);
  const selectedProjectId = draft.projectId || projects[0]?.id || "";
  const selectedProject = projects.find((project) => project.id === selectedProjectId);
  const { choices: repositoryChoices } = useWorktreeRepositoryChoices(
    draft.workspaceMode === "worktree" ? (selectedProject ?? null) : null,
  );
  const repositorySelection = resolveWorktreeRepositorySelection(
    { choices: repositoryChoices, chosen: draft.repositories },
    m,
  );
  const automaticBaseRef =
    draft.workspaceMode === "worktree" && !trimAsciiWhitespace(draft.baseRef);
  const automaticBaseRefs = usePaginatedBranches({
    environmentId,
    cwd: automaticBaseRef ? (selectedProject?.workspaceRoot ?? null) : null,
    query: "",
  });
  const worktreeBaseRef = scheduledTaskWorktreeBaseRef(draft.baseRef, automaticBaseRefs.refs);
  // Until the project's refs load, the automatic base would save as `main`. A failed lookup is retried.
  const automaticBaseRefLoading =
    automaticBaseRef && selectedProject !== undefined && automaticBaseRefs.data === null;
  const instanceEntries = providerInstanceEntriesFor(
    providers,
    settings,
    selectedProject?.id ?? null,
  );

  // The real model picker is keyed by a `${instanceId}:${model}` string, which
  // is exactly how the draft stores its selection.
  const firstInstance = instanceEntries[0];
  const draftSelection = draft.modelSelection;
  const activeSelection =
    draftSelection &&
    instanceEntries.some((entry) => entry.instanceId === draftSelection.instanceId && entry.enabled)
      ? draftSelection
      : scheduledTaskDefaultModel({ settings, providers, managedPolicy }, selectedProject ?? null);
  const activeInstanceId =
    activeSelection?.instanceId ?? firstInstance?.instanceId ?? ("" as ProviderInstanceId);
  const activeModel = activeSelection?.model ?? "";
  const activeEntry = instanceEntries.find((entry) => entry.instanceId === activeInstanceId);
  const boundModelSelection = useThreadModelSelection(
    draft.threadId ? scopeThreadRef(environmentId, draft.threadId as ThreadId) : null,
  );
  // Bound runs use the thread's current model, so the locked picker shows that one.
  const shownSelection = draft.threadId
    ? boundModelSelection
    : { instanceId: activeInstanceId, model: activeModel };
  const shownInstanceId = shownSelection?.instanceId ?? activeInstanceId;
  const shownModel = shownSelection?.model ?? "";
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    shownInstanceId,
    shownModel,
    { keepHiddenSelection: true },
  );

  const reportFailure = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: error instanceof Error ? error.message : String(error),
      }),
    );
  };

  const submit = async () => {
    if (
      submissionPending.current ||
      saving ||
      editingTaskMissing ||
      !connected ||
      (draft.scheduleMode === "webhook" && !offersWebhooks) ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      tasksQuery.data === null ||
      automaticBaseRefLoading
    )
      return;
    const selection = activeSelection;
    if (
      !draft.title.trim() ||
      !draft.prompt.trim() ||
      !projects.some((project) => project.id === selectedProjectId) ||
      selection === null
    ) {
      reportFailure(gt`Automation is incomplete`, gt`Add a title, prompt, project, and model.`);
      return;
    }
    const sendWebhookSettings = cannotInheritWebhookSettings(
      task?.schedule.type,
      liveTask?.schedule.type,
    );
    if (
      draft.scheduleMode === "webhook" &&
      (sendWebhookSettings || webhookFilterDraftsChanged(draft.savedFilters, draft.filters))
    ) {
      const parsedFilters = parseWebhookFilterDrafts(draft.filters, m);
      if ("error" in parsedFilters) {
        reportFailure(gt`Invalid filter`, parsedFilters.error);
        return;
      }
    }
    const edited = scheduleFromDraft(draft, m, sendWebhookSettings);
    const schedule =
      edited?.type === "webhook" &&
      Equal.equals(
        edited.signature,
        session.task?.schedule.type === "webhook" ? session.task.schedule.signature : null,
      )
        ? { ...edited, signature: undefined }
        : edited;
    if (schedule === null) {
      for (const error of scheduleDraftErrors(draft, m))
        reportFailure(error.title, error.description);
      return;
    }
    if (
      schedule.type === "webhook" &&
      schedule.signature &&
      (!schedule.signature.header ||
        (!schedule.signature.secret &&
          !(liveTask?.schedule.type === "webhook" && liveTask.webhook?.hasSecret)))
    ) {
      reportFailure(gt`Signing secret is required`, gt`Enter the signature header and secret.`);
      return;
    }
    if (
      schedule.type === "interval" &&
      (!Number.isSafeInteger(schedule.everyMs) || schedule.everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS)
    ) {
      reportFailure(gt`Invalid interval`, gt`Enter an interval of at least one minute.`);
      return;
    }
    if (schedule.type === "once" && !offersOnce) {
      reportFailure(
        gt`Once is not available here`,
        gt`This environment runs an older Supaterm. Update it to schedule a one-time task, or pick another schedule.`,
      );
      return;
    }
    if (draft.workspaceMode === "existing_worktree" && !draft.existingWorktreePath.trim()) {
      reportFailure(gt`Checkout path is required`, gt`Enter the path of the checkout to run in.`);
      return;
    }
    const workspaceStrategy = scheduledTaskWorkspaceStrategy({
      mode: draft.workspaceMode,
      baseRef: worktreeBaseRef,
      startFromOrigin: draft.startFromOrigin,
      worktreePath: draft.existingWorktreePath,
      selection: repositorySelection,
    });
    const input: ScheduledTaskUpsertInput = {
      ...(draft.editingId ? { id: draft.editingId as ScheduledTaskId, requireExisting: true } : {}),
      ...(schedule.type === "webhook" && draft.signatureEnabled && schedule.signature === undefined
        ? { requireWebhookSignature: true }
        : {}),
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      enabled: draft.enabled,
      schedule,
      projectId: selectedProjectId as ProjectId,
      threadId: draft.threadId ? (draft.threadId as ThreadId) : null,
      ...(draft.threadId === "" && draft.savedThreadId !== "" ? { unbindThread: true } : {}),
      ...(offersThreadModes ? { threadMode: draft.threadMode } : {}),
      // Only an edited mode is sent, so a stale form keeps a mode changed elsewhere.
      ...(draft.sendMode === (session.task?.sendMode ?? "queue")
        ? {}
        : { sendMode: draft.sendMode }),
      workspaceStrategy,
      modelSelection: selection,
      // Tasks have no mode picker; a mode above the administrator's ceiling would fail every run.
      runtimeMode: clampManagedRuntimeMode(managedPolicy, draft.runtimeMode) ?? draft.runtimeMode,
      ...(offersGateScripts ? { gateScript: draft.gateScript.trim() || null } : {}),
      creationSource: "web",
    };
    // Lock before React renders, and keep successful creates locked until the form closes.
    submissionPending.current = true;
    setSaving(true);
    const result = await upsertTask({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      submissionPending.current = false;
      if (!isAtomCommandInterrupted(result)) {
        reportFailure(gt`Could not save automation`, squashAtomCommandFailure(result));
      }
      return;
    }
    onClose();
  };

  return (
    <Dialog
      open
      // A stray click outside would discard the unsaved draft; Escape and Cancel still close it.
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-w-xl" {...(finalFocus && { finalFocus })}>
        <DialogHeader>
          <DialogTitle>
            {draft.editingId ? <T>Edit automation</T> : <T>New automation</T>}
          </DialogTitle>
          <DialogDescription>
            <T>Run a prompt on a schedule or when a webhook is called.</T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <fieldset disabled={saving || !canOperate} className="space-y-5 pt-2">
            {connected && !canOperate ? (
              <p className="text-sm text-muted-foreground">
                <T>This connection does not have permission to manage automations.</T>
              </p>
            ) : null}
            {!connected ? (
              <p className="text-sm text-muted-foreground" role="status">
                <T>Reconnect this environment before saving.</T>
              </p>
            ) : null}
            {tasksQuery.error ? (
              <p className="text-sm text-destructive wrap-anywhere" role="status">
                {tasksQuery.error}
              </p>
            ) : null}
            {editingTaskMissing ? (
              <p className="text-xs text-destructive wrap-anywhere" role="status">
                <T>This automation no longer exists.</T>
              </p>
            ) : null}
            <FieldGroup
              label={gt({ context: "automation editor section, what the automation does" })`What`}
            >
              <Field label={gt`Name`} htmlFor="scheduled-task-title">
                <Input
                  size="sm"
                  id="scheduled-task-title"
                  dir={textDirection(draft.title)}
                  placeholder={gt`e.g. Check for Sentry issues`}
                  value={draft.title}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, title: event.target.value }))
                  }
                />
              </Field>
              <Field
                label={gt`Prompt`}
                htmlFor="scheduled-task-prompt"
                description={
                  draft.scheduleMode === "webhook"
                    ? gt`Each request runs the prompt. Use ${{ bodyPath: "{{body.path}}" }}, ${{ headerName: "{{headers.name}}" }}, ${{ queryName: "{{query.name}}" }}, ${{ body: "{{body}}" }} or ${{ request: "{{request}}" }} in the prompt; only what it names reaches the agent.`
                    : undefined
                }
              >
                <Textarea
                  size="sm"
                  id="scheduled-task-prompt"
                  className="max-h-64 overflow-y-auto"
                  placeholder={gt`What should the agent do each time this runs?`}
                  dir={markdownProseDirection(draft.prompt)}
                  value={draft.prompt}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, prompt: event.target.value }))
                  }
                />
              </Field>
              <Field label={gt`Model`}>
                <InputGroup className="flex-wrap">
                  <ProviderModelPicker
                    environmentId={environmentId}
                    // The saved selection only seeds new threads; bound runs ignore it.
                    disabled={saving || !connected || draft.threadId !== ""}
                    activeInstanceId={shownInstanceId}
                    model={shownModel}
                    lockedProvider={null}
                    instanceEntries={instanceEntries}
                    modelOptionsByInstance={modelOptionsByInstance}
                    isComposerOwned={false}
                    settingLabel={gt`Model`}
                    size="setting"
                    onInstanceModelChange={(instanceId, model) => {
                      if (
                        instanceId === activeSelection?.instanceId &&
                        model === activeSelection.model
                      )
                        return;
                      setDraft((current) => ({
                        ...current,
                        modelSelection: pickModelSelection(
                          activeSelection,
                          instanceId,
                          model,
                          instanceEntries,
                        ),
                      }));
                    }}
                  />
                  {!draft.threadId && activeSelection && activeEntry ? (
                    <TraitsPicker
                      provider={activeEntry.driverKind}
                      models={activeEntry.models}
                      model={activeModel}
                      modelOptions={activeSelection.options ?? []}
                      allowPromptInjectedEffort={false}
                      disabled={saving || !connected}
                      size="setting"
                      onModelOptionsChange={(options) =>
                        setDraft((current) => ({
                          ...current,
                          modelSelection: createModelSelection(
                            activeInstanceId,
                            activeModel,
                            options,
                          ),
                        }))
                      }
                    />
                  ) : null}
                </InputGroup>
              </Field>
            </FieldGroup>
            <Separator />
            <FieldGroup
              label={gt({ context: "automation editor section, when the automation runs" })`When`}
            >
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label>
                    <T>Schedule</T>
                  </Label>
                  <ToggleGroup
                    aria-label={gt`Schedule type`}
                    value={[draft.scheduleMode]}
                    onValueChange={(values) => {
                      const mode = values[0];
                      if (
                        mode === "webhook" ||
                        mode === "fixed" ||
                        mode === "once" ||
                        mode === "interval"
                      )
                        setDraft((current) => {
                          const suggested =
                            mode === "once" && !current.runAt ? nextLocalHour(Date.now()) : null;
                          return {
                            ...current,
                            scheduleMode: mode,
                            prompt:
                              mode === "webhook" && !current.prompt.trim()
                                ? DEFAULT_WEBHOOK_PROMPT
                                : current.prompt,
                            // Keep the instant too, so an hour that repeats when clocks go back stays exact.
                            ...(suggested === null
                              ? {}
                              : {
                                  ...scheduledRunAtDraft(suggested.toISOString()),
                                }),
                          };
                        });
                    }}
                  >
                    <Toggle value="fixed">
                      <T>At a time</T>
                    </Toggle>
                    {offersOnce || draft.scheduleMode === "once" ? (
                      <Toggle value="once">
                        <T context="schedule type, runs one time">Once</T>
                      </Toggle>
                    ) : null}
                    {offersWebhooks || draft.scheduleMode === "webhook" ? (
                      <Toggle
                        value="webhook"
                        disabled={webhookDenial !== undefined && draft.scheduleMode !== "webhook"}
                      >
                        <T>On webhook</T>
                      </Toggle>
                    ) : null}
                    <Toggle value="interval">
                      <T>Every interval</T>
                    </Toggle>
                  </ToggleGroup>
                </div>

                {webhookDenial && draft.scheduleMode === "webhook" ? (
                  <p className="text-xs text-muted-foreground">{webhookDenial}</p>
                ) : null}
                {draft.scheduleMode === "webhook" ? (
                  <div className="space-y-4">
                    <WebhookEndpointField environmentId={environmentId} task={liveTask} />
                    <WebhookFiltersField
                      filters={draft.filters}
                      onChange={(filters) => setDraft((current) => ({ ...current, filters }))}
                    />
                    <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
                      <CollapsibleTrigger className="-my-1 flex items-center gap-1.5 rounded-sm py-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                        <DisclosureChevron open={advancedOpen} />
                        <T context="disclosure for rarely used webhook options">Advanced</T>
                      </CollapsibleTrigger>
                      <CollapsiblePanel>
                        <div className="pt-3">
                          <div className="ms-1.5 space-y-4 border-s ps-4">
                            <Field
                              label={gt`Duplicate request key`}
                              hint={gt`template, optional`}
                              description={
                                <T>Requests with the same key run only once within 7 days.</T>
                              }
                              htmlFor="scheduled-task-replay-key"
                            >
                              <Input
                                size="sm"
                                id="scheduled-task-replay-key"
                                placeholder="{{headers.delivery-id}}"
                                value={draft.replayKey}
                                onChange={(event) =>
                                  setDraft((current) => ({
                                    ...current,
                                    replayKey: event.target.value,
                                  }))
                                }
                              />
                            </Field>
                            <Field
                              label={gt`Coalesce key`}
                              hint={gt`template, optional`}
                              htmlFor="scheduled-task-coalesce-key"
                            >
                              <Input
                                size="sm"
                                id="scheduled-task-coalesce-key"
                                placeholder="{{body.id}}"
                                value={draft.coalesceKey}
                                onChange={(event) =>
                                  setDraft((current) => ({
                                    ...current,
                                    coalesceKey: event.target.value,
                                  }))
                                }
                              />
                            </Field>
                            <Field
                              label={gt`Coalesce window`}
                              hint={gt`seconds, 10–3600`}
                              description={
                                <T>
                                  Coalescing runs the latest payload once when the window from the
                                  first delivery closes. Empty keys run normally.
                                </T>
                              }
                              htmlFor="scheduled-task-coalesce-window"
                            >
                              <Input
                                size="sm"
                                id="scheduled-task-coalesce-window"
                                type="number"
                                nativeInput
                                min={10}
                                max={3600}
                                placeholder="120"
                                value={draft.coalesceWindowSeconds}
                                onChange={(event) =>
                                  setDraft((current) => ({
                                    ...current,
                                    coalesceWindowSeconds: event.target.value,
                                  }))
                                }
                              />
                            </Field>
                            <div className="flex items-center justify-between gap-4">
                              <div className="min-w-0 space-y-1">
                                <Label htmlFor="scheduled-task-signature">
                                  <T>Require signature</T>
                                </Label>
                                <p className="text-xs text-muted-foreground">
                                  <T>
                                    Reject requests without a valid HMAC-SHA256 signature of the
                                    body.
                                  </T>
                                </p>
                              </div>
                              <Switch
                                id="scheduled-task-signature"
                                checked={draft.signatureEnabled}
                                onCheckedChange={(signatureEnabled) =>
                                  setDraft((current) => ({ ...current, signatureEnabled }))
                                }
                              />
                            </div>
                            {draft.signatureEnabled ? (
                              <div className="grid gap-3 sm:grid-cols-2">
                                <Field label={gt`Header`} htmlFor="scheduled-task-signature-header">
                                  <Input
                                    size="sm"
                                    id="scheduled-task-signature-header"
                                    value={draft.signatureHeader}
                                    onChange={(event) =>
                                      setDraft((current) => ({
                                        ...current,
                                        signatureHeader: event.target.value,
                                      }))
                                    }
                                  />
                                </Field>
                                <Field label={gt`Prefix`} htmlFor="scheduled-task-signature-prefix">
                                  <Input
                                    size="sm"
                                    id="scheduled-task-signature-prefix"
                                    value={draft.signaturePrefix}
                                    placeholder={gt`None`}
                                    onChange={(event) =>
                                      setDraft((current) => ({
                                        ...current,
                                        signaturePrefix: event.target.value,
                                      }))
                                    }
                                  />
                                </Field>
                                <Field
                                  label={gt`Encoding`}
                                  htmlFor="scheduled-task-signature-encoding"
                                >
                                  <Select
                                    value={draft.signatureEncoding}
                                    onValueChange={(value) =>
                                      setDraft((current) => ({
                                        ...current,
                                        signatureEncoding: value === "base64" ? "base64" : "hex",
                                      }))
                                    }
                                  >
                                    <SelectTrigger size="sm" id="scheduled-task-signature-encoding">
                                      <SelectValue>{draft.signatureEncoding}</SelectValue>
                                    </SelectTrigger>
                                    <SelectPopup>
                                      <SelectItem value="hex">hex</SelectItem>
                                      <SelectItem value="base64">base64</SelectItem>
                                    </SelectPopup>
                                  </Select>
                                </Field>
                                <Field label={gt`Secret`} htmlFor="scheduled-task-signature-secret">
                                  <Input
                                    size="sm"
                                    id="scheduled-task-signature-secret"
                                    type="password"
                                    autoComplete="off"
                                    value={draft.signatureSecret}
                                    placeholder={
                                      liveTask?.schedule.type === "webhook" &&
                                      liveTask.webhook?.hasSecret
                                        ? gt`Unchanged`
                                        : gt`Shared secret`
                                    }
                                    onChange={(event) =>
                                      setDraft((current) => ({
                                        ...current,
                                        signatureSecret: event.target.value,
                                      }))
                                    }
                                  />
                                </Field>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </CollapsiblePanel>
                    </Collapsible>
                  </div>
                ) : draft.scheduleMode === "fixed" ? (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex items-center gap-2">
                        <Label htmlFor="scheduled-task-time">
                          <T>Run at</T>
                        </Label>
                        <Input
                          size="sm"
                          type="time"
                          id="scheduled-task-time"
                          nativeInput
                          className="w-32"
                          aria-describedby="scheduled-task-time-zone"
                          value={draft.timeOfDay}
                          onChange={(event) =>
                            setDraft((current) => ({ ...current, timeOfDay: event.target.value }))
                          }
                        />
                        {runAtZone === undefined ? null : (
                          <span className="text-xs text-muted-foreground">{runAtZone}</span>
                        )}
                        <span className="text-xs text-muted-foreground">
                          <T context="precedes the weekdays a schedule runs on">on</T>
                        </span>
                      </div>
                      <ToggleGroup
                        multiple
                        variant="outline"
                        size="sm"
                        aria-label={gt`Days to run`}
                        value={[...draft.weekdays].map(String)}
                        onValueChange={(values) => {
                          if (values.length === 0) return;
                          setDraft((current) => ({
                            ...current,
                            weekdays: new Set(values.map(Number)),
                          }));
                        }}
                      >
                        {WEEKDAY_ORDER.map((day) => (
                          <Toggle key={day} value={String(day)} aria-label={m(WEEKDAY_LABELS[day])}>
                            {m(WEEKDAY_SHORT[day])}
                          </Toggle>
                        ))}
                      </ToggleGroup>
                    </div>
                    <p id="scheduled-task-time-zone" className="text-xs text-muted-foreground">
                      <T>Uses the environment's time zone.</T>
                    </p>
                  </div>
                ) : draft.scheduleMode === "once" ? (
                  <div className="flex items-center gap-2">
                    <Label htmlFor="scheduled-task-run-at">
                      <T context="a date and time">Run on</T>
                    </Label>
                    <Input
                      size="sm"
                      type="datetime-local"
                      id="scheduled-task-run-at"
                      nativeInput
                      className="w-56"
                      value={draft.runAt}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, runAt: event.target.value }))
                      }
                    />
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <Label htmlFor="scheduled-task-interval">
                      <T>Run every</T>
                    </Label>
                    <Input
                      size="sm"
                      type="number"
                      id="scheduled-task-interval"
                      nativeInput
                      min={1}
                      step="any"
                      className="w-24"
                      value={draft.intervalMinutes}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, intervalMinutes: event.target.value }))
                      }
                    />
                    <span className="text-xs text-muted-foreground">
                      {gt`${plural(
                        { count: Number(draft.intervalMinutes) },
                        {
                          one: "minute",
                          other: "minutes",
                        },
                      )}`}
                    </span>
                  </div>
                )}
              </div>
              {offersGateScripts && draft.scheduleMode !== "webhook" ? (
                <Field
                  label={gt`Gate script`}
                  hint={gt`optional`}
                  description={
                    <T>Runs before each scheduled run. The agent starts only if it exits 0.</T>
                  }
                  htmlFor="scheduled-task-gate"
                >
                  <Input
                    size="sm"
                    id="scheduled-task-gate"
                    dir="ltr"
                    placeholder={scheduledTaskGateScriptExample(
                      environment?.serverConfig?.environment.platform.os ?? "linux",
                    )}
                    value={draft.gateScript}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, gateScript: event.target.value }))
                    }
                  />
                </Field>
              ) : null}
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <Label htmlFor="scheduled-task-enabled">
                    <T>Enabled</T>
                  </Label>
                  <p
                    id="scheduled-task-enabled-description"
                    className="text-xs text-muted-foreground"
                  >
                    <T>Paused automations do not run automatically. Run now still works.</T>
                  </p>
                </div>
                <Switch
                  id="scheduled-task-enabled"
                  aria-describedby="scheduled-task-enabled-description"
                  checked={draft.enabled}
                  onCheckedChange={(enabled) => setDraft((current) => ({ ...current, enabled }))}
                />
              </div>
            </FieldGroup>
            <Separator />
            <FieldGroup
              label={gt({ context: "automation editor section, where the automation runs" })`Where`}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={gt`Runs on`} htmlFor="scheduled-task-environment">
                  <Select
                    value={environmentId}
                    disabled={task !== null || saving}
                    onValueChange={(id) => {
                      const next = connectedEnvironments.find(
                        (entry) => entry.environmentId === id,
                      );
                      if (!next) return;
                      setEnvironmentId(next.environmentId);
                      setDraft((current) => ({
                        ...unbindDraftFromThread(current),
                        projectId: defaultAutomationProjectId(
                          projectsOn(next.environmentId),
                          scope,
                        ),
                        modelSelection: null,
                        baseRef: "",
                        startFromOrigin: true,
                        repositories: undefined,
                        existingWorktreePath: "",
                      }));
                    }}
                  >
                    <SelectTrigger id="scheduled-task-environment" size="sm">
                      <SelectValue>
                        <span className="flex min-w-0 items-center gap-2">
                          <EnvironmentMachineIcon
                            kind={resolveEnvironmentMachineKind(environment?.serverConfig ?? null)}
                            className="size-4 shrink-0"
                          />
                          <span
                            className="min-w-0 truncate"
                            dir={environment ? textDirection(environment.label) : undefined}
                          >
                            {environment?.label ?? gt`Unavailable environment`}
                          </span>
                        </span>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {connectedEnvironments.map((entry) => {
                        const { secondary } = settingsScopeEnvironmentLabels(
                          entry,
                          connectedEnvironments,
                        );
                        return (
                          <SelectItem
                            key={entry.environmentId}
                            disabled={
                              draft.scheduleMode === "webhook" &&
                              !entry.serverConfig?.environment.capabilities.webhookTasks
                            }
                            value={entry.environmentId}
                            label={entry.label}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <EnvironmentMachineIcon
                                kind={resolveEnvironmentMachineKind(entry.serverConfig)}
                                className="size-4"
                              />
                              <span className="min-w-0">
                                <span className="block truncate" dir={textDirection(entry.label)}>
                                  {entry.label}
                                </span>
                                {secondary ? (
                                  <span
                                    dir="ltr"
                                    className="block max-w-72 truncate text-xs text-muted-foreground"
                                  >
                                    {secondary}
                                  </span>
                                ) : null}
                              </span>
                            </span>
                          </SelectItem>
                        );
                      })}
                    </SelectPopup>
                  </Select>
                </Field>
                <Field label={gt`Project`} htmlFor="scheduled-task-project">
                  <Select
                    value={selectedProjectId}
                    onValueChange={(projectId) =>
                      setDraft((current) =>
                        changeDraftProject(current, projectId ?? "", session.task),
                      )
                    }
                  >
                    <SelectTrigger size="sm" id="scheduled-task-project">
                      <SelectValue
                        placeholder={gt`Select a project`}
                        dir={selectedProject ? textDirection(selectedProject.title) : undefined}
                      >
                        {selectedProject?.title}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {projects.map((project) => (
                        <SelectItem key={project.id} value={project.id} label={project.title}>
                          <span className="block truncate" dir={textDirection(project.title)}>
                            {project.title}
                          </span>
                          {allProjects.some(
                            (other) =>
                              other.title === project.title &&
                              (other.environmentId !== project.environmentId ||
                                other.id !== project.id),
                          ) ? (
                            <span className="flex max-w-72 text-xs text-muted-foreground">
                              <MiddleTruncate dir="ltr" value={project.workspaceRoot} />
                            </span>
                          ) : null}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </Field>
              </div>
              <Field label={gt`Workspace`} htmlFor="scheduled-task-workspace">
                <Select
                  value={draft.workspaceMode}
                  onValueChange={(value) =>
                    setDraft((current) => ({ ...current, workspaceMode: value as WorkspaceMode }))
                  }
                >
                  <SelectTrigger size="sm" id="scheduled-task-workspace">
                    <SelectValue>{m(WORKSPACE_MODE_LABELS[draft.workspaceMode])}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="worktree">
                      <T>Create a new worktree</T>
                    </SelectItem>
                    <SelectItem value="root">
                      <T>Use the project checkout</T>
                    </SelectItem>
                    <SelectItem value="existing_worktree">
                      <T>Use a specific checkout</T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </Field>
              {draft.workspaceMode === "worktree" ? (
                <Field label={gt`Base branch`} htmlFor="scheduled-task-base-ref">
                  <WorktreeBaseBranchPicker
                    key={`${environmentId}:${selectedProjectId}`}
                    id="scheduled-task-base-ref"
                    environmentId={environmentId}
                    cwd={selectedProject?.workspaceRoot ?? null}
                    value={automaticBaseRefLoading ? "" : worktreeBaseRef}
                    onValueChange={(baseRef) => setDraft((current) => ({ ...current, baseRef }))}
                    startFromOrigin={draft.startFromOrigin}
                    onStartFromOriginChange={(startFromOrigin) =>
                      setDraft((current) => ({ ...current, startFromOrigin }))
                    }
                    disabled={saving || !connected}
                  />
                </Field>
              ) : null}
              {draft.workspaceMode === "worktree" && repositoryChoices !== null ? (
                <ScheduledTaskRepositories
                  choices={repositoryChoices}
                  selection={repositorySelection}
                  onChange={(repositories) => setDraft((current) => ({ ...current, repositories }))}
                />
              ) : null}
              {draft.workspaceMode === "existing_worktree" ? (
                <Field label={gt`Checkout path`} htmlFor="scheduled-task-checkout">
                  <Input
                    size="sm"
                    id="scheduled-task-checkout"
                    dir="ltr"
                    value={draft.existingWorktreePath}
                    placeholder="/path/to/checkout"
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        existingWorktreePath: resolvePastedPath(
                          current.existingWorktreePath,
                          event.target.value,
                        ),
                      }))
                    }
                  />
                </Field>
              ) : null}
              <ScheduledTaskDestination
                environmentId={environmentId}
                projectId={selectedProjectId}
                threadId={draft.threadId ? (draft.threadId as ThreadId) : null}
                threadMode={draft.threadMode}
                disabled={saving || !connected}
                onSelect={(threadId) =>
                  setDraft((current) =>
                    threadId === null
                      ? { ...unbindDraftFromThread(current), threadMode: "new_thread" }
                      : {
                          ...current,
                          threadId,
                          threadMode: offersThreadModes ? current.threadMode : "continue",
                        },
                  )
                }
                onThreadModeChange={
                  offersThreadModes
                    ? (threadMode) =>
                        setDraft((current) => ({
                          ...(threadMode === "new_thread"
                            ? unbindDraftFromThread(current)
                            : current),
                          threadMode,
                        }))
                    : undefined
                }
              />
              {draft.threadMode === "continue" &&
              environment?.serverConfig?.environment.capabilities.scheduledTaskSendMode === true ? (
                <Field
                  label={gt({ context: "how a scheduled task sends its prompt" })`Delivery`}
                  description={m(SCHEDULED_TASK_SEND_MODE_COPY[draft.sendMode].description)}
                  htmlFor="scheduled-task-send-mode"
                >
                  <Select
                    value={draft.sendMode}
                    onValueChange={(value) =>
                      setDraft((current) => ({
                        ...current,
                        sendMode: value as ScheduledTaskSendMode,
                      }))
                    }
                  >
                    <SelectTrigger size="sm" id="scheduled-task-send-mode">
                      <SelectValue>
                        {m(SCHEDULED_TASK_SEND_MODE_COPY[draft.sendMode].label)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {SCHEDULED_TASK_SEND_MODES.map((mode) => (
                        <SelectItem
                          key={mode}
                          value={mode}
                          label={m(SCHEDULED_TASK_SEND_MODE_COPY[mode].label)}
                        >
                          {m(SCHEDULED_TASK_SEND_MODE_COPY[mode].label)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </Field>
              ) : null}
            </FieldGroup>
          </fieldset>
        </DialogPanel>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={saving} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button
            size="sm"
            disabled={
              saving ||
              editingTaskMissing ||
              !connected ||
              (draft.scheduleMode === "webhook" &&
                (!offersWebhooks || (draft.enabled && webhookDenial !== undefined))) ||
              !canOperate ||
              !tasksQuery.data ||
              automaticBaseRefLoading
            }
            onClick={() => void submit()}
          >
            {draft.editingId ? <T>Save automation</T> : <T>Create automation</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
