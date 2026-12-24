import { textDirection } from "~/textDirection";
import { T, useGT } from "gt-react";
import type { DraftId } from "~/composerDraftStore";
import {
  useComposerDraftStore,
  composerDraftHasUserContent,
  draftThreadHasOpenPreview,
} from "~/composerDraftStore";
import type { ScopedProjectRef } from "@supaterm/contracts";
import { scopedProjectKey, scopeProjectRef } from "@supaterm/client-runtime/environment";
import { isScratchProject } from "@supaterm/client-runtime/state/projects";
import {
  CheckIcon,
  ChevronDownIcon,
  FolderIcon,
  FolderPlusIcon,
  MessageSquareMoreIcon,
} from "@supaterm/icons";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useRef, useState } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { useComposerHandleContext } from "~/composerHandleContext";
import { shortcutLabelForCommand } from "~/keybindings";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useOrderWhileOpen } from "~/hooks/useOrderWhileOpen";
import { useProjectPin } from "~/hooks/useProjectGroupUpdate";
import { useScratchProject } from "~/hooks/useScratchProject";
import { useClientSettings } from "~/hooks/useSettings";
import { usePickerShortcuts } from "~/hooks/usePickerShortcuts";
import { moveDraftToProject, resolveNewDraftWorkspace } from "~/lib/newDraftWorkspace";
import { readNewThreadProject } from "~/lib/newThreadProject";
import {
  deriveLogicalProjectKeyFromSettings,
  groupIconFallbacks,
  pickableProjectGroups,
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@supaterm/client-runtime/state/project-grouping";
import { buildSidebarProjectPickerEntries } from "~/sidebarProjectGrouping";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { ProjectFavicon } from "../ProjectFavicon";
import { isProjectPinShortcut, ProjectPinButton } from "../ProjectPinButton";
import { useSortedProjectGroups } from "../CommandPaletteLookups";
import { useVirtualizedCombobox, VirtualizedComboboxList } from "../VirtualizedComboboxList";
import {
  Combobox,
  ComboboxTrigger,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxItem,
  ComboboxEmpty,
} from "../ui/combobox";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Separator } from "../ui/separator";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Kbd } from "../ui/kbd";
import { ComposerControl } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";
import { normalizeSearchQuery, scoreQueryMatch } from "@supaterm/shared/searchRanking";

// Menu value for "No project"; real entries are keyed by logical project key.
const NO_PROJECT_VALUE = "no-project";
const ADD_PROJECT_VALUE = "add-project";

function DraftProjectLabel({ value }: { readonly value: string }) {
  return (
    <span data-composer-label="kept" className="min-w-0 max-w-60">
      <MiddleTruncate value={value} showTitle={false} className="w-full" />
    </span>
  );
}

interface DraftProjectPickerProps {
  readonly draftId: DraftId | null;
  readonly activeProjectRef: ScopedProjectRef | null;
  readonly activeProjectTitle: string | null;
  readonly isSendInFlight: () => boolean;
}

// The picker's handlers pass catalog entries to plain functions after later hooks, so the
// catalog is derived in its own hook, where the compiler can cache it.
function useDraftProjectCatalog(activeProjectRef: ScopedProjectRef | null) {
  const projects = useProjects();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const projectGroups = useSortedProjectGroups(environmentLabelById);
  const projectPickerEntries = buildSidebarProjectPickerEntries({
    groups: pickableProjectGroups(projectGroups),
    preferredProjectRef: activeProjectRef,
  });
  return {
    projects,
    environments,
    primaryEnvironmentId,
    projectGroupingSettings,
    projectGroups,
    projectPickerEntries,
    projectEntryByKey: new Map(
      projectPickerEntries.map((entry) => [entry.group.projectKey, entry] as const),
    ),
  };
}

/** The composer strip's project control for a new draft; it retargets the draft in place. */
export function DraftProjectPicker({
  draftId,
  activeProjectRef,
  activeProjectTitle,
  isSendInFlight,
}: DraftProjectPickerProps) {
  const gt = useGT();
  const {
    projects,
    environments,
    primaryEnvironmentId,
    projectGroupingSettings,
    projectGroups,
    projectPickerEntries,
    projectEntryByKey,
  } = useDraftProjectCatalog(activeProjectRef);
  const getComposerDraft = useComposerDraftStore((store) => store.getComposerDraft);
  const openAddProject = () => openCommandPalette({ open: "add-project", draftId });
  const { scratchEnvironmentId, scratchWorkspaceRootFor, openScratchProject } = useScratchProject();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const projectPickerShortcut = shortcutLabelForCommand(keybindings, "projectPicker.toggle");
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectQuery, setProjectQuery] = useState("");
  const composerRef = useComposerHandleContext();
  const composerMenuProps = useComposerMenuProps();
  const pickerRef = useRef<HTMLDivElement>(null);
  const combobox = useVirtualizedCombobox();
  const { canPinProjectGroup, toggleProjectGroupPin } = useProjectPin();

  const activeProjectGroup =
    activeProjectRef === null
      ? null
      : (projectGroups.find((group) =>
          group.memberProjectRefs.some(
            (projectRef) => scopedProjectKey(projectRef) === scopedProjectKey(activeProjectRef),
          ),
        ) ?? null);
  const activeProjectKey = activeProjectGroup?.projectKey ?? "";
  const canChooseProject = projectPickerEntries.length > 0;
  // The project that hosts threads without a project appears once, as the
  // "No project" item, not as a project row.
  const menuEntries = projectPickerEntries.filter(
    ({ targetProject }) =>
      !isScratchProject(targetProject, scratchWorkspaceRootFor(targetProject.environmentId)),
  );
  const activeProject =
    activeProjectRef === null
      ? null
      : (projects.find(
          (project) =>
            project.environmentId === activeProjectRef.environmentId &&
            project.id === activeProjectRef.projectId,
        ) ?? null);
  const resolvedProjectTitle = activeProject
    ? resolveProjectDisplayTitle(activeProject, projects, projectGroupingSettings)
    : activeProjectTitle;
  const scratchTargetEnvironmentId = scratchEnvironmentId(
    activeProjectRef?.environmentId ?? primaryEnvironmentId,
  );
  const scratchWorkspaceRoot = scratchWorkspaceRootFor(scratchTargetEnvironmentId);
  const isScratchDraft =
    activeProject !== null && isScratchProject(activeProject, scratchWorkspaceRoot);

  // The draft can move elsewhere while the no-project home is still being
  // opened; a stale continuation must not retarget it again.
  const latestTargetRef = useRef({ draftId, activeProjectKey, scratchTargetEnvironmentId });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed draft target to a ref that async no-project continuations check for staleness
  useEffect(() => {
    latestTargetRef.current = { draftId, activeProjectKey, scratchTargetEnvironmentId };
  }, [activeProjectKey, scratchTargetEnvironmentId, draftId, latestTargetRef]);
  // Project selection changes the target of the open draft in place. The
  // prompt stays in the same composer session, so the sidebar only gets a
  // draft row if the user later navigates away.
  const openProjectDraft = useNewThreadHandler();
  // Each choice takes a new request, so one still waiting on its project's
  // defaults or folder yields to a later choice, even one that keeps the
  // current project.
  const moveRequestRef = useRef(0);
  const selectProject = (project: (typeof projects)[number], logicalProjectKey: string) => {
    if (!draftId) {
      return;
    }
    const moveRequest = ++moveRequestRef.current;
    const projectRef = scopeProjectRef(project.environmentId, project.id);
    if (
      !composerDraftHasUserContent(getComposerDraft(draftId)) &&
      draftThreadHasOpenPreview(useComposerDraftStore.getState().getDraftSession(draftId))
    ) {
      return openProjectDraft(projectRef);
    }
    const serverConfig = environments.find(
      (environment) => environment.environmentId === project.environmentId,
    )?.serverConfig;
    return resolveNewDraftWorkspace(projectRef, serverConfig).then((workspace) => {
      // A send that started meanwhile goes to the project still shown.
      if (moveRequestRef.current !== moveRequest || isSendInFlight()) {
        return;
      }
      moveDraftToProject({
        draftId,
        project,
        logicalProjectKey,
        workspace,
      });
    });
  };
  // Moves the draft to No project. Focus goes to the prompt unless the user has
  // already moved it elsewhere while the folder was being prepared.
  const startScratch = async () => {
    const moveRequest = ++moveRequestRef.current;
    if (scratchTargetEnvironmentId === null || isScratchDraft) {
      return;
    }
    const requested = { draftId, activeProjectKey, scratchTargetEnvironmentId };
    const project = await openScratchProject(scratchTargetEnvironmentId);
    const latest = latestTargetRef.current;
    if (
      !project ||
      moveRequestRef.current !== moveRequest ||
      latest.draftId !== requested.draftId ||
      latest.activeProjectKey !== requested.activeProjectKey ||
      latest.scratchTargetEnvironmentId !== requested.scratchTargetEnvironmentId
    ) {
      return;
    }
    await selectProject(
      project,
      deriveLogicalProjectKeyFromSettings(project, projectGroupingSettings),
    );
    const activeElement = document.activeElement;
    if (activeElement === document.body || pickerRef.current?.contains(activeElement)) {
      composerRef?.current?.focusAtEnd();
    }
  };

  const noProjectItem =
    scratchWorkspaceRoot === null ? undefined : { value: NO_PROJECT_VALUE, label: gt`No project` };
  // Pinning from a row keeps rows in place while the picker is open.
  const pickerItems = useOrderWhileOpen(
    [
      ...(noProjectItem ? [noProjectItem] : []),
      ...menuEntries.map(({ group }) => ({ value: group.projectKey, label: group.displayName })),
      { value: ADD_PROJECT_VALUE, label: gt`Add project` },
    ],
    (item) => item.value,
    projectMenuOpen,
  );
  const pickerQuery = normalizeSearchQuery(projectQuery);
  const filteredPickerItems = pickerQuery
    ? pickerItems
        .flatMap((item) => {
          const entry = projectEntryByKey.get(item.value);
          const searchText = [
            item.label,
            ...(entry?.group.memberProjects.map((project) => project.workspaceRoot) ?? []),
          ]
            .join(" ")
            .toLowerCase();
          const score = scoreQueryMatch({
            value: searchText,
            query: pickerQuery,
            exactBase: 0,
            prefixBase: 10,
            boundaryBase: 20,
            includesBase: 40,
            fuzzyBase: 100,
          });
          return score === null ? [] : [{ item, score }];
        })
        .toSorted((left, right) => left.score - right.score)
        .map((result) => result.item)
    : pickerItems;
  const pickerItemByValue = new Map(pickerItems.map((item) => [item.value, item] as const));
  const pickerValues = pickerItems.map((item) => item.value);
  const filteredPickerValues = filteredPickerItems.map((item) => item.value);
  const selectedPickerValue = isScratchDraft ? NO_PROJECT_VALUE : activeProjectKey;
  const selectedPickerIndex = pickerValues.indexOf(selectedPickerValue);
  const pinShortcutLabel = shortcutLabelForCommand(keybindings, "thread.pin");
  const selectPickerItem = (item: (typeof pickerItems)[number]) => {
    if (item.value === ADD_PROJECT_VALUE) {
      openAddProject();
      return;
    }
    if (item.value === NO_PROJECT_VALUE) {
      void startScratch();
      return;
    }
    const entry = projectEntryByKey.get(item.value);
    if (!entry) {
      return;
    }
    if (item.value === activeProjectKey) {
      moveRequestRef.current += 1;
      return;
    }
    const machinePicked =
      draftId !== null &&
      useComposerDraftStore.getState().getDraftSession(draftId)?.environmentSelection === "manual";
    void selectProject(
      machinePicked ? entry.targetProject : readNewThreadProject(entry.targetProject),
      entry.group.projectKey,
    );
  };
  const projectJumpLabels = usePickerShortcuts({
    picker: "project",
    open: projectMenuOpen,
    items: filteredPickerItems.filter((item) => projectEntryByKey.has(item.value)),
    fixedChoice: noProjectItem
      ? { item: noProjectItem, command: "projectPicker.noProject" }
      : undefined,
    keybindings,
    onSelect: (item) => {
      selectPickerItem(item);
      setProjectMenuOpen(false);
      setProjectQuery("");
      composerRef?.current?.focusAtEnd();
    },
  });
  const triggerLabel = isScratchDraft
    ? gt`No project`
    : (resolvedProjectTitle ?? gt`Choose a project`);

  if (!canChooseProject) {
    return (
      <ComposerControl
        size="xs"
        className="min-w-0"
        data-composer-context-control
        onClick={openAddProject}
      >
        <FolderPlusIcon className="size-3 shrink-0" />
        <DraftProjectLabel value={resolvedProjectTitle ?? gt`Add project`} />
      </ComposerControl>
    );
  }

  return (
    <div
      ref={pickerRef}
      className="flex min-w-0 shrink-0 group-data-[compact]/composer-context:shrink-[9999]"
      data-composer-context-control
    >
      <Combobox
        items={pickerValues}
        filteredItems={filteredPickerValues}
        filter={null}
        itemToStringLabel={(value) => pickerItemByValue.get(value)?.label ?? value}
        autoHighlight
        virtualized
        value={selectedPickerIndex < 0 ? null : selectedPickerValue}
        onValueChange={(value) => {
          const item = value === null ? undefined : pickerItemByValue.get(value);
          if (!item) return;
          selectPickerItem(item);
        }}
        open={projectMenuOpen}
        onItemHighlighted={(value, eventDetails) => {
          combobox.onItemHighlighted(projectMenuOpen, value, eventDetails);
        }}
        onOpenChange={(open) => {
          setProjectMenuOpen(open);
          if (!open) {
            setProjectQuery("");
            combobox.clearHighlight();
          }
        }}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <ComboboxTrigger
                render={<ComposerControl size="xs" />}
                aria-label={gt`Project: ${{ project: triggerLabel }}`}
                data-draft-project-trigger=""
                className="min-w-0 max-w-full active:scale-100"
              />
            }
          >
            {isScratchDraft ? (
              <MessageSquareMoreIcon className="size-3 shrink-0" />
            ) : activeProjectGroup ? (
              <ProjectFavicon
                project={activeProjectGroup}
                fallbackProjects={groupIconFallbacks(
                  activeProjectGroup.memberProjects,
                  activeProjectGroup,
                )}
                className="size-3 shrink-0"
              />
            ) : (
              <FolderIcon className="size-3 shrink-0" />
            )}
            <DraftProjectLabel value={triggerLabel} />
            <ChevronDownIcon className="size-3 shrink-0 opacity-50" />
          </TooltipTrigger>
          <TooltipPopup shortcut={projectPickerShortcut}>
            <T>Select project</T>
          </TooltipPopup>
        </Tooltip>
        <ComboboxPopup side="top" align="start" className="w-80" {...composerMenuProps}>
          <ComboboxSearchInput
            autoFocus
            aria-label={gt`Search projects`}
            placeholder={gt`Search projects…`}
            value={projectQuery}
            onChange={(event) => setProjectQuery(event.target.value)}
            onKeyDown={(event) => {
              const highlighted = combobox.getHighlightedKey();
              const group = highlighted ? projectEntryByKey.get(highlighted)?.group : undefined;
              if (
                !group ||
                !canPinProjectGroup(group) ||
                !isProjectPinShortcut(event, keybindings)
              ) {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              toggleProjectGroupPin(group);
            }}
          />
          <ComboboxEmpty>
            <T>No projects found.</T>
          </ComboboxEmpty>
          <VirtualizedComboboxList
            items={filteredPickerValues}
            controller={combobox}
            extraData={{ projectJumpLabels, pinShortcutLabel }}
            initialSelectedIndex={selectedPickerIndex}
            searchQuery={projectQuery}
            renderItem={(value, index) => {
              const item = pickerItemByValue.get(value);
              if (!item) return null;
              const entry = projectEntryByKey.get(value);
              const selected = value === selectedPickerValue;
              const row = (
                <ComboboxItem
                  key={value}
                  index={index}
                  aria-posinset={index + 1}
                  aria-setsize={filteredPickerValues.length}
                  value={value}
                  className="sm:min-h-8"
                >
                  {entry ? (
                    <ProjectFavicon
                      project={entry.group}
                      fallbackProjects={groupIconFallbacks(entry.group.memberProjects, entry.group)}
                      className="size-4 shrink-0"
                      defer
                    />
                  ) : value === NO_PROJECT_VALUE ? (
                    <MessageSquareMoreIcon className="size-4 shrink-0" />
                  ) : (
                    <FolderPlusIcon className="size-4 shrink-0" />
                  )}
                  <span className="min-w-0 flex-1 truncate" dir={textDirection(item.label)}>
                    {item.label}
                  </span>
                  {selected &&
                  entry &&
                  resolvedProjectTitle &&
                  resolvedProjectTitle !== item.label ? (
                    <bdi className="max-w-2/5 shrink-0 truncate text-xs text-muted-foreground">
                      {resolvedProjectTitle}
                    </bdi>
                  ) : null}
                  {entry && canPinProjectGroup(entry.group) ? (
                    <ProjectPinButton
                      name={entry.group.displayName}
                      pinned={entry.group.pinned}
                      shortcutLabel={pinShortcutLabel}
                      onToggle={() => toggleProjectGroupPin(entry.group)}
                    />
                  ) : null}
                  {projectJumpLabels.has(item) ? (
                    <Kbd variant="plain" aria-hidden>
                      {projectJumpLabels.get(item)}
                    </Kbd>
                  ) : null}
                  <span className="flex size-3.5 shrink-0 items-center justify-center">
                    {selected ? (
                      <CheckIcon className="size-3.5 text-foreground" weight="bold" aria-hidden />
                    ) : null}
                  </span>
                </ComboboxItem>
              );
              return value === ADD_PROJECT_VALUE && index > 0 && !pickerQuery ? (
                <>
                  <div className="px-2 py-1">
                    <Separator />
                  </div>
                  {row}
                </>
              ) : (
                row
              );
            }}
          />
        </ComboboxPopup>
      </Combobox>
    </div>
  );
}
