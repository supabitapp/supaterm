import { connectionAddressLabel } from "@supaterm/client-runtime/connection";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { Button } from "../../components/ui/Button";
import { useSearchListBottomInset } from "../../components/ui/useBarInset";
import { useRelativeTime } from "../../components/RelativeTime";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import * as Dialog from "../../components/ui/Dialog";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import { planProjectRemoval } from "@supaterm/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  deriveProjectGroupLabel,
  projectSearchDetails,
  type ProjectGroup,
} from "@supaterm/client-runtime/state/project-grouping";
import {
  type EnvironmentProject,
  shellSnapshotSequence,
} from "@supaterm/client-runtime/state/shell";
import { lastActiveTime, sortByLastActive } from "@supaterm/client-runtime/state/thread-sort";
import { rankByName } from "@supaterm/shared/searchRanking";
import { useAtomValue } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import { useNavigation } from "@react-navigation/native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { projectEnvironment } from "../../state/projects";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentShell } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import {
  clearComposerDraft,
  composerDraftsAtom,
  findNewTaskDraftKeys,
  retargetNewTaskDraft,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentsWithScope,
} from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { RowAction } from "../../components/ui/RowActions";
import { SettingsNote } from "./components/SettingsNote";
import { ProjectRepositoriesSection, RemoveRowButton } from "./ProjectRepositoriesSection";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";
import { leaveSettingsPage } from "./settings-navigation";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { DEFAULT_SETTINGS_PAGE } from "../layout/workspace/workspace-tab-navigation";
import { readUnloadedThreadCount } from "../../state/olderDoneShelf";
import { captainDeletionNote } from "../threads/captainDeletion";
import { T, useGT, useMessages, plural, part } from "gt-react-native";

export function SettingsProjectOverviewRouteScreen() {
  const gt = useGT();
  const environmentMenu = useSettingsEnvironmentMenu();
  const insets = useSafeAreaInsets();
  const [isRemoving, setIsRemoving] = useState(false);
  const removalPending = useRef(false);
  const startRemoval = () => {
    if (removalPending.current) return false;
    removalPending.current = true;
    return true;
  };
  const finishRemoval = () => {
    removalPending.current = false;
    setIsRemoving(false);
  };
  const navigation = useNavigation();
  const {
    availableTargets,
    selectedTargets,
    projectGroups,
    selectableProjectGroups,
    selectedProjectKey,
    selectAll,
    selectProject,
    getSelectedProjectKey,
  } = useSettingsEnvironmentFilter();
  // The filter can move to another project while a removal is still running.
  const finishProjectRemoval = (projectKey: string | null) => {
    if (getSelectedProjectKey() !== projectKey) return;
    if (navigation.isFocused())
      leaveSettingsPage(navigation, workspaceHasColumns(), DEFAULT_SETTINGS_PAGE);
    // Otherwise the filter keeps pointing at the removed project as an unavailable one.
    selectProject(null);
  };
  const group = projectGroups.find((entry) => entry.key === selectedProjectKey);
  const selectedEnvironmentIds = new Set(selectedTargets.map((entry) => entry.environmentId));
  const members =
    group?.members
      .map((entry) => entry.project)
      .filter((project) => selectedEnvironmentIds.has(project.environmentId)) ?? [];

  const [query, setQuery] = useState("");
  const [sortByActivity, setSortByActivity] = useState(false);
  const search =
    selectedProjectKey === null && selectableProjectGroups.length > 0
      ? { value: query, onChangeText: setQuery, placeholder: gt`Search projects` }
      : undefined;
  // The native search bar comes back empty after it was hidden.
  if (search === undefined && query !== "") setQuery("");
  const searchListBottomInset = useSearchListBottomInset(search);
  const lastActiveTimes = useAtomValue(environmentThreadShells.projectLastActiveTimesAtom);
  const projectRows = selectableProjectGroups.map((entry) => {
    const refs = entry.memberProjectRefs.filter((ref) =>
      selectedEnvironmentIds.has(ref.environmentId),
    );
    const environmentIds = new Set(refs.map((ref) => ref.environmentId));
    const inScope = entry.members.flatMap(({ project }) =>
      selectedEnvironmentIds.has(project.environmentId) ? [project] : [],
    );
    return {
      group: entry,
      checkouts: inScope.includes(entry.representative)
        ? [entry.representative, ...inScope.filter((project) => project !== entry.representative)]
        : inScope,
      environments: selectedTargets
        .filter((target) => environmentIds.has(target.environmentId))
        .map((target) => target.label)
        .join(", "),
      lastActive: lastActiveTime(lastActiveTimes, refs),
    };
  });
  const matchingProjectRows = rankByName(
    sortByActivity ? sortByLastActive(projectRows, "descending") : projectRows,
    query,
    ({ group }) => group.label,
    ({ checkouts, environments }) => `${environments} ${projectSearchDetails(checkouts)}`,
  );
  const sortMenu: AppBarMenu = {
    title: gt`Sort projects`,
    icon: "arrow.up.arrow.down",
    items: [
      {
        id: "name",
        title: gt({ context: "sort projects by their name" })`Name`,
        selected: !sortByActivity,
        onPress: () => setSortByActivity(false),
      },
      {
        id: "last-active",
        title: gt({ context: "sort projects by when someone last used them" })`Last active`,
        selected: sortByActivity,
        onPress: () => setSortByActivity(true),
      },
    ],
  };

  return (
    <SettingsScreen
      title={gt`Projects`}
      menus={search ? [environmentMenu, sortMenu] : [environmentMenu]}
      search={search ?? null}
    >
      <ScrollView
        key={selectedProjectKey}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode={search ? "on-drag" : "none"}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: search ? searchListBottomInset : Math.max(insets.bottom, 18) + 18,
        }}
      >
        {selectedProjectKey === null ? (
          matchingProjectRows.length ? (
            <SettingsSection title={gt`Choose a project`} separated>
              {matchingProjectRows.map(({ group, checkouts, environments, lastActive }) => (
                <ProjectRow
                  key={group.key}
                  group={group}
                  workspaceRoot={(checkouts[0] ?? group.representative).workspaceRoot}
                  environments={selectedTargets.length > 1 ? environments : null}
                  lastActive={lastActive}
                  onPress={() => selectProject(group.key)}
                />
              ))}
            </SettingsSection>
          ) : search ? (
            <SettingsNote live>{gt`No matches found.`}</SettingsNote>
          ) : (
            <View className="gap-3">
              <SettingsNote>{gt`No projects available`}</SettingsNote>
              {selectedTargets.length < availableTargets.length ? (
                <View className="px-4">
                  <Button label={gt`All connected environments`} onPress={selectAll} />
                </View>
              ) : null}
            </View>
          )
        ) : !group || members.length === 0 ? (
          <SettingsNote>
            <T>
              This project has no checkout on the selected connected environments. Change the filter
              above.
            </T>
          </SettingsNote>
        ) : (
          <ProjectOverviewContent
            key={`${selectedProjectKey}:${members.map((member) => member.id).join(",")}`}
            members={members}
            group={group}
            connectedTargets={availableTargets}
            environments={selectedTargets}
            hasOtherMembers={members.length < (group?.members.length ?? 0)}
            isRemoving={isRemoving}
            setIsRemoving={setIsRemoving}
            startRemoval={startRemoval}
            finishRemoval={finishRemoval}
            projectKey={selectedProjectKey}
            onProjectRemoved={finishProjectRemoval}
          />
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function ProjectRow(props: {
  readonly group: ProjectGroup;
  readonly workspaceRoot: string;
  readonly environments: string | null;
  readonly lastActive: number | null;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { label, archived } = props.group;
  const lastActive =
    useRelativeTime(
      props.lastActive === null ? null : DateTime.formatIso(DateTime.makeUnsafe(props.lastActive)),
    ) ?? gt({ context: "when a project was last used" })`Not recently`;
  const name = archived ? gt`${{ project: label }} · Archived` : label;
  return (
    <ListRow
      label={name}
      accessibilityLabel={[
        name,
        props.environments,
        props.workspaceRoot,
        gt`Last active: ${{ time: lastActive }}`,
      ]
        .filter(Boolean)
        .join(", ")}
      description={props.workspaceRoot}
      descriptionLines={1}
      descriptionEllipsizeMode="head"
      detail={lastActive}
      meta={
        props.environments ? (
          <Text textRole="footnote" className="text-foreground-muted" numberOfLines={1}>
            {props.environments}
          </Text>
        ) : null
      }
      onPress={props.onPress}
    />
  );
}

function ProjectOverviewContent(props: {
  readonly members: readonly EnvironmentProject[];
  /** Pin and archive belong to the whole project, even when the filter picks one machine. */
  readonly group: ProjectGroup;
  readonly connectedTargets: readonly SettingsTarget[];
  readonly environments: readonly SettingsTarget[];
  readonly hasOtherMembers: boolean;
  readonly isRemoving: boolean;
  readonly setIsRemoving: (isRemoving: boolean) => void;
  readonly startRemoval: () => boolean;
  readonly finishRemoval: () => void;
  readonly projectKey: string | null;
  readonly onProjectRemoved: (projectKey: string | null) => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const { isRemoving, setIsRemoving, startRemoval, finishRemoval } = props;
  const representative = props.members[0]!;
  const displayName = deriveProjectGroupLabel({
    groupKey: props.group.key,
    representative,
    members: props.members,
  });
  const [draftName, setDraftName] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const allMembers = props.group.members.map((member) => member.project);
  const removableEnvironments = useEnvironmentsWithScope(allMembers, AuthOrchestrationOperateScope);
  const canRemoveGroup = props.members.every((member) =>
    removableEnvironments.has(member.environmentId),
  );
  const deleteProject = useAtomCommand(projectEnvironment.delete, { reportFailure: false });
  const updateProject = useAtomCommand(projectEnvironment.update, {
    label: "project name update",
    reportFailure: true,
  });
  const organizeProject = useAtomCommand(projectEnvironment.update, {
    label: "project update",
    reportFailure: true,
  });
  const [isOrganizing, setIsOrganizing] = useState(false);
  const memberTargets = allMembers.map((member) =>
    props.connectedTargets.find((entry) => entry.environmentId === member.environmentId),
  );
  const offline = memberTargets.some((target) => target === undefined);
  // Older servers drop pin and archive, so their projects do not offer them.
  // Offline members are checked when the write runs, so their reason can show.
  const canOrganize =
    allMembers.every(
      (member, index) =>
        memberTargets[index] === undefined || removableEnvironments.has(member.environmentId),
    ) &&
    memberTargets.every(
      (target) =>
        target === undefined ||
        target.serverConfig.environment.capabilities.projectOrganization === true,
    );
  // One machine at a time, stopping at the first failure, as web does.
  const organize = async (input: { readonly pinned?: boolean; readonly archived?: boolean }) => {
    setIsOrganizing(true);
    for (const member of allMembers) {
      if (!readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope)) {
        Dialog.alert(gt`Failed to update project`, gt`This connection can no longer change it.`);
        break;
      }
      const result = await organizeProject({
        environmentId: member.environmentId,
        input: { projectId: member.id, ...input },
      });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          Dialog.alert(
            gt`Failed to update "${{ project: member.title }}"`,
            error instanceof Error ? error.message : gt`An error occurred.`,
          );
        }
        break;
      }
    }
    setIsOrganizing(false);
  };
  const nextName = (draftName ?? displayName).trim();
  const canSave = !isSaving && nextName.length > 0 && nextName !== displayName;

  const checkRemovalAccess = (members: readonly EnvironmentProject[]) => {
    const denied = members.find(
      (member) => !readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
    );
    if (!denied) return true;
    const environment = props.environments.find(
      (entry) => entry.environmentId === denied.environmentId,
    );
    Dialog.alert(
      gt`Failed to remove project`,
      gt`This connection cannot change projects in ${{ environment: environment?.label ?? "this environment" }}.`,
    );
    return false;
  };

  const removeMembers = async (members: readonly EnvironmentProject[]) => {
    if (!checkRemovalAccess(members) || !startRemoval()) return;
    const projectKey = props.projectKey;
    const threads = appAtomRegistry.get(environmentThreadShells.threadShellsAtom);
    const plan = planProjectRemoval(
      {
        members: members.map((member) => ({
          ...member,
          environmentLabel: props.environments.find(
            (entry) => entry.environmentId === member.environmentId,
          )?.label,
        })),
        groupMemberCount: props.members.length,
        hasOtherMembers: props.hasOtherMembers,
        checkouts: allMembers,
        displayName,
        threads,
        unloadedThreadCount: readUnloadedThreadCount(members, threads),
        snapshotSequence: (environmentId) =>
          shellSnapshotSequence(
            appAtomRegistry.get(environmentShell.stateValueAtom(environmentId)),
          ),
      },
      messages,
    );
    const isRemoved = (environmentId: string, projectId: string) =>
      members.some((member) => member.environmentId === environmentId && member.id === projectId);
    const captains = threads
      .filter(
        (thread) => thread.captain != null && isRemoved(thread.environmentId, thread.projectId),
      )
      .map(({ environmentId, id }) => ({ environmentId, threadId: id }));
    // A captain's threads can be in other projects, and go with it all the same.
    const captainNote = await captainDeletionNote(captains, messages, (worker, captain) =>
      isRemoved(captain.environmentId, worker.projectId),
    );
    Dialog.confirm({
      title: plan.targetKind === "checkout" ? gt`Remove checkout` : gt`Remove project`,
      message: [plan.confirmationMessage, captainNote].filter(Boolean).join("\n\n"),
      confirmText: plan.targetKind === "checkout" ? gt`Remove checkout` : gt`Remove project`,
      destructive: true,
      onCancel: finishRemoval,
      onConfirm: () => {
        void (async () => {
          setIsRemoving(true);
          const removed: EnvironmentProject[] = [];
          const deleteMembers = async () => {
            if (!checkRemovalAccess(members)) return false;
            for (const member of members) {
              if (!checkRemovalAccess([member])) return false;
              const result = await deleteProject({
                environmentId: member.environmentId,
                input: {
                  projectId: member.id,
                  force: true,
                  ...plan.confirmedThreads(member),
                },
              });
              if (result._tag === "Failure") {
                if (!isAtomCommandInterrupted(result)) {
                  const error = squashAtomCommandFailure(result);
                  Dialog.alert(
                    gt`Failed to remove "${{ project: member.title }}"`,
                    error instanceof Error ? error.message : gt`An error occurred.`,
                  );
                }
                return false;
              }
              removed.push(member);
            }
            return true;
          };
          const allRemoved = await deleteMembers();
          await waitForComposerDraftsLoaded()
            .then(() => {
              for (const { from, to } of plan.draftMoves(removed)) {
                for (const draftKey of findNewTaskDraftKeys(
                  appAtomRegistry.get(composerDraftsAtom),
                  { environmentId: from.environmentId, projectId: from.id },
                )) {
                  if (to === undefined) clearComposerDraft(draftKey);
                  else
                    retargetNewTaskDraft(
                      draftKey,
                      { environmentId: to.environmentId, projectId: to.id },
                      {
                        // Checkouts are grouped by repository, so the pull request still applies.
                        keepPullRequestWorkspace: true,
                        // Another machine may lack the branch.
                        keepWorktreeBase: to.environmentId === from.environmentId,
                      },
                    );
                }
              }
            })
            .catch((error) => {
              console.warn("[project-removal] could not move or clear composer drafts", error);
            });
          // Nothing is left to show once the whole project is gone.
          if (allRemoved && plan.targetKind === "project") props.onProjectRemoved(projectKey);
        })().finally(finishRemoval);
      },
    });
  };

  const saveName = () => {
    if (!canSave) return;
    setIsSaving(true);
    void (async () => {
      const results = await Promise.all(
        props.members.map((member) =>
          updateProject({
            environmentId: member.environmentId,
            input: { projectId: member.id, title: nextName },
          }),
        ),
      );
      setIsSaving(false);
      if (results.every((result) => result._tag !== "Failure")) setDraftName(null);
    })();
  };

  return (
    <>
      <View className="flex-row items-center gap-4 px-4">
        <ProjectFavicon
          environmentId={representative.environmentId}
          projectTitle={representative.title}
          workspaceRoot={representative.workspaceRoot}
          faviconPath={representative.faviconPath}
          projectIcon={representative.projectIcon}
          size={48}
        />
        <View className="min-w-0 flex-1">
          <Text className="text-xl font-supaterm-semibold text-foreground" numberOfLines={2}>
            {displayName}
          </Text>
          <Text className="text-sm text-foreground-muted">
            {gt`${plural(
              { count: props.members.length },
              {
                one: part`${{ count: props.members.length }} checkout`,
                other: part`${{ count: props.members.length }} checkouts`,
              },
            )}`}
          </Text>
        </View>
      </View>

      <SettingsSection title={gt`Project`}>
        <ListInputRow
          label={gt`Name`}
          accessibilityLabel={gt`Project name`}
          value={draftName ?? displayName}
          onChangeText={setDraftName}
          onSubmit={saveName}
          disabled={isSaving}
          accessory={
            canSave ? (
              <RowAction
                label={gt`Save`}
                accessibilityHint={gt`Save project name`}
                onPress={saveName}
              />
            ) : null
          }
        />
      </SettingsSection>

      {canOrganize ? (
        <SettingsSection title={gt`Organize`} separated separatorInset="text">
          <ListToggleRow
            icon="pin"
            label={gt({ context: "verb, keep the project at the top" })`Pin`}
            description={
              offline
                ? gt`Connect every machine with this project to change this.`
                : gt`Pinned projects come first in project pickers.`
            }
            value={props.group.pinned}
            disabled={isOrganizing || offline}
            onValueChange={(pinned) => void organize({ pinned })}
          />
          <SettingsActionRow
            icon="archivebox"
            label={props.group.archived ? gt`Unarchive project` : gt`Archive project`}
            description={
              props.group.archived
                ? gt`Hidden from project pickers. Threads and files are kept.`
                : gt`Hides the project from project pickers. Threads and files are kept.`
            }
            disabled={isOrganizing || offline}
            onPress={() => void organize({ archived: !props.group.archived })}
          />
        </SettingsSection>
      ) : null}

      <SettingsSection title={gt`Checkouts`} separated>
        {props.members.map((member) => {
          const environment = props.environments.find(
            (entry) => entry.environmentId === member.environmentId,
          );
          return (
            <ListRowLayout
              key={`${member.environmentId}:${member.id}`}
              label={environment?.label ?? gt`Environment`}
              description={
                environment?.displayUrl ? connectionAddressLabel(environment.displayUrl) : undefined
              }
              meta={
                <Text textRole="footnote" className="text-foreground-muted" selectable>
                  {member.workspaceRoot}
                </Text>
              }
              accessory={
                props.members.length > 1 || props.hasOtherMembers ? (
                  <RemoveCheckoutAction
                    member={member}
                    disabled={isRemoving}
                    onPress={() => void removeMembers([member])}
                  />
                ) : undefined
              }
            />
          );
        })}
      </SettingsSection>
      {/* Older servers omit trackedFolders and drop the folders a project update adds. */}
      {props.members
        .filter((member) => member.trackedFolders !== undefined)
        .map((member) => {
          const environment = props.environments.find(
            (entry) => entry.environmentId === member.environmentId,
          )?.label;
          return (
            <ProjectRepositoriesSection
              key={`${member.environmentId}:${member.id}`}
              member={member}
              title={
                props.members.length === 1
                  ? gt`Repositories`
                  : gt`Repositories · ${{ environment: environment ?? "Environment" }}`
              }
            />
          );
        })}
      <SettingsSection title={gt({ context: "section heading for destructive actions" })`Danger`}>
        <SettingsActionRow
          icon="trash"
          label={
            props.hasOtherMembers
              ? gt`Remove checkout`
              : props.members.length > 1
                ? gt`Remove this project everywhere`
                : gt`Remove project`
          }
          description={
            props.hasOtherMembers
              ? gt`Deletes the selected machine's checkout entries and their threads. Other machines and files on disk are not touched.`
              : props.members.length > 1
                ? gt`${plural({ count: props.members.length }, { other: part`Deletes all ${{ count: props.members.length }} checkout entries and their threads on every machine. Files on disk are not touched.` })}`
                : gt`Deletes the project entry and its threads. Files on disk are not touched.`
          }
          tone="danger"
          disabled={!canRemoveGroup || isRemoving}
          loading={isRemoving}
          onPress={() => void removeMembers(props.members)}
        />
      </SettingsSection>
    </>
  );
}

function RemoveCheckoutAction(props: {
  readonly member: EnvironmentProject;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const canRemove = useEnvironmentScope(props.member.environmentId, AuthOrchestrationOperateScope);
  return (
    <RemoveRowButton
      accessibilityLabel={gt`Remove checkout ${{ path: props.member.workspaceRoot }}`}
      disabled={props.disabled || !canRemove}
      onPress={props.onPress}
    />
  );
}
