import { isDraftThreadRoute } from "./thread-route-state";
import * as Dialog from "../../components/ui/Dialog";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { NavigationRow } from "../../components/ui/NavigationRow";
import { AppBar } from "../../components/ui/AppBar";
import {
  StackActions,
  useFocusEffect,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { SymbolView } from "../../components/ui/AppSymbol";
import {
  groupIconFallbacks,
  pickableProjectGroups,
} from "@supaterm/client-runtime/state/project-grouping";
import { isScratchProject } from "@supaterm/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { useProjects, useServerConfigs } from "../../state/entities";
import { readNewThreadProject } from "../../state/new-thread-project";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { retargetSavedNewTaskDraft } from "../../state/use-composer-drafts";
import { useRemoteConnectionStatus } from "../../state/use-remote-environment-registry";
import { useWorkspaceState } from "../../state/workspace";

import { resolveNewTaskProjectEmptyState } from "../home/workspace-empty-state";
import { useIncomingShare } from "../sharing/IncomingShareProvider";
import { useServedNewTaskFlow } from "./new-task-flow-provider";
import {
  draftProjectScope,
  filterProjectScopes,
  getProjectScopeSelectionTarget,
  resolveNewTaskScratchOption,
} from "./new-task-project-selection";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { T, useGT, useMessages, plural, part } from "gt-react-native";

type NewTaskRouteParams = {
  /** Set by compose: the choice starts this new draft rather than retargeting one beneath. */
  readonly requestId?: string;
  readonly incomingShareId?: string | string[];
  /** An existing draft whose project is gone; the chosen project takes it over. */
  readonly draftId?: string | string[];
  readonly prompt?: string | string[];
  readonly repo?: string | string[];
  readonly pr?: string | string[];
  readonly provider?: string | string[];
  readonly model?: string | string[];
};

function NewTaskHeader(props: {
  readonly sheet: boolean;
  readonly onDismiss: () => void;
  readonly title: string;
  readonly subtitle: string | null;
  readonly canAddProject: boolean;
  readonly searchText: string;
  readonly onSearchTextChange: (text: string) => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <>
      <AppBar
        title={props.title}
        subtitle={props.subtitle ?? undefined}
        hideBottomBorder
        {...(props.sheet ? { onClose: props.onDismiss } : { onBack: props.onDismiss })}
        actions={
          props.canAddProject
            ? [
                {
                  accessibilityLabel: gt`Add project`,
                  icon: "plus",
                  onPress: () => navigation.dispatch(StackActions.push("AddProject")),
                },
              ]
            : []
        }
        search={{
          value: props.searchText,
          onChangeText: props.onSearchTextChange,
          placeholder: gt`Search projects`,
        }}
      />
    </>
  );
}

export function DraftProjectSheet({
  route,
}: StaticScreenProps<Pick<NewTaskRouteParams, "incomingShareId">>) {
  return <NewTaskRouteScreen route={route} sheet />;
}

function ProjectPickerRow(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly leading: ReactNode;
  readonly disabled: boolean;
  readonly divider?: boolean;
  readonly accessory: "chevron" | "check" | "none";
  readonly onPress: () => void;
}) {
  const android = Platform.OS === "android";
  const selection = props.accessory !== "chevron";
  const checked = props.accessory === "check";
  const pressable = {
    accessibilityRole: selection ? ("radio" as const) : ("button" as const),
    accessibilityState: selection ? { checked } : undefined,
    disabled: props.disabled,
    onPress: props.onPress,
  };
  const checkmark = checked ? (
    <SymbolView
      name="checkmark"
      size={android ? 20 : 16}
      tintColorClassName={android ? "accent-focus" : "accent-icon"}
      weight="semibold"
    />
  ) : null;
  if (android) {
    return (
      <NavigationRow
        {...pressable}
        className="bg-grouped-card"
        title={props.title}
        subtitle={props.subtitle}
        subtitleNumberOfLines={1}
        subtitleEllipsizeMode="middle"
        leading={props.leading}
        trailing={selection ? checkmark : undefined}
      />
    );
  }
  return (
    <Pressable
      {...pressable}
      accessibilityLabel={props.title}
      className={cn(
        "flex-row items-center gap-3 bg-grouped-card px-4 py-3.5",
        props.divider && "border-t border-border-subtle",
        props.disabled && "opacity-45",
      )}
    >
      <View className="h-7 w-7 items-center justify-center">{props.leading}</View>
      <View className="min-w-0 flex-1">
        <Text className="text-base font-supaterm-bold leading-snug">{props.title}</Text>
        <Text
          className="text-xs leading-snug text-foreground-muted"
          ellipsizeMode="middle"
          numberOfLines={1}
        >
          {props.subtitle}
        </Text>
      </View>
      {selection ? (
        checkmark
      ) : (
        <SymbolView
          name="chevron.right"
          size={14}
          tintColorClassName="accent-chevron"
          type="monochrome"
        />
      )}
    </Pressable>
  );
}

export function NewTaskRouteScreen({
  route,
  sheet = false,
}: StaticScreenProps<NewTaskRouteParams | undefined> & { readonly sheet?: boolean }) {
  const messages = useMessages();
  const gt = useGT();
  const projects = useProjects();
  const [searchText, setSearchText] = useState("");
  const { projectScopes, selectedEnvironmentId, selectedProject, isScratchDraft, setProject } =
    useServedNewTaskFlow();
  const selectedProjectScope =
    sheet && selectedProject ? draftProjectScope(projectScopes, selectedProject) : null;
  const { state: catalogState } = useWorkspaceState();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { getShare, releaseShareReservation } = useIncomingShare();
  const routeShareId = Array.isArray(route.params?.incomingShareId)
    ? route.params.incomingShareId[0]
    : route.params?.incomingShareId;
  const incomingShare = routeShareId ? getShare(routeShareId) : null;
  const routeDraftId = Array.isArray(route.params?.draftId)
    ? route.params.draftId[0]
    : route.params?.draftId;
  const incomingShareSubtitle = incomingShare
    ? incomingShare.attachments.length === 0
      ? gt`Choose a project for what you shared`
      : incomingShare.attachments.length === 1
        ? incomingShare.attachments[0]?.type === "image"
          ? gt`Choose a project for the image you shared`
          : gt`Choose a project for the file you shared`
        : incomingShare.attachments.every((attachment) => attachment.type === "image")
          ? gt`${plural(
              { count: incomingShare.attachments.length },
              {
                other: part`Choose a project for the ${{ count: incomingShare.attachments.length }} images you shared`,
              },
            )}`
          : gt`${plural(
              { count: incomingShare.attachments.length },
              {
                other: part`Choose a project for the ${{ count: incomingShare.attachments.length }} files you shared`,
              },
            )}`
    : null;
  const screenTitle = incomingShare ? gt`Start a task` : gt`Choose project`;
  const projectEmptyState = resolveNewTaskProjectEmptyState(catalogState.phase, messages);
  const hasReadyEnvironment = catalogState.phase.type === "connected";
  const serverConfigs = useServerConfigs();
  const listScopes = pickableProjectGroups(projectScopes).filter(
    (scope) =>
      !scope.projects.every((project) =>
        isScratchProject(project, serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot),
      ),
  );
  const visibleScopes = filterProjectScopes(listScopes, searchText);
  const resumedDestinationKeyRef = useRef<string | null>(null);
  const reservedDestinationProject = incomingShare?.destination
    ? (projects.find(
        (project) =>
          project.environmentId === incomingShare.destination?.environmentId &&
          project.id === incomingShare.destination?.projectId,
      ) ?? null)
    : null;
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const connectedEnvironmentIds = new Set(
    connectedEnvironments
      .filter((environment) => environment.connectionState === "connected")
      .map((environment) => environment.environmentId),
  );
  const openScratch = useAtomCommand(projectEnvironment.openScratch, {
    reportFailure: false,
  });
  const scratchOption =
    reservedDestinationProject === null
      ? resolveNewTaskScratchOption({
          environments: connectedEnvironments,
          serverConfigs,
          projects,
          selectedEnvironmentId,
        })
      : null;
  const canStartScratch = scratchOption?.ready === true;
  const pendingScratchRef = useRef<AbortController | null>(null);
  const cancelPendingScratch = useCallback(() => {
    pendingScratchRef.current?.abort();
    pendingScratchRef.current = null;
  }, []);
  useFocusEffect(useCallback(() => cancelPendingScratch, [cancelPendingScratch]));

  function dismiss() {
    cancelPendingScratch();
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.getParent()?.goBack();
  }

  function rowActions(selected: boolean, project: EnvironmentProject | null) {
    if (sheet && selected)
      return { accessory: "check", disabled: false, onPress: dismiss } as const;
    const onPress = () => {
      if (project === null) {
        void startScratch();
        return;
      }
      cancelPendingScratch();
      // A machine picked in the filter stays, ready or not.
      void selectProject(selectedEnvironmentId === null ? readNewThreadProject(project) : project);
    };
    return {
      accessory: sheet ? "none" : "chevron",
      disabled: project === null ? !canStartScratch : reservedDestinationProject !== null,
      onPress,
    } as const;
  }

  function hasDraftBelow() {
    const state = navigation.getState();
    const root = state?.routeNames.includes("NewTaskProject")
      ? state
      : navigation.getParent()?.getState();
    return isDraftThreadRoute(root?.routes[root.index - 1]);
  }

  async function selectProject(project: EnvironmentProject, signal?: AbortSignal): Promise<void> {
    if (incomingShare?.destination && !reservedDestinationProject) {
      try {
        await releaseShareReservation(incomingShare.id, incomingShare.destination);
      } catch (error) {
        if (signal?.aborted) return;
        Dialog.alert(
          gt`Could not change project`,
          errorDisplayMessage(error, messages) ??
            gt`The shared content reservation could not be updated.`,
        );
        return;
      }
      if (signal?.aborted) return;
    }
    const requestId = route.params?.requestId;
    if (sheet || (requestId === undefined && routeDraftId === undefined && hasDraftBelow())) {
      setProject(project);
      dismiss();
      return;
    }
    // Restamp only on choice, so backing out leaves the draft as it was.
    const retargeted =
      routeDraftId === undefined
        ? false
        : await retargetSavedNewTaskDraft(
            routeDraftId,
            { environmentId: project.environmentId, projectId: project.id },
            signal,
          ).then(
            (found) => found,
            () => null,
          );
    if (signal?.aborted) return;
    if (retargeted === null) {
      Dialog.alert(gt`Could not change project`, gt`Saved drafts could not be loaded. Try again.`);
      return;
    }
    const draftId = retargeted ? routeDraftId : undefined;
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          requestId,
          environmentId: String(project.environmentId),
          projectId: String(project.id),
          draftId,
          incomingShareId: incomingShare?.id,
        },
      },
    });
  }

  async function startScratch(): Promise<void> {
    if (!canStartScratch || !scratchOption || pendingScratchRef.current) return;
    const environmentId = scratchOption.environmentId;
    const request = new AbortController();
    pendingScratchRef.current = request;
    const result = await openScratch({ environmentId, input: {} });
    if (request.signal.aborted) return;
    if (result._tag === "Failure") {
      pendingScratchRef.current = null;
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          gt`Could not start without a project`,
          errorDisplayMessage(error, messages) ??
            gt`The folder for threads without a project could not be created.`,
        );
      }
      return;
    }
    await selectProject(result.value, request.signal);
    if (pendingScratchRef.current === request) pendingScratchRef.current = null;
  }

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- navigates to the incoming share's reserved destination draft once its project loads and the screen is focused
  useEffect(() => {
    const destination = incomingShare?.destination;
    if (!destination) {
      resumedDestinationKeyRef.current = null;
      return;
    }
    if (!isFocused) {
      // Reset on return so reserved-draft resume can retry without leaving project rows disabled.
      resumedDestinationKeyRef.current = null;
      return;
    }
    const destinationKey = `${incomingShare.id}:${destination.environmentId}:${destination.projectId}`;
    if (resumedDestinationKeyRef.current === destinationKey) {
      return;
    }
    if (!reservedDestinationProject) {
      return;
    }
    resumedDestinationKeyRef.current = destinationKey;
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          environmentId: reservedDestinationProject.environmentId,
          projectId: reservedDestinationProject.id,
          title: reservedDestinationProject.title,
          incomingShareId: incomingShare.id,
        },
      },
    });
  }, [incomingShare, isFocused, reservedDestinationProject, selectDetail]);

  const scratchActions = rowActions(isScratchDraft, null);
  const groupClassName =
    Platform.OS === "android"
      ? "overflow-hidden rounded-[28px] bg-grouped-card"
      : "overflow-hidden rounded-[24px] bg-grouped-card";
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <NewTaskHeader
        sheet={sheet}
        onDismiss={dismiss}
        title={screenTitle}
        subtitle={incomingShareSubtitle}
        canAddProject={hasReadyEnvironment}
        searchText={searchText}
        onSearchTextChange={setSearchText}
      />

      <ScreenContent avoidsKeyboard>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          className="flex-1"
          contentContainerStyle={{
            gap: Platform.OS === "android" ? 8 : 12,
            paddingBottom: Math.max(insets.bottom, 18) + 18,
            paddingHorizontal: Platform.OS === "android" ? 16 : 20,
            paddingTop: Platform.OS === "android" ? 16 : 8,
            ...(Platform.OS === "android" && visibleScopes.length === 0
              ? { flexGrow: 1, justifyContent: "center" as const }
              : {}),
          }}
        >
          {scratchOption !== null && listScopes.length > 0 ? (
            <View collapsable={false} className={groupClassName}>
              <ProjectPickerRow
                title={gt`No project`}
                subtitle={gt`Start a task without a project`}
                {...scratchActions}
                leading={
                  <SymbolView
                    name="text.bubble"
                    size={Platform.OS === "android" ? 22 : 18}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                }
              />
            </View>
          ) : null}
          {listScopes.length === 0 ? (
            <View
              collapsable={false}
              className={cn(
                "items-center gap-3 px-6 py-8",
                Platform.OS !== "android" && "rounded-[24px] bg-grouped-card",
              )}
            >
              {projectEmptyState.loading ? (
                <AppActivityIndicator colorClassName="accent-icon-muted" />
              ) : null}
              <Text className="text-center text-lg font-supaterm-bold text-foreground">
                {projectEmptyState.title}
              </Text>
              <Text className="text-center text-sm leading-normal text-foreground-muted">
                {projectEmptyState.detail}
              </Text>
              {Platform.OS === "android" ? (
                <>
                  <View>
                    <Button
                      label={hasReadyEnvironment ? gt`Add new project` : gt`Connect an environment`}
                      tone="primary"
                      onPress={() =>
                        hasReadyEnvironment
                          ? navigation.dispatch(StackActions.push("AddProject"))
                          : navigation.navigate("ConnectionsNew")
                      }
                    />
                  </View>
                  {canStartScratch ? (
                    <View>
                      <Button
                        label={gt`Start without a project`}
                        tone="secondary"
                        onPress={scratchActions.onPress}
                      />
                    </View>
                  ) : null}
                </>
              ) : !hasReadyEnvironment ? (
                <View className="mt-1">
                  <Button
                    label={gt`Connect an environment`}
                    tone="primary"
                    onPress={() => navigation.navigate("ConnectionsNew")}
                  />
                </View>
              ) : (
                <>
                  <View className="mt-1">
                    <Button
                      label={gt`Add new project`}
                      tone="primary"
                      onPress={() => navigation.dispatch(StackActions.push("AddProject"))}
                    />
                  </View>
                  {canStartScratch ? (
                    <View>
                      <Button
                        label={gt`Start without a project`}
                        tone="secondary"
                        onPress={scratchActions.onPress}
                      />
                    </View>
                  ) : null}
                </>
              )}
            </View>
          ) : visibleScopes.length === 0 ? (
            <View className="items-center gap-2 px-6 py-8">
              <Text className="text-center text-lg font-supaterm-bold text-foreground">
                <T>No matching projects</T>
              </Text>
              <Text className="text-center text-sm leading-normal text-foreground-muted">
                <T>Try a different project name or workspace path.</T>
              </Text>
            </View>
          ) : (
            <View collapsable={false} className={groupClassName}>
              {visibleScopes.map((scope, scopeIndex) => {
                const selectionTarget = getProjectScopeSelectionTarget(
                  scope,
                  selectedEnvironmentId,
                  connectedEnvironmentIds,
                );
                return (
                  <ProjectPickerRow
                    key={scope.key}
                    title={scope.title}
                    subtitle={
                      scope.projects.length > 1
                        ? gt`${plural(
                            { count: scope.projects.length },
                            {
                              other: part`${{ count: scope.projects.length }} workspaces`,
                            },
                          )}`
                        : selectionTarget.workspaceRoot
                    }
                    divider={scopeIndex > 0}
                    {...rowActions(scope === selectedProjectScope, selectionTarget)}
                    leading={
                      <ProjectFavicon
                        environmentId={scope.representative.environmentId}
                        faviconPath={scope.representative.faviconPath}
                        projectIcon={scope.representative.projectIcon}
                        size={Platform.OS === "android" ? 24 : 20}
                        projectTitle={scope.representative.title}
                        workspaceRoot={scope.representative.workspaceRoot}
                        fallbackProjects={groupIconFallbacks(scope.projects, scope.representative)}
                      />
                    }
                  />
                );
              })}
            </View>
          )}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}
