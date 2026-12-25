import { useEnvironmentSymbol } from "../../state/environmentSymbol";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { Button } from "../../components/ui/Button";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import { LegendList } from "@legendapp/list/react-native";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { useNavigation } from "@react-navigation/native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar, listSearchMode } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useMemo, useRef, useState, type ComponentProps } from "react";
import { Platform, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { RelativeTime } from "../../components/RelativeTime";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useServerConfigs } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { ThreadSwipeable, type ThreadSwipeAccessibility } from "../home/thread-swipe-actions";
import type { ArchivedThreadGroup, ArchivedThreadSortOrder } from "./archivedThreadList";
import { SettingsScreenContent } from "../settings/components/SettingsScreen";
import { T, useGT } from "gt-react-native";

export interface ArchivedThreadsHeaderEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

function ArchivedThreadsHeader(props: {
  readonly environments: ReadonlyArray<ArchivedThreadsHeaderEnvironment>;
  readonly searchQuery: string;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly sortOrder: ArchivedThreadSortOrder;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onRefresh: () => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onSortOrderChange: (sortOrder: ArchivedThreadSortOrder) => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const symbolOf = useEnvironmentSymbol();
  const { width } = useWindowDimensions();
  const hasCustomFilter = props.selectedEnvironmentId !== null || props.sortOrder !== "newest";
  return (
    <AppBar
      title={gt`Archived threads`}
      onBack={() => navigation.goBack()}
      search={{
        value: props.searchQuery,
        onChangeText: props.onSearchQueryChange,
        placeholder:
          Platform.OS === "android" && width < 700
            ? gt({ context: "search field placeholder" })`Search`
            : gt`Search archived threads`,
        accessibilityLabel: gt`Search archived threads`,
        mode: listSearchMode,
      }}
      menus={[
        {
          title: gt`Archived thread options`,
          icon: hasCustomFilter
            ? "line.3.horizontal.decrease.circle.fill"
            : "line.3.horizontal.decrease.circle",
          items: [
            {
              id: "environment",
              title: gt({ context: "filter menu heading" })`Environment`,
              items: [
                {
                  id: "all-environments",
                  title: gt`All environments`,
                  selected: props.selectedEnvironmentId === null,
                  onPress: () => props.onEnvironmentChange(null),
                },
                ...props.environments.map((environment) => ({
                  id: `environment:${environment.environmentId}`,
                  title: environment.label,
                  icon: symbolOf(environment.environmentId),
                  selected: props.selectedEnvironmentId === environment.environmentId,
                  onPress: () => props.onEnvironmentChange(environment.environmentId),
                })),
              ],
            },
            {
              id: "sort",
              title: gt`Sort by archived date`,
              items: [
                {
                  id: "sort:newest",
                  title: gt`Newest first`,
                  selected: props.sortOrder === "newest",
                  onPress: () => props.onSortOrderChange("newest"),
                },
                {
                  id: "sort:oldest",
                  title: gt`Oldest first`,
                  selected: props.sortOrder === "oldest",
                  onPress: () => props.onSortOrderChange("oldest"),
                },
              ],
            },
            {
              id: "refresh",
              title: gt`Refresh archived threads`,
              onPress: props.onRefresh,
            },
          ],
        },
      ]}
    />
  );
}

type ArchivedThreadListItem =
  | {
      readonly kind: "project";
      readonly key: string;
      readonly environmentLabel: string | null;
      readonly environmentMachine: EnvironmentMachineKind;
      readonly isFirstGroup: boolean;
      readonly project: EnvironmentProject;
    }
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly isFirst: boolean;
      readonly isLast: boolean;
      readonly thread: EnvironmentThreadShell;
    };

function ProjectGroupLabel(props: {
  readonly environmentLabel: string | null;
  readonly environmentMachine: EnvironmentMachineKind;
  readonly project: EnvironmentProject;
}) {
  return (
    <View className="flex-row items-center gap-2.5 px-1 pb-2">
      <ProjectFavicon
        environmentId={props.project.environmentId}
        faviconPath={props.project.faviconPath}
        projectIcon={props.project.projectIcon}
        projectTitle={props.project.title}
        size={18}
        workspaceRoot={props.project.workspaceRoot}
      />
      <Text
        accessibilityRole="header"
        textRole="footnote"
        className="flex-1 font-supaterm-medium text-foreground-secondary"
        numberOfLines={2}
      >
        {props.project.title}
      </Text>
      {props.environmentLabel ? (
        <View className="max-w-[42%] flex-row items-center gap-1">
          <EnvironmentMachineSymbol
            kind={props.environmentMachine}
            size={10}
            tintColorClassName="accent-foreground-tertiary"
          />
          <Text className="shrink text-2xs text-foreground-tertiary" numberOfLines={1}>
            {props.environmentLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function ArchivedThreadRow(props: {
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly onDelete: () => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
  readonly onUnarchive: () => void;
  readonly thread: EnvironmentThreadShell;
}) {
  const gt = useGT();
  const { width: windowWidth } = useWindowDimensions();
  const cardColor = useUniwindTheme()["--color-grouped-card"];
  const canOperateThread = useEnvironmentScope(
    props.thread.environmentId,
    AuthOrchestrationOperateScope,
  );
  const subtitle = [props.environmentLabel, props.thread.branch].filter((part): part is string =>
    Boolean(part),
  );
  const rowContent = (swipeAccessibility?: ThreadSwipeAccessibility) => (
    <View
      accessible={swipeAccessibility !== undefined}
      {...swipeAccessibility}
      className={`flex-row items-center gap-3 bg-grouped-card px-4 py-3 ${props.isLast ? "" : "border-b border-separator"}`}
    >
      <View className="h-[34px] w-[34px] items-center justify-center rounded-[11px] bg-subtle">
        <SymbolView
          name="archivebox.fill"
          size={15}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
      </View>

      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-center gap-2">
          <Text
            className="min-w-0 flex-1 text-base font-supaterm-bold leading-snug text-foreground"
            numberOfLines={2}
          >
            {props.thread.title}
          </Text>
          <Text className="min-w-[30px] text-right text-xs tabular-nums text-foreground-tertiary">
            <RelativeTime timestamp={props.thread.archivedAt ?? props.thread.updatedAt} />
          </Text>
        </View>
        {props.thread.branch ? (
          <View className="flex-row items-center gap-1.5">
            <SymbolView
              name="arrow.triangle.branch"
              size={10}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
            />
            <Text
              className="min-w-0 flex-1 font-mono text-2xs text-foreground-tertiary"
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {props.thread.branch}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
  const containerStyle = {
    borderTopLeftRadius: props.isFirst ? MOBILE_SHAPE.group.compact : 0,
    borderTopRightRadius: props.isFirst ? MOBILE_SHAPE.group.compact : 0,
    borderBottomLeftRadius: props.isLast ? MOBILE_SHAPE.group.compact : 0,
    borderBottomRightRadius: props.isLast ? MOBILE_SHAPE.group.compact : 0,
    overflow: "hidden" as const,
  };
  if (!canOperateThread) return <View style={containerStyle}>{rowContent()}</View>;

  return (
    <ThreadSwipeable
      resetKey={`${props.thread.environmentId}:${props.thread.id}`}
      threadKey={`${props.thread.environmentId}:${props.thread.id}`}
      backgroundColor={cardColor}
      containerStyle={containerStyle}
      fullSwipeWidth={windowWidth - 32}
      onDelete={props.onDelete}
      onSwipeableClose={props.onSwipeableClose}
      onSwipeableWillOpen={props.onSwipeableWillOpen}
      primaryAction={{
        accessibilityLabel: gt`Unarchive ${{ title: props.thread.title }}`,
        icon: "arrow.uturn.backward",
        label: gt({ context: "verb, swipe action" })`Unarchive`,
        onPress: props.onUnarchive,
      }}
      simultaneousWith={props.simultaneousSwipeGesture}
      threadTitle={props.thread.title}
    >
      {(_close, swipeAccessibility) => rowContent(swipeAccessibility)}
    </ThreadSwipeable>
  );
}

function ArchiveError(props: { readonly message: string; readonly onRetry: () => void }) {
  const gt = useGT();
  return (
    <View className="mb-4 rounded-[20px] border border-danger-border bg-danger p-4">
      <Text className="text-base font-supaterm-bold text-danger-foreground">
        <T>Could not load every archive</T>
      </Text>
      <Text className="mt-1 text-sm text-foreground-muted">{props.message}</Text>
      <View className="mt-3">
        <Button label={gt`Try again`} tone="secondary" onPress={props.onRetry} />
      </View>
    </View>
  );
}

const LIST_PADDING_TOP = 16;

export function ArchivedThreadsScreen(props: {
  readonly environments: ReadonlyArray<ArchivedThreadsHeaderEnvironment>;
  readonly error: string | null;
  readonly groups: ReadonlyArray<ArchivedThreadGroup>;
  readonly isLoading: boolean;
  readonly searchQuery: string;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly sortOrder: ArchivedThreadSortOrder;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onRefresh: () => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onSortOrderChange: (sortOrder: ArchivedThreadSortOrder) => void;
  readonly onUnarchiveThread: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const { onDeleteThread, onUnarchiveThread } = props;
  const insets = useSafeAreaInsets();
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const archiveScrollGesture = useNativeGesture();
  const environmentLabelsById = useMemo(
    () =>
      new Map(
        props.environments.map((environment) => [environment.environmentId, environment.label]),
      ),
    [props.environments],
  );
  const serverConfigs = useServerConfigs();
  const listItems = useMemo<ReadonlyArray<ArchivedThreadListItem>>(() => {
    const items: ArchivedThreadListItem[] = [];
    for (const group of props.groups) {
      const environmentLabel = environmentLabelsById.get(group.project.environmentId) ?? null;
      items.push({
        kind: "project",
        key: `${group.key}:project`,
        environmentLabel,
        environmentMachine: resolveEnvironmentMachineKind(
          serverConfigs.get(group.project.environmentId) ?? null,
        ),
        isFirstGroup: items.length === 0,
        project: group.project,
      });

      group.threads.forEach((thread, index) => {
        items.push({
          kind: "thread",
          key: `${thread.environmentId}:${thread.id}`,
          isFirst: index === 0,
          isLast: index === group.threads.length - 1,
          thread,
        });
      });
    }
    return items;
  }, [environmentLabelsById, props.groups, serverConfigs]);
  const handleSwipeableWillOpen = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current && openSwipeableRef.current !== methods) {
      openSwipeableRef.current.close();
    }
    openSwipeableRef.current = methods;
  };
  const handleSwipeableClose = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current === methods) {
      openSwipeableRef.current = null;
    }
  };
  const isInitialLoad = props.isLoading && props.groups.length === 0 && props.error === null;
  const isSearching = props.searchQuery.trim().length > 0;
  const isFiltered = isSearching || props.selectedEnvironmentId !== null;
  const fillEmpty = !isSearching && props.error === null;
  const [bodyHeight, setBodyHeight] = useState(0);
  const listInsets =
    Platform.OS === "ios"
      ? { paddingBottom: 32, adjustedBottom: insets.bottom }
      : { paddingBottom: Math.max(insets.bottom, 16) + 16, adjustedBottom: 0 };
  const emptyHeight =
    bodyHeight - LIST_PADDING_TOP - listInsets.paddingBottom - listInsets.adjustedBottom;
  const renderListItem = ({ item }: { item: ArchivedThreadListItem }) => {
    if (item.kind === "project") {
      return (
        <View className={item.isFirstGroup ? undefined : "pt-4"}>
          <ProjectGroupLabel
            environmentLabel={item.environmentLabel}
            environmentMachine={item.environmentMachine}
            project={item.project}
          />
        </View>
      );
    }

    return (
      <ArchivedThreadRow
        isFirst={item.isFirst}
        isLast={item.isLast}
        onDelete={() => onDeleteThread(item.thread)}
        onSwipeableClose={handleSwipeableClose}
        onSwipeableWillOpen={handleSwipeableWillOpen}
        onUnarchive={() => onUnarchiveThread(item.thread)}
        simultaneousSwipeGesture={archiveScrollGesture}
        thread={item.thread}
      />
    );
  };
  const listEmptyComponent = useMemo(() => {
    if (emptyHeight <= 0) return null;
    if (isInitialLoad) {
      return (
        <View className="items-center justify-center py-16" style={{ minHeight: emptyHeight }}>
          <AppActivityIndicator colorClassName="accent-icon" />
          <Text className="mt-3 text-sm text-foreground-muted">
            <T>Loading archive...</T>
          </Text>
        </View>
      );
    }

    return (
      <View style={{ minHeight: fillEmpty ? emptyHeight : undefined }}>
        <EmptyState
          variant="plain"
          fill={fillEmpty}
          detail={
            isFiltered
              ? gt`Try another search or environment.`
              : gt`Threads you archive will appear here.`
          }
          title={isFiltered ? gt`No matching threads` : gt`No archived threads`}
        />
      </View>
    );
  }, [emptyHeight, fillEmpty, gt, isFiltered, isInitialLoad]);

  return (
    // Without this native container, formSheet resizing mistakes the background for a header and collapses the list.
    <View collapsable={false} className="flex-1 bg-sheet">
      <ArchivedThreadsHeader
        environments={props.environments}
        searchQuery={props.searchQuery}
        onEnvironmentChange={props.onEnvironmentChange}
        onRefresh={props.onRefresh}
        onSearchQueryChange={props.onSearchQueryChange}
        onSortOrderChange={props.onSortOrderChange}
        selectedEnvironmentId={props.selectedEnvironmentId}
        sortOrder={props.sortOrder}
      />

      <SettingsScreenContent
        avoidsKeyboard
        onLayout={(event) => setBodyHeight(event.nativeEvent.layout.height)}
      >
        <GestureDetector gesture={archiveScrollGesture}>
          <LegendList
            recycleItems={false}
            renderScrollComponent={NativeScrollView}
            className="flex-1"
            contentContainerStyle={{
              paddingBottom: listInsets.paddingBottom,
              paddingHorizontal: 16,
              paddingTop: LIST_PADDING_TOP,
            }}
            contentInsetAdjustmentBehavior="automatic"
            data={listItems}
            estimatedItemSize={62}
            getItemType={(item) => item.kind}
            automaticallyAdjustKeyboardInsets
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            keyExtractor={(item) => item.key}
            ListEmptyComponent={listEmptyComponent}
            ListHeaderComponent={
              props.error ? <ArchiveError message={props.error} onRetry={props.onRefresh} /> : null
            }
            onScrollBeginDrag={() => openSwipeableRef.current?.close()}
            refreshControl={
              <RefreshControl
                onRefresh={props.onRefresh}
                refreshing={props.isLoading && !isInitialLoad}
                tintColorClassName={String("accent-icon")}
              />
            }
            renderItem={renderListItem}
            showsVerticalScrollIndicator={false}
          />
        </GestureDetector>
      </SettingsScreenContent>
    </View>
  );
}
