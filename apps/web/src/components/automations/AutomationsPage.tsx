import { useAtomValue } from "@effect/atom-react";
import { connectionStatusTitle } from "@supaterm/client-runtime/connection";
import type { LiveScheduledTask } from "@supaterm/client-runtime/state/server";
import { isServerConfigPending } from "@supaterm/client-runtime/state/shared-settings";
import {
  SCHEDULED_TASK_TEMPLATES,
  type ScheduledTaskTemplate,
} from "@supaterm/client-runtime/scheduled-task-templates";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  AlarmClockIcon,
  ArrowRightIcon,
  CalendarClockIcon,
  CircleAlertIcon,
  Clock3Icon,
  FlaskIcon,
  GitBranchIcon,
  ListChecksIcon,
  MessageSquareIcon,
  PackageIcon,
  PlusIcon,
} from "@supaterm/icons";
import { T, useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScheduledTask } from "@supaterm/contracts/scheduledTask";

import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import { PageEmptyState, PageEmptyTile, PageEmptyTiles } from "../PageEmptyState";
import { projectGroupMemberKeys, type SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import {
  useEnvironments,
  usePrimaryEnvironmentId,
  type EnvironmentPresentation,
} from "../../state/environments";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { ScopeSentence } from "../settings/ScopeSentence";
import { selectScopedSettingsEnvironments } from "../settings/scopedSettings";
import { resolveSettingsScope, type ResolvedSettingsScope } from "../settings/settingsScope";
import { SettingsGroup } from "../settings/SettingsGroup";
import { settingsScopeEnvironmentLabel } from "../settings/settingsScopeAxis";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { AutomationEditorDialog } from "./AutomationEditorDialog";
import { automationActionsId, AutomationTable, AutomationTableSkeleton } from "./AutomationTable";
import {
  automationsScopeSearch,
  matchesAutomationScope,
  scheduleSummary,
  type AutomationTemplate,
} from "./automations.logic";

const route = getRouteApi("/_chat/automations");

/**
 * Every environment's scheduled tasks in one list. The project and environment
 * scope narrows both the list and where a new automation can be created.
 */
export function AutomationsPage() {
  const gt = useGT();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const groups = useSettingsProjectGroups();
  const { environments: availableEnvironments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const scope = resolveSettingsScope(search, groups, availableEnvironments);
  const {
    environments,
    connectedEnvironments,
    environment: defaultEnvironment,
  } = selectScopedSettingsEnvironments(scope, availableEnvironments, primaryEnvironmentId);
  const writableEnvironmentIds = useEnvironmentsWithScope(
    connectedEnvironments,
    AuthOrchestrationOperateScope,
  );
  const writableEnvironments = connectedEnvironments.filter((entry) =>
    writableEnvironmentIds.has(entry.environmentId),
  );
  const creationEnvironment =
    writableEnvironments.find(
      (entry) => entry.environmentId === defaultEnvironment?.environmentId,
    ) ?? writableEnvironments[0];
  const projectByKey = new Map(
    groups.flatMap((group) =>
      [...projectGroupMemberKeys(group)].map((key) => [key, group] as const),
    ),
  );
  const [editor, setEditor] = useState<{
    environmentId: EnvironmentId;
    task: ScheduledTask | null;
    finalFocus?: () => boolean;
    template?: AutomationTemplate | undefined;
  } | null>(null);
  const openForEdit = (environmentId: EnvironmentId, task: ScheduledTask) => {
    setEditor({ environmentId, task });
  };
  const openForCreate = (environmentId: EnvironmentId, template?: AutomationTemplate) => {
    if (readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      setEditor({ environmentId, task: null, template });
    }
  };
  const hasTaskLink = search.environmentId !== undefined || search.taskId !== undefined;
  const closeEditor = async () => {
    if (hasTaskLink) await navigate({ search: automationsScopeSearch, replace: true });
    setEditor(null);
  };
  const showProject = scope.kind !== "project" && scope.kind !== "checkout";
  const linkEnvironmentId = search.environmentId ?? defaultEnvironment?.environmentId;
  const states = useAutomationEnvironmentStates(environments, scope);
  const empty =
    states.some((state) => state.tasks?.length === 0) &&
    states.every((state) => state.offline || state.error !== null || state.tasks?.length === 0);
  const firstRun =
    empty && !hasTaskLink && scope.kind === "all" && !states.some((state) => state.hasAnyTask);
  const linkedState = states.find((state) => state.environment.environmentId === linkEnvironmentId);
  const linkedTask =
    search.taskId === undefined
      ? undefined
      : linkedState?.tasks?.find((task) => task.id === search.taskId);
  const linkUnavailable =
    search.taskId !== undefined &&
    linkedState?.tasks !== undefined &&
    linkedState.error === null &&
    linkedTask === undefined;
  const link = search.taskId === undefined ? null : `${linkEnvironmentId ?? ""}:${search.taskId}`;
  // A `taskId` link opens its editor once, the first time the task loads. The editor then owns
  // the session until close, so a disconnect that drops the task cannot drop unsaved edits.
  // An editor the user already opened wins: a late-loading link must not replace its draft.
  const [openedLink, setOpenedLink] = useState<string | null>(null);
  if (link === null && openedLink !== null) setOpenedLink(null);
  if (
    link !== null &&
    linkedState &&
    linkedTask &&
    !linkedTask.togglePending &&
    openedLink !== link
  ) {
    setOpenedLink(link);
    if (editor === null) {
      const actionsId = automationActionsId(linkedState.environment.environmentId, linkedTask.id);
      setEditor({
        environmentId: linkedState.environment.environmentId,
        task: linkedTask,
        finalFocus: () => {
          // Removing the task link can rebuild the list. Focus the row after React commits so it
          // scrolls into view.
          queueMicrotask(() => {
            const actions = document.getElementById(actionsId);
            if (actions && !actions.matches(":disabled")) actions.focus();
          });
          return false;
        },
      });
    }
  }

  return (
    <SidebarInset
      {...workspaceAreaProps("automations", 1, gt`Automations`)}
      role="main"
      className="min-h-0 overflow-hidden overscroll-y-none isolate"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        <WorkspacePageHeader electron={isElectron}>
          <WorkspaceBreadcrumb ariaLabel={gt`Automations breadcrumb`} className="min-w-0 flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1>
                <T>Automations</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {firstRun && creationEnvironment ? null : (
            <Button
              variant="default"
              disabled={!creationEnvironment}
              onClick={() =>
                creationEnvironment && openForCreate(creationEnvironment.environmentId)
              }
            >
              <PlusIcon />
              <T>New automation</T>
            </Button>
          )}
        </WorkspacePageHeader>

        <div className="topbar-scroll-fade scrollbar-gutter-both flex-1 overflow-y-auto">
          <WorkspacePageContainer width="wide">
            {firstRun ? null : (
              <ScopeSentence
                lead={gt`Showing automations for`}
                presentation="filters"
                value={search}
                scope={scope}
                groups={groups}
                environments={availableEnvironments}
                onChange={(next) => void navigate({ search: automationsScopeSearch(next) })}
              />
            )}
            {linkUnavailable ? (
              <SettingsGroup>
                <AutomationUnavailableNotice />
              </SettingsGroup>
            ) : null}
            {scope.kind === "unavailable" ? (
              <p className="text-sm text-muted-foreground">{scope.message}</p>
            ) : states.length > 1 ? (
              <AutomationEnvironmentList
                states={states}
                projectByKey={projectByKey}
                showProject={showProject}
                onEdit={openForEdit}
              />
            ) : states[0] ? (
              <AutomationEnvironmentSection
                state={states[0]}
                projectByKey={projectByKey}
                showProject={showProject}
                onEdit={openForEdit}
              />
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Clock3Icon />
                  </EmptyMedia>
                  <EmptyTitle>
                    <T>No environments available</T>
                  </EmptyTitle>
                  <EmptyDescription>
                    <T>Connect an environment to manage automations.</T>
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
            {empty ? (
              <NoAutomationsNotice
                filtered={states.some((state) => state.hasAnyTask)}
                primaryAction={firstRun}
                creationEnvironment={creationEnvironment}
                onCreate={openForCreate}
              />
            ) : null}
          </WorkspacePageContainer>
        </div>
      </div>
      {editor ? (
        <AutomationEditorDialog
          key={`${editor.environmentId}:${editor.task?.id ?? "new"}`}
          initialEnvironmentId={editor.environmentId}
          finalFocus={editor.finalFocus}
          task={editor.task}
          template={editor.template}
          scope={scope}
          connectedEnvironments={writableEnvironments}
          onClose={closeEditor}
        />
      ) : null}
    </SidebarInset>
  );
}

interface AutomationEnvironmentState {
  readonly environment: EnvironmentPresentation;
  readonly connected: boolean;
  readonly offline: boolean;
  readonly tasks: readonly LiveScheduledTask[] | undefined;
  readonly hasAnyTask: boolean;
  readonly timeZone: string | undefined;
  readonly error: string | null;
}

/** Each environment's scheduled tasks in the scope, from its live subscription while connected. */
function useAutomationEnvironmentStates(
  environments: readonly EnvironmentPresentation[],
  scope: ResolvedSettingsScope,
) {
  const messages = useMessages();
  return useAtomValue(
    Atom.make((get) =>
      environments.map((environment): AutomationEnvironmentState => {
        const connected =
          environment.connection.phase === "connected" && environment.serverConfig !== null;
        const query = connected
          ? get(
              serverEnvironment.scheduledTasksLive({
                environmentId: environment.environmentId,
                input: {},
              }),
            )
          : null;
        const data = query === null ? null : AsyncResult.getOrElse(query, () => null);
        return {
          environment,
          connected,
          offline: !connected && !isServerConfigPending(environment),
          hasAnyTask: (data?.tasks.length ?? 0) > 0,
          tasks: data?.tasks.filter((task) =>
            matchesAutomationScope(scope, environment.environmentId, task.projectId),
          ),
          timeZone: data?.timeZone,
          error:
            query?._tag === "Failure" ? formatEnvironmentQueryError(query.cause, messages) : null,
        };
      }),
    ),
  );
}

interface AutomationListProps {
  readonly projectByKey: ReadonlyMap<string, SidebarProjectSnapshot>;
  readonly showProject: boolean;
  readonly onEdit: (environmentId: EnvironmentId, task: ScheduledTask) => void;
}

/**
 * With several environments, every loaded automation shares one table; the
 * rest fold into one status line each for empty, loading, failed, and
 * disconnected environments.
 */
function AutomationEnvironmentList({
  states,
  projectByKey,
  showProject,
  onEdit,
}: AutomationListProps & { readonly states: readonly AutomationEnvironmentState[] }) {
  const messages = useMessages();
  const gt = useGT();
  const environments = states.map((state) => state.environment);
  const loaded = states.flatMap(({ environment, connected, tasks, timeZone, error }) =>
    connected && error === null && tasks ? [{ environment, tasks, timeZone }] : [],
  );
  const entries = loaded.flatMap(({ environment, tasks, timeZone }) =>
    tasks.map((task) => ({
      environmentId: environment.environmentId,
      environmentLabel: settingsScopeEnvironmentLabel(environment, environments),
      task,
      timeZone,
      project: projectByKey.get(`${environment.environmentId}:${task.projectId}`) ?? null,
    })),
  );
  const notConnected: string[] = [];
  const loading: string[] = [];
  const failed: string[] = [];
  const empty: string[] = [];
  for (const { environment, offline, tasks, error } of states) {
    const label = settingsScopeEnvironmentLabel(environment, environments);
    if (offline) {
      notConnected.push(`${label} (${connectionStatusTitle(environment.connection, messages)})`);
    } else if (error !== null) {
      failed.push(`${label}: ${error}`);
    } else if (!tasks) {
      loading.push(label);
    } else if (tasks.length === 0 && entries.length > 0) {
      empty.push(label);
    }
  }
  const summaries = [
    [notConnected, gt`Not connected: ${{ environments: notConnected.join(", ") }}`],
    [loading, gt`Loading automations on ${{ environments: loading.join(", ") }}`],
    [failed, gt`Could not load automations: ${{ environments: failed.join(", ") }}`],
    [empty, gt`No automations on ${{ environments: empty.join(", ") }}`],
  ] as const;

  return (
    <>
      {entries.length > 0 ? (
        <SettingsGroup>
          <AutomationTable
            entries={entries}
            showProject={showProject}
            showEnvironment
            onEdit={onEdit}
          />
        </SettingsGroup>
      ) : null}
      {summaries.map(([labels, summary]) => {
        if (labels.length === 0) return null;
        return (
          <Tooltip key={summary}>
            <TooltipTrigger
              render={<p className="truncate px-1 text-xs text-muted-foreground" role="status" />}
            >
              {summary}
            </TooltipTrigger>
            <TooltipPopup>{summary}</TooltipPopup>
          </Tooltip>
        );
      })}
    </>
  );
}

function AutomationEnvironmentSection({
  state: { environment, offline, tasks, timeZone, error },
  projectByKey,
  showProject,
  onEdit,
}: AutomationListProps & { readonly state: AutomationEnvironmentState }) {
  const gt = useGT();
  if (tasks?.length === 0) return null;
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={environment.label}>
      <h2 className="sr-only">{environment.label}</h2>
      <SettingsGroup>
        {offline ? (
          <AutomationNotice
            title={gt`Environment disconnected`}
            description={gt`Reconnect ${{ environment: environment.label }} to view its automations.`}
          />
        ) : error !== null ? (
          <AutomationNotice title={gt`Could not load automations`} description={error} error />
        ) : !tasks ? (
          <div role="status" aria-label={gt`Loading automations`}>
            <span className="sr-only">
              <T>Loading automations…</T>
            </span>
            <AutomationTableSkeleton />
          </div>
        ) : (
          <AutomationTable
            entries={tasks.map((task) => ({
              environmentId: environment.environmentId,
              environmentLabel: environment.label,
              task,
              timeZone,
              project: projectByKey.get(`${environment.environmentId}:${task.projectId}`) ?? null,
            }))}
            showProject={showProject}
            showEnvironment={false}
            onEdit={onEdit}
          />
        )}
      </SettingsGroup>
    </section>
  );
}

function AutomationUnavailableNotice() {
  const gt = useGT();
  return (
    <AutomationNotice
      title={gt`Automation unavailable`}
      description={gt`This automation no longer exists or is outside the selected project.`}
    />
  );
}

function NoAutomationsNotice({
  filtered,
  primaryAction,
  creationEnvironment,
  onCreate,
}: {
  readonly filtered: boolean;
  readonly primaryAction: boolean;
  readonly creationEnvironment: EnvironmentPresentation | undefined;
  readonly onCreate: (environmentId: EnvironmentId, template?: AutomationTemplate) => void;
}) {
  const gt = useGT();
  return (
    <>
      <PageEmptyState
        className="py-8"
        icon={<CalendarClockIcon />}
        title={filtered ? gt`No automations` : gt`No automations yet`}
        description={
          filtered
            ? gt`No automations match this environment and project selection.`
            : gt`An automation runs a prompt on a schedule, in a project checkout or a new worktree, and shows up in the sidebar as a thread when it runs.`
        }
      >
        {creationEnvironment ? (
          <Button
            variant={primaryAction ? "default" : "outline"}
            aria-label={gt`New automation on ${{ environment: creationEnvironment.label }}`}
            onClick={() => onCreate(creationEnvironment.environmentId)}
          >
            <PlusIcon />
            <T>New automation</T>
          </Button>
        ) : null}
      </PageEmptyState>
      {!filtered && creationEnvironment ? (
        <AutomationTemplates
          onUse={(template) => onCreate(creationEnvironment.environmentId, template)}
        />
      ) : null}
      {!filtered ? (
        <PageEmptyTiles title={gt`How a run works`} wide>
          <PageEmptyTile
            plain
            icon={<AlarmClockIcon />}
            title={gt`On schedule`}
            description={gt`The automation starts at its scheduled time as long as the environment is running.`}
          />
          <PageEmptyTile
            plain
            icon={<GitBranchIcon />}
            title={gt`In its workspace`}
            description={gt`A project checkout or a fresh worktree, with the model you chose.`}
          />
          <PageEmptyTile
            plain
            icon={<MessageSquareIcon />}
            title={gt`As a thread`}
            description={gt`It lands in the sidebar as a thread, like any other run.`}
          />
        </PageEmptyTiles>
      ) : null}
    </>
  );
}

const TEMPLATE_ICONS: Record<ScheduledTaskTemplate["id"], ReactNode> = {
  "dependency-check": <PackageIcon />,
  "triage-issues": <ListChecksIcon />,
  "flaky-tests": <FlaskIcon />,
};

function AutomationTemplates({
  onUse,
}: {
  readonly onUse: (template: AutomationTemplate) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);

  return (
    <PageEmptyTiles title={gt`Start from an example`} wide>
      {SCHEDULED_TASK_TEMPLATES.map((template) => (
        <PageEmptyTile
          key={template.id}
          icon={TEMPLATE_ICONS[template.id]}
          title={messages(template.title)}
          description={messages(template.description)}
          aside={
            <Badge variant="secondary">
              {scheduleSummary(template.schedule, timestampFormat, undefined, undefined, messages)}
            </Badge>
          }
        >
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              onUse({
                title: messages(template.title),
                prompt: template.description,
                schedule: template.schedule,
              })
            }
          >
            <T>Use template</T>
            <ArrowRightIcon />
          </Button>
        </PageEmptyTile>
      ))}
    </PageEmptyTiles>
  );
}

function AutomationNotice({
  title,
  description,
  error = false,
}: {
  readonly title: string;
  readonly description: string;
  readonly error?: boolean;
}) {
  const Icon = error ? CircleAlertIcon : Clock3Icon;
  return (
    <div className="flex min-h-36 flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-5">
      <div className="flex min-w-0 items-start gap-3" role="status">
        <Icon
          aria-hidden
          className={`mt-0.5 size-4 shrink-0 ${error ? "text-destructive" : "text-muted-foreground"}`}
        />
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-sm font-medium">{title}</h3>
          <p className="max-w-[65ch] text-xs leading-5 text-muted-foreground wrap-anywhere">
            {description}
          </p>
        </div>
      </div>
    </div>
  );
}
