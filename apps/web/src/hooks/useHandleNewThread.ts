import {
  scopedProjectKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@supaterm/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import type { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import { type AnyRouter, useRouter } from "@tanstack/react-router";
import {
  composerDraftHasUserContent,
  markPromotedDraftThreadByRef,
  type DraftId,
  type DraftThreadEnvMode,
  type DraftThreadState,
  useComposerDraftStore,
} from "../composerDraftStore";
import { hasPendingKeys } from "../components/chat/pendingKeys";
import { countPreparingComposerImages } from "../components/chat/preparingComposerImages";
import { newDraftId, newThreadId } from "../lib/utils";
import {
  orderItemsByPreferredIds,
  resolveScopedNewThreadProjectRef,
} from "../components/Sidebar.logic";
import { openCommandPalette } from "../commandPaletteBus";
import {
  ALL_SIDEBAR_SCOPE,
  buildSidebarProjectPickerEntries,
  hasSidebarEnvironmentFilter,
  resolveSidebarEnvironmentScope,
  type ResolvedSidebarScope,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
import {
  deriveLogicalProjectKeyFromSettings,
  getProjectOrderKey,
  resolveGroupDefaultProject,
  selectProjectGroupingSettings,
  type ProjectGroupingSettings,
} from "@supaterm/client-runtime/state/project-grouping";
import { resolveProjectSettings } from "@supaterm/shared/projectSettings";
import { readProjects, readThreadShell, useProjects, useQuietThreadShell } from "../state/entities";
import {
  draftModelSelectionApplies,
  hasExplicitComposerModelSelection,
  resolveNewDraftStartFromOrigin,
  resolveNewThreadModelSelectionOverride,
  startNewThreadFromContext,
  threadHasStarted,
} from "../lib/chatThreadActions";
import { openNewDraftWorkspace } from "../lib/newDraftWorkspace";
import {
  readNewThreadEnvironmentScope,
  readNewThreadProjectRef,
  readProjectHasReadyProvider,
} from "../lib/newThreadProject";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../state/server";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import { getClientSettings, useClientSettings } from "./useSettings";
import { getLocalStorageItem, useLocalStorage } from "./useLocalStorage";
import * as Schema from "effect/Schema";
import { useAtomValue } from "@effect/atom-react";
import { defaultProjectFallbackReadyAtom, environmentProjects } from "../state/projects";
import { allEnvironmentProjectSnapshotsReadyAtom, knownEnvironmentsAtom } from "../state/shell";
import { useThreadRouteTarget } from "./useThreadRouteTarget";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { resolveNewThreadModelSelection } from "@supaterm/shared/usageLimits";

export const LAST_USED_PROJECT_STORAGE_KEY = "supaterm:last-used-project:v1";
export const lastUsedProjectKeySchema = Schema.NullOr(Schema.String);

export function readLastUsedProjectKey(): string | null {
  try {
    return getLocalStorageItem(LAST_USED_PROJECT_STORAGE_KEY, lastUsedProjectKeySchema);
  } catch {
    return null;
  }
}

interface NewThreadWorkspaceOptions {
  branch?: string | null;
  worktreePath?: string | null;
  envMode?: DraftThreadEnvMode;
  startFromOrigin?: boolean;
  workspaceExplicit?: boolean;
}

function pickExplicitWorkspaceOptions(options: NewThreadWorkspaceOptions | undefined) {
  return {
    ...(options?.branch !== undefined ? { branch: options.branch } : {}),
    ...(options?.worktreePath !== undefined ? { worktreePath: options.worktreePath } : {}),
    ...(options?.envMode !== undefined ? { envMode: options.envMode } : {}),
    ...(options?.startFromOrigin !== undefined ? { startFromOrigin: options.startFromOrigin } : {}),
    ...(options?.envMode !== undefined || options?.startFromOrigin !== undefined
      ? { workspaceExplicit: true }
      : {}),
  };
}

function whenEnvironmentConnects(environmentId: EnvironmentId) {
  return new Promise<void>((resolve) => {
    const stop = appAtomRegistry.subscribe(
      environmentSummaries.connectedEnvironmentIdsAtom,
      (connected) => {
        if (!connected.includes(environmentId)) return;
        stop();
        resolve();
      },
    );
  });
}

export function useNewThreadHandler() {
  return createNewThreadHandler(useRouter());
}

export type NewThreadHandler = ReturnType<typeof createNewThreadHandler>;

export function createNewThreadHandler(router: AnyRouter) {
  const getCurrentRouteTarget = () => {
    const currentRouteParams = router.state.matches[router.state.matches.length - 1]?.params ?? {};
    return resolveThreadRouteTarget(currentRouteParams);
  };

  return (
    projectRef: ScopedProjectRef,
    options?: {
      branch?: string | null;
      worktreePath?: string | null;
      envMode?: DraftThreadEnvMode;
      startFromOrigin?: boolean;
      replace?: boolean;
      /** Keeps Auto routing from moving the draft off the machine `projectRef` names. */
      environmentSelection?: "manual";
      /** Composer text for the draft, set before it shows. A draft with user text keeps it. */
      prompt?: string;
      triagePrompt?: string;
      /**
       * Opens the project's draft for this thread group, which joins the group when sent. It is
       * never the project's ordinary draft, and an ordinary call never opens or changes it.
       */
      group?: ThreadGroup;
      /** The draft starts as a captain when sent. An ordinary call opens an ordinary draft. */
      captain?: boolean;
    },
  ): Promise<{ draftId: DraftId; threadId: ThreadId } | null> => {
    const projects = readProjects();
    const projectGroupingSettings = selectProjectGroupingSettings(getClientSettings());
    // Read at call time; status pushes replace the config map and would recreate every sidebar handler.
    const environmentServerConfigs = appAtomRegistry.get(environmentServerConfigsAtom);
    const targetServerSettings =
      environmentServerConfigs.get(projectRef.environmentId)?.settings ?? DEFAULT_SERVER_SETTINGS;
    const {
      getComposerDraft,
      getDraftSessionByLogicalProjectKey,
      getDraftSession,
      getDraftThread,
      applyStickyState,
      setDraftThreadContext,
      setLogicalProjectDraftThreadId,
      setModelSelection,
      setPrompt,
      setTriagePrompt,
    } = useComposerDraftStore.getState();
    const hasContent = (id: DraftId) =>
      hasPendingKeys(id) ||
      countPreparingComposerImages(id) > 0 ||
      composerDraftHasUserContent(getComposerDraft(id));
    // Never over text the user wrote: a draft can gain some while this awaits.
    const seedPrompt = (draftId: DraftId) => {
      if (!options?.triagePrompt && options?.prompt === undefined) return;
      if (hasContent(draftId)) return;
      if (options.triagePrompt) setTriagePrompt(draftId, options.triagePrompt);
      else if (options.prompt !== undefined) setPrompt(draftId, options.prompt);
    };
    const seedCaptain = (draftId: DraftId, alreadyOpen: boolean) => {
      if (alreadyOpen && options?.captain === undefined) return;
      setDraftThreadContext(draftId, { captain: options?.captain === true });
    };
    const currentRouteTarget = getCurrentRouteTarget();
    const carrySourceShell =
      currentRouteTarget?.kind === "server" ? readThreadShell(currentRouteTarget.threadRef) : null;
    const carrySourceComposer =
      currentRouteTarget && currentRouteTarget.kind !== "linked"
        ? getComposerDraft(
            currentRouteTarget.kind === "server"
              ? currentRouteTarget.threadRef
              : currentRouteTarget.draftId,
          )
        : null;
    const composerActiveProvider = draftModelSelectionApplies(
      carrySourceComposer,
      threadHasStarted(carrySourceShell),
    )
      ? (carrySourceComposer?.activeProvider ?? null)
      : null;
    const composerModelSelection = composerActiveProvider
      ? (carrySourceComposer?.modelSelectionByProvider[composerActiveProvider] ?? null)
      : null;
    const carryModelSelection = composerModelSelection ?? carrySourceShell?.modelSelection ?? null;
    const project = projects.find(
      (candidate) =>
        candidate.id === projectRef.projectId &&
        candidate.environmentId === projectRef.environmentId,
    );
    const projectSettings = resolveProjectSettings(
      targetServerSettings,
      project?.id ?? null,
      project,
      undefined,
      environmentServerConfigs.get(projectRef.environmentId)?.providers,
    );
    const configuredDefaultModelSelection = projectSettings.settings.defaultModelSelection ?? null;
    const fallbackResolution = resolveNewThreadModelSelection({
      defaultSelection:
        configuredDefaultModelSelection ??
        (carryModelSelection || useComposerDraftStore.getState().stickyActiveProvider !== null
          ? null
          : resolveProjectDefaultProviderModelSelection(
              environmentServerConfigs.get(projectRef.environmentId)?.providers ?? [],
              targetServerSettings,
              projectRef.projectId,
            )),
      fallbackSelection: targetServerSettings.fallbackModelSelection ?? null,
      providers: environmentServerConfigs.get(projectRef.environmentId)?.providers ?? [],
      settings: targetServerSettings,
      projectId: projectRef.projectId,
      now: Date.now(),
    });
    const projectDefaultModelSelection = fallbackResolution.fallback
      ? fallbackResolution.selection
      : configuredDefaultModelSelection;
    const defaultRuntimeMode = projectSettings.settings.defaultRuntimeMode;
    const resolveModelSelectionOverride = (destinationDraftId: DraftId) =>
      resolveNewThreadModelSelectionOverride({
        projectDefaultSelection: projectDefaultModelSelection ?? null,
        carrySelection: carryModelSelection,
        carrySourceDraftId:
          currentRouteTarget?.kind === "draft" ? currentRouteTarget.draftId : null,
        destinationDraftId,
      });
    const resolveDefaultWorkspace = () =>
      openNewDraftWorkspace(projectRef, environmentServerConfigs.get(projectRef.environmentId));
    const logicalProjectKey = project
      ? deriveLogicalProjectKeyFromSettings(project, projectGroupingSettings)
      : scopedProjectKey(projectRef);
    const hasBranchOption = options?.branch !== undefined;
    const hasWorktreePathOption = options?.worktreePath !== undefined;
    const hasEnvModeOption = options?.envMode !== undefined;
    const hasStartFromOriginOption = options?.startFromOrigin !== undefined;
    const group = options?.group;
    const environmentOverride = options?.environmentSelection
      ? { environmentSelection: options.environmentSelection }
      : {};
    const storedDraftThread = getDraftSessionByLogicalProjectKey(logicalProjectKey, group?.id);
    const storedDraftThreadRef = storedDraftThread
      ? scopeThreadRef(storedDraftThread.environmentId, storedDraftThread.threadId)
      : null;
    const reusableStoredDraftThread =
      storedDraftThread !== null &&
      storedDraftThread.promotedTo == null &&
      storedDraftThreadRef !== null &&
      readThreadShell(storedDraftThreadRef) === null
        ? storedDraftThread
        : null;
    if (storedDraftThreadRef && reusableStoredDraftThread === null) {
      markPromotedDraftThreadByRef(storedDraftThreadRef);
    }
    const emptyStoredDraftThread =
      reusableStoredDraftThread && !hasContent(reusableStoredDraftThread.draftId)
        ? reusableStoredDraftThread
        : null;
    const latestActiveDraftThread: DraftThreadState | null =
      currentRouteTarget && currentRouteTarget.kind !== "linked"
        ? currentRouteTarget.kind === "server"
          ? getDraftThread(currentRouteTarget.threadRef)
          : getDraftSession(currentRouteTarget.draftId)
        : null;
    if (emptyStoredDraftThread) {
      return (async () => {
        const isDraftAlreadyOpen =
          currentRouteTarget?.kind === "draft" &&
          currentRouteTarget.draftId === emptyStoredDraftThread.draftId;
        const hasExplicitWorkspaceOption =
          hasBranchOption || hasWorktreePathOption || hasEnvModeOption || hasStartFromOriginOption;
        let workspaceContext: NewThreadWorkspaceOptions | null = null;
        let applyProjectFile: ((draftId: DraftId) => void) | null = null;
        if (hasExplicitWorkspaceOption) {
          workspaceContext = pickExplicitWorkspaceOptions(options);
        } else if (!isDraftAlreadyOpen) {
          const defaultWorkspace = resolveDefaultWorkspace();
          applyProjectFile = defaultWorkspace.applyProjectFile;
          workspaceContext = {
            branch: null,
            worktreePath: null,
            ...defaultWorkspace.workspace,
            workspaceExplicit: false,
          };
        }
        if (workspaceContext) {
          setDraftThreadContext(emptyStoredDraftThread.draftId, {
            ...workspaceContext,
            ...(!isDraftAlreadyOpen ? { runtimeMode: defaultRuntimeMode } : {}),
          });
        }
        if (
          !isDraftAlreadyOpen ||
          !hasExplicitComposerModelSelection(getComposerDraft(emptyStoredDraftThread.draftId))
        ) {
          applyStickyState(emptyStoredDraftThread.draftId);
          const modelSelectionOverride = resolveModelSelectionOverride(
            emptyStoredDraftThread.draftId,
          );
          if (modelSelectionOverride) {
            setModelSelection(emptyStoredDraftThread.draftId, modelSelectionOverride, {
              replaceOptions: true,
            });
          }
        }
        // Remapping physical projects clears workspace context; preserve the branch and worktree.
        setLogicalProjectDraftThreadId(
          logicalProjectKey,
          projectRef,
          emptyStoredDraftThread.draftId,
          {
            threadId: emptyStoredDraftThread.threadId,
            ...workspaceContext,
            ...environmentOverride,
            ...(!isDraftAlreadyOpen ? { runtimeMode: defaultRuntimeMode } : {}),
            // Also takes the group's current name.
            ...(group ? { group } : {}),
          },
        );
        const opened = {
          draftId: emptyStoredDraftThread.draftId,
          threadId: emptyStoredDraftThread.threadId,
        };
        seedPrompt(emptyStoredDraftThread.draftId);
        seedCaptain(emptyStoredDraftThread.draftId, isDraftAlreadyOpen);
        applyProjectFile?.(emptyStoredDraftThread.draftId);
        const routeTargetAfterWrites = getCurrentRouteTarget();
        if (
          routeTargetAfterWrites?.kind === "draft" &&
          routeTargetAfterWrites.draftId === emptyStoredDraftThread.draftId
        ) {
          return opened;
        }
        await router.navigate({
          to: "/draft/$draftId",
          params: { draftId: emptyStoredDraftThread.draftId },
          replace: options?.replace ?? false,
        });
        return opened;
      })();
    }

    if (
      latestActiveDraftThread &&
      currentRouteTarget?.kind === "draft" &&
      latestActiveDraftThread.logicalProjectKey === logicalProjectKey &&
      // An open group draft stays that group's draft; an ordinary draft does not become one.
      latestActiveDraftThread.group?.id === group?.id &&
      latestActiveDraftThread.promotedTo == null &&
      !hasContent(currentRouteTarget.draftId)
    ) {
      if (
        hasBranchOption ||
        hasWorktreePathOption ||
        hasEnvModeOption ||
        hasStartFromOriginOption
      ) {
        setDraftThreadContext(currentRouteTarget.draftId, pickExplicitWorkspaceOptions(options));
      }
      setLogicalProjectDraftThreadId(logicalProjectKey, projectRef, currentRouteTarget.draftId, {
        threadId: latestActiveDraftThread.threadId,
        createdAt: latestActiveDraftThread.createdAt,
        runtimeMode: latestActiveDraftThread.runtimeMode,
        ...environmentOverride,
        ...pickExplicitWorkspaceOptions(options),
      });
      seedPrompt(currentRouteTarget.draftId);
      seedCaptain(currentRouteTarget.draftId, true);
      return Promise.resolve({
        draftId: currentRouteTarget.draftId,
        threadId: latestActiveDraftThread.threadId,
      });
    }

    const draftId = newDraftId();
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    return (async () => {
      const defaultWorkspace = options?.envMode === undefined ? resolveDefaultWorkspace() : null;
      const workspace = defaultWorkspace?.workspace ?? {
        envMode: options?.envMode ?? "local",
        startFromOrigin: resolveNewDraftStartFromOrigin({
          envMode: options?.envMode ?? "local",
          newWorktreesStartFromOrigin: projectSettings.settings.newWorktreesStartFromOrigin,
        }),
      };
      setLogicalProjectDraftThreadId(logicalProjectKey, projectRef, draftId, {
        threadId,
        createdAt,
        branch: options?.branch ?? null,
        worktreePath: options?.worktreePath ?? null,
        envMode: workspace.envMode,
        startFromOrigin: options?.startFromOrigin ?? workspace.startFromOrigin,
        ...(options?.envMode !== undefined || options?.startFromOrigin !== undefined
          ? { workspaceExplicit: true }
          : {}),
        runtimeMode: defaultRuntimeMode,
        ...environmentOverride,
        ...(group ? { group } : {}),
      });
      applyStickyState(draftId);
      const modelSelectionOverride = resolveModelSelectionOverride(draftId);
      if (modelSelectionOverride) {
        setModelSelection(draftId, modelSelectionOverride, { replaceOptions: true });
      }
      seedPrompt(draftId);
      defaultWorkspace?.applyProjectFile(draftId);
      await router.navigate({
        to: "/draft/$draftId",
        params: { draftId },
        replace: options?.replace ?? false,
      });
      return { draftId, threadId };
    })();
  };
}

/**
 * Where a new thread lands without other context: the last used project, else the first in
 * the user's sidebar order once the remembered project's environment has had a chance to load.
 */
export function resolveDefaultProjectRef(
  projects: ReturnType<typeof readProjects>,
  projectOrder: readonly string[],
  lastUsedProjectKey: string | null,
  fallbackReady = true,
  groupingSettings?: ProjectGroupingSettings,
): ScopedProjectRef | null {
  const lastUsed = projects.find(
    (project) =>
      project.archivedAt == null &&
      scopedProjectKey(scopeProjectRef(project.environmentId, project.id)) === lastUsedProjectKey,
  );
  if (lastUsed) return scopeProjectRef(lastUsed.environmentId, lastUsed.id);
  if (!fallbackReady) return null;
  const liveProjects = projects.filter((project) => project.archivedAt == null);
  const [firstProject] = orderItemsByPreferredIds({
    items: liveProjects,
    preferredIds: projectOrder,
    getId: getProjectOrderKey,
  });
  if (!firstProject) return null;
  const defaultProject = groupingSettings
    ? resolveGroupDefaultProject(firstProject, liveProjects, groupingSettings)
    : firstProject;
  return scopeProjectRef(defaultProject.environmentId, defaultProject.id);
}

/** The thread or draft the route shows, read when called. */
export function readRouteThreadContext(router: AnyRouter) {
  const params = router.state.matches[router.state.matches.length - 1]?.params ?? {};
  const routeTarget = resolveThreadRouteTarget(params);
  const { getDraftSession, getDraftThread } = useComposerDraftStore.getState();
  return {
    activeThread:
      routeTarget?.kind === "server"
        ? (readThreadShell(routeTarget.threadRef) ?? undefined)
        : undefined,
    activeDraftThread:
      routeTarget?.kind === "server"
        ? getDraftThread(routeTarget.threadRef)
        : routeTarget?.kind === "draft"
          ? getDraftSession(routeTarget.draftId)
          : null,
  };
}

export async function startNewThread(
  router: AnyRouter,
  handleNewThread: NewThreadHandler,
  options?: {
    readonly scope: ResolvedSidebarScope;
    readonly projectGroups: readonly SidebarProjectSnapshot[];
    readonly shiftKey?: boolean;
  },
) {
  const context = readRouteThreadContext(router);
  const scope = options?.scope ?? ALL_SIDEBAR_SCOPE;
  const environmentScope = options
    ? readNewThreadEnvironmentScope(scope.environmentId, scope.excludedEnvironmentIds ?? [])
    : ALL_SIDEBAR_SCOPE;
  const hasEnvironmentFilter = hasSidebarEnvironmentFilter(environmentScope);
  const groups =
    hasEnvironmentFilter && scope.groups.length === 0
      ? (options?.projectGroups ?? [])
      : scope.groups;
  const viewed = context.activeThread ?? context.activeDraftThread;
  const projectRef = options?.shiftKey
    ? null
    : resolveScopedNewThreadProjectRef(
        buildSidebarProjectPickerEntries({
          groups,
          environmentScope,
          preferredProjectRef: viewed
            ? scopeProjectRef(viewed.environmentId, viewed.projectId)
            : null,
          hasReadyProvider: readProjectHasReadyProvider,
        }),
      );
  if (projectRef) {
    await handleNewThread(projectRef);
    return;
  }
  if (hasEnvironmentFilter) {
    openCommandPalette({ open: "new-thread-in" });
    return;
  }
  const lastUsedProjectKey = readLastUsedProjectKey();
  const started = await startNewThreadFromContext({
    ...context,
    defaultProjectRef: resolveDefaultProjectRef(
      readProjects(),
      useUiStateStore.getState().projectOrder,
      lastUsedProjectKey,
      appAtomRegistry.get(defaultProjectFallbackReadyAtom(lastUsedProjectKey)),
      selectProjectGroupingSettings(getClientSettings()),
    ),
    handleNewThread: (ref) => handleNewThread(readNewThreadProjectRef(ref)),
  });
  if (!started) openCommandPalette({ open: "new-thread-in" });
}

export function useNewThreadEnvironmentScope() {
  const environmentId = useUiStateStore((state) => state.sidebarEnvironmentScopeId);
  const excludedEnvironmentIds = useUiStateStore((state) => state.sidebarExcludedEnvironmentIds);
  const environments = useAtomValue(knownEnvironmentsAtom);
  const snapshotsReady = useAtomValue(allEnvironmentProjectSnapshotsReadyAtom);
  const configsReady = useAtomValue(environmentProjects.projectConfigsReadyAtom);
  return resolveSidebarEnvironmentScope({
    environmentId,
    excludedEnvironmentIds,
    environments,
    canClearMissingScope: snapshotsReady && configsReady,
  });
}

export function useHandleNewThread() {
  const projectOrder = useUiStateStore((store) => store.projectOrder);
  const [lastUsedProjectKey] = useLocalStorage(
    LAST_USED_PROJECT_STORAGE_KEY,
    null,
    lastUsedProjectKeySchema,
  );
  const defaultProjectFallbackReady = useAtomValue(
    defaultProjectFallbackReadyAtom(lastUsedProjectKey),
  );
  const routeTarget = useThreadRouteTarget();
  const routeThreadRef = routeTarget?.kind === "server" ? routeTarget.threadRef : null;
  const routeDraftId = routeTarget?.kind === "draft" ? routeTarget.draftId : null;
  const activeThread = useQuietThreadShell(routeThreadRef);
  const getDraftThread = useComposerDraftStore((store) => store.getDraftThread);
  const activeDraftThread = useComposerDraftStore(() =>
    routeTarget && routeTarget.kind !== "linked"
      ? routeTarget.kind === "server"
        ? getDraftThread(routeTarget.threadRef)
        : useComposerDraftStore.getState().getDraftSession(routeTarget.draftId)
      : null,
  );
  const projects = useProjects();
  const handleNewThread = useNewThreadHandler();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const defaultProjectRef = resolveDefaultProjectRef(
    projects,
    projectOrder,
    lastUsedProjectKey,
    defaultProjectFallbackReady,
    groupingSettings,
  );

  return {
    activeDraftThread,
    activeThread,
    defaultProjectRef,
    defaultProjectFallbackReady,
    handleNewThread,
    routeDraftId,
    routeThreadRef,
  };
}
