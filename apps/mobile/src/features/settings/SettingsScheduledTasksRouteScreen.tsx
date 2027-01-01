import type { LiveScheduledTask } from "@supaterm/client-runtime/state/server";
import { managedCapabilityDenial } from "@supaterm/client-runtime/contract-labels";
import { weekdayShortLabel } from "@supaterm/client-runtime/weekday-label";
import * as Dialog from "../../components/ui/Dialog";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import {
  type EnvironmentId,
  type ProjectId,
  trimAsciiWhitespace,
} from "@supaterm/contracts/baseSchemas";
import { clampManagedRuntimeMode } from "@supaterm/contracts/managedPolicy";
import {
  type ScheduledTask,
  type ScheduledTaskThreadMode,
  type ScheduledTaskUpsertInput,
  MAX_WEBHOOK_DELIVERY_AGE_MINUTES,
  MAX_WEBHOOK_FILTERS,
  scheduledTaskThreadMode,
} from "@supaterm/contracts/scheduledTask";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import {
  resolveProjectProviderInstanceEnabled,
  resolveReportedProviderEnabled,
} from "@supaterm/contracts/settings";
import { readEnvironmentScope } from "../../state/session";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import {
  isAtomCommandInterrupted,
  atomCommandFailureMessage,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import { resolvePastedPath } from "@supaterm/shared/path";
import {
  DEFAULT_WEBHOOK_PROMPT,
  emptyWebhookFilterDraft,
  parseMaxDeliveryAge,
  parseWebhookFilterDrafts,
  removeWebhookFilterDraft,
  WEBHOOK_FILTER_OPS,
  webhookFilterDraftsChanged,
  type WebhookFilterDraft,
  cannotInheritWebhookSettings,
} from "@supaterm/client-runtime/scheduled-task-webhook";
import { scheduledTaskDefaultModel } from "@supaterm/client-runtime/scheduled-task-model";
import {
  SCHEDULED_TASK_TEMPLATES,
  scheduledTaskGateScriptExample,
  type ScheduledTaskTemplate,
} from "@supaterm/client-runtime/scheduled-task-templates";
import { scheduledTaskWorktreeBaseRef } from "@supaterm/client-runtime/scheduled-task-worktree";
import {
  nextLocalHour,
  scheduleTimeZoneLabel,
} from "@supaterm/client-runtime/scheduled-task-time-zone";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useFocusEffect, useNavigation, usePreventRemove } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { AppState, Platform, Pressable, TextInput as RNTextInput, View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import {
  EnvironmentMachineSymbol,
  ENVIRONMENT_MACHINE_SYMBOLS,
} from "../../components/EnvironmentMachineSymbol";
import { Menu } from "../../components/ui/Menu";
import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import {
  LIST_ROW_PRESSED_WITHOUT_RIPPLE_CLASS_NAME,
  ListRowLayout,
} from "../../components/ui/ListRowLayout";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { webhookAddress } from "@supaterm/client-runtime/webhook-address";
import {
  SCHEDULED_TASK_SEND_MODE_COPY,
  SCHEDULED_TASK_SEND_MODES,
} from "@supaterm/client-runtime/scheduled-task-send-mode";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { usePreparedConnection } from "../../state/session";
import { buildModelOptions } from "../../lib/modelOptions";
import { withImplicitFastModeSelection } from "../../lib/providerOptions";
import { useProjects, useEnvironmentServerConfig } from "../../state/entities";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentQuery } from "../../state/query";
import { usePaginatedBranches } from "../../state/queries";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { resolveNewTaskBranchLabel } from "../threads/new-task-context-presentation";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { ScheduledTaskPromptField } from "./components/ScheduledTaskPromptField";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsNote } from "./components/SettingsNote";
import { SettingsSelectRow } from "./components/SettingsSelectRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import {
  resolveWorktreeRepositorySelection,
  scheduledTaskWorkspaceStrategy,
} from "@supaterm/client-runtime/state/thread-repositories";
import { useWorktreeRepositoryChoices } from "../../state/use-worktree-repository-choices";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";
import {
  changeDraftProject,
  editDraft,
  parseIntervalMinutes,
  scheduleDraftForTask,
  scheduleFromDraft,
  unbindDraftFromThread,
  type ScheduledTaskDraft as Draft,
} from "./scheduledTaskDraft";
import { settingsTargetsForProject } from "./settings-environment-filter.logic";
import {
  useScheduledTaskDestinationLabel,
  useScheduledTaskEditor,
  useScheduledTaskThread,
} from "./scheduled-task-editor";
import {
  discardScheduledTaskEditor,
  markScheduledTaskEditorSaved,
  rebaseScheduledTaskEditor,
  scheduledTaskEditorSessionAtom,
} from "./scheduled-task-editor-state";
import {
  formatNextScheduledTaskRun,
  formatScheduledTaskInterval,
} from "./scheduledTaskPresentation";
import { getMessages, msg, T, useGT, useLocale, useMessages, Var } from "gt-react-native";
import type { MessageResolver } from "../../i18n/messages";

type ScheduledTaskRoutes = {
  SettingsScheduledTaskNew: undefined;
  SettingsScheduledTaskEdit: undefined;
  SettingsScheduledTaskModel: undefined;
  SettingsScheduledTaskBranch: undefined;
  SettingsScheduledTaskRepositories: undefined;
  SettingsScheduledTaskThread: undefined;
};

const DAYS = [1, 2, 3, 4, 5, 6, 0].map((index) => ({ index }));

const THREAD_MODE_LABELS: Record<ScheduledTaskThreadMode, string> = {
  new_thread: msg("New thread each run"),
  continue: msg("One thread, same conversation"),
  fresh_session: msg("One thread, fresh session"),
};

function taskScheduleLine(
  task: LiveScheduledTask,
  now: number,
  timeZone: string | undefined,
  resolve: MessageResolver,
  locale: string,
) {
  if (task.togglePending) return resolve(msg("Updating…"));
  const schedule = describeSchedule(task, timeZone, resolve, locale);
  if (!task.enabled) return resolve(msg`${{ schedule }} · Paused`);
  if (task.blockedByPolicy) return task.blockedByPolicy;
  if (!task.nextRunAt) return schedule;
  const nextRun = formatNextScheduledTaskRun(task.nextRunAt, now, resolve);
  return resolve(msg`${{ schedule }} · ${{ nextRun }}`);
}

function describeSchedule(
  task: ScheduledTask,
  timeZone: string | undefined,
  resolve: MessageResolver,
  locale: string,
): string {
  if (task.schedule.type === "webhook") return resolve(msg("On webhook"));
  if (task.schedule.type === "once") {
    const runAt = new Date(task.schedule.runAt);
    return resolve(
      msg`Once, ${{ date: formatRunAtDate(runAt) }} at ${{ time: formatRunAtTime(runAt) }}`,
    );
  }
  if (task.schedule.type === "interval")
    return formatScheduledTaskInterval(task.schedule.everyMs, resolve);
  const days = task.schedule.weekdays?.length
    ? repeatLabel(task.schedule.weekdays, resolve, locale)
    : resolve(msg("Every day"));
  const zone = scheduleTimeZoneLabel(timeZone, task.nextRunAt);
  const time = formatTime(task.schedule.timeOfDay);
  return zone === undefined
    ? resolve(msg`${{ days }} at ${{ time }}`)
    : resolve(msg`${{ days }} at ${{ time }} ${{ zone }}`);
}

// A stored wall time names no date or zone, so format it in UTC where nothing can shift it.
function formatTime(value: string): string {
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return value;
  return new Date(Date.UTC(2000, 0, 1, hours ?? 9, minutes ?? 0)).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  });
}

function formatRunAtDate(value: Date): string {
  return value.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

function formatRunAtTime(value: Date): string {
  return value.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function timePickerValue(value: string): Date {
  const [hours, minutes] = value.split(":").map(Number);
  // Native pickers read local hours, and 2000-01-01 has no DST change in any zone, unlike today.
  const time = new Date(2000, 0, 1);
  time.setHours(
    Number.isInteger(hours) ? (hours ?? 9) : 9,
    Number.isInteger(minutes) ? (minutes ?? 0) : 0,
    0,
    0,
  );
  return time;
}

function isWeekdays(weekdays: ReadonlyArray<number>): boolean {
  const days = new Set(weekdays);
  return days.size === 5 && [1, 2, 3, 4, 5].every((day) => days.has(day));
}

function repeatLabel(
  weekdays: ReadonlyArray<number>,
  resolve: MessageResolver,
  locale: string,
): string {
  const days = new Set(weekdays);
  if (days.size === 7) return resolve(msg("Every day"));
  if (isWeekdays(weekdays)) return resolve(msg("Weekdays"));
  return (
    DAYS.flatMap((day) => (days.has(day.index) ? [weekdayShortLabel(day.index, locale)] : [])).join(
      ", ",
    ) || resolve(msg("Choose days"))
  );
}

function FormField(props: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly keyboardType?: "decimal-pad" | "number-pad";
  readonly disabled?: boolean;
  readonly placeholder?: string;
  readonly borderTop?: boolean;
  readonly verbatim?: boolean;
}) {
  return (
    <>
      {props.borderTop ? <ListRowSeparator /> : null}
      <View className="px-4 pt-3">
        <Text
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="text-sm text-foreground"
        >
          {props.label}
        </Text>
        <RNTextInput
          accessibilityLabel={props.label}
          value={props.value}
          readOnly={props.disabled}
          onChangeText={props.onChange}
          textAlignVertical="center"
          keyboardType={props.keyboardType}
          placeholder={props.placeholder}
          autoCapitalize={props.verbatim ? "none" : undefined}
          autoCorrect={props.verbatim ? false : undefined}
          placeholderTextColorClassName="accent-placeholder"
          className="min-h-[44px] font-sans text-base text-foreground android:min-h-[48px]"
        />
      </View>
    </>
  );
}

function WebhookFilterRows(props: {
  readonly filters: ReadonlyArray<WebhookFilterDraft>;
  readonly disabled: boolean;
  readonly onChange: (
    update: (filters: ReadonlyArray<WebhookFilterDraft>) => ReadonlyArray<WebhookFilterDraft>,
  ) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const update = (id: WebhookFilterDraft["id"], patch: Partial<WebhookFilterDraft>) =>
    props.onChange((filters) =>
      filters.map((filter) => (filter.id === id ? { ...filter, ...patch } : filter)),
    );
  return (
    <>
      {props.filters.map((filter, index) => (
        <View key={filter.id}>
          <ListRowSeparator />
          <View className="flex-row items-center gap-3 ps-4 pe-0.5">
            <Text className="min-w-0 flex-1 text-sm text-foreground-muted">
              <T>
                Filter <Var>{index + 1}</Var>
              </T>
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Remove filter ${{ number: index + 1 }}`}
              disabled={props.disabled}
              onPress={() =>
                props.onChange((filters) => removeWebhookFilterDraft(filters, filter.id))
              }
              className="size-[44px] items-center justify-center active:opacity-70 android:size-[48px]"
            >
              <SymbolView name="trash" size={16} tintColorClassName="accent-danger-foreground" />
            </Pressable>
          </View>
          <FormField
            label={gt({ context: "webhook payload field path" })`Path`}
            value={filter.path}
            verbatim
            placeholder="body.action"
            disabled={props.disabled}
            onChange={(path) => update(filter.id, { path })}
          />
          <SettingsSelectRow
            label={gt({ context: "noun, the comparison a webhook filter applies" })`Test`}
            value={m(WEBHOOK_FILTER_OPS.find((option) => option.op === filter.op)?.label ?? "")}
            actions={
              props.disabled
                ? []
                : WEBHOOK_FILTER_OPS.map((option) => ({
                    id: option.op,
                    title: m(option.label),
                    state: option.op === filter.op ? ("on" as const) : undefined,
                  }))
            }
            onSelect={(id) => {
              const known = WEBHOOK_FILTER_OPS.find((option) => option.op === id);
              if (known) update(filter.id, { op: known.op });
            }}
          />
          {filter.op === "exists" ? null : (
            <FormField
              label={filter.op === "in" ? gt`Values, comma-separated` : gt`Value`}
              verbatim
              value={filter.value}
              // oxlint-disable-next-line supaterm/no-untranslated-copy -- webhook action values
              placeholder={filter.op === "in" ? "opened, reopened" : "opened"}
              disabled={props.disabled}
              onChange={(value) => update(filter.id, { value })}
            />
          )}
        </View>
      ))}
      {props.filters.length < MAX_WEBHOOK_FILTERS ? (
        <>
          <ListRowSeparator />
          <Pressable
            accessibilityRole="button"
            disabled={props.disabled}
            onPress={() =>
              props.onChange((filters) =>
                filters.length < MAX_WEBHOOK_FILTERS
                  ? [...filters, emptyWebhookFilterDraft()]
                  : filters,
              )
            }
            className={LIST_ROW_PRESSED_WITHOUT_RIPPLE_CLASS_NAME}
          >
            <ListRowLayout
              label={<T>Add filter</T>}
              accessory={<SymbolView name="plus" size={16} tintColorClassName="accent-icon" />}
            />
          </Pressable>
        </>
      ) : null}
      {props.filters.length > 0 ? (
        <Text className="px-4 pb-3 text-sm text-foreground-muted">
          <T>
            Runs only when every filter matches. Other requests are logged as filtered. Separate “is
            one of” values with commas; a value can't contain a comma.
          </T>
        </Text>
      ) : null}
    </>
  );
}

function PickerRow(props: {
  readonly label: string;
  readonly value: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly borderTop?: boolean;
}) {
  return (
    <>
      {props.borderTop ? <ListRowSeparator /> : null}
      <ListRow
        label={props.label}
        detail={props.value}
        onPress={props.onPress}
        disabled={props.disabled}
      />
    </>
  );
}

export function SettingsScheduledTasksRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const [now, setNow] = useState(Date.now);
  useFocusEffect(() => {
    const updateNow = () => setNow(Date.now());
    updateNow();
    const timer = setInterval(updateNow, 60_000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") updateNow();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  });
  const { availableTargets, selectedTargets, selectedProjectKey, projectGroups } =
    useSettingsEnvironmentFilter();
  const selectedGroup = projectGroups.find((group) => group.key === selectedProjectKey);
  const visibleEnvironments = settingsTargetsForProject(
    selectedTargets,
    selectedProjectKey === null ? null : selectedGroup,
  );
  const [firstEnvironment, ...laterEnvironments] = visibleEnvironments;
  const { startEditor, resetEditor, draftForEnvironment } = useScheduledTaskEditor();
  const navigation = useNavigation<NativeStackNavigationProp<ScheduledTaskRoutes>>();
  const insets = useSafeAreaInsets();
  const environmentMenu = useSettingsEnvironmentMenu();
  const newTask = () => {
    if (visibleEnvironments.length === 0) return;
    resetEditor();
    navigation.navigate("SettingsScheduledTaskNew");
  };

  return (
    <SettingsScreen
      title={gt`Scheduled tasks`}
      actions={[
        {
          accessibilityLabel: gt`New task`,
          icon: "plus",
          disabled: visibleEnvironments.length === 0,
          onPress: newTask,
        },
      ]}
      menus={[environmentMenu]}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {visibleEnvironments.length > 0 ? (
          visibleEnvironments.map((environment) => (
            <EnvironmentTasks
              key={environment.environmentId}
              environment={environment}
              now={now}
              projectIds={
                selectedProjectKey === null
                  ? null
                  : (selectedGroup?.members
                      .filter(
                        (member) => member.project.environmentId === environment.environmentId,
                      )
                      .map((member) => member.project.id) ?? [])
              }
              onOpen={(task) => {
                startEditor({
                  environmentId: environment.environmentId,
                  environmentLabel: environment.label,
                  draft: task ? editDraft(task) : draftForEnvironment(environment.environmentId),
                });
                if (task) navigation.navigate("SettingsScheduledTaskEdit");
                else navigation.navigate("SettingsScheduledTaskNew");
              }}
            />
          ))
        ) : (
          <SettingsNote>
            {availableTargets.length === 0
              ? gt`Connect an environment to view and create scheduled tasks.`
              : gt`No environments match these filters. Change the filter above.`}
          </SettingsNote>
        )}
        {firstEnvironment ? (
          <ScheduledTaskTemplates
            key={firstEnvironment.environmentId}
            environment={firstEnvironment}
            laterEnvironments={laterEnvironments}
            onUseTemplate={(environment, template) => {
              startEditor({
                environmentId: environment.environmentId,
                environmentLabel: environment.label,
                draft: {
                  ...draftForEnvironment(environment.environmentId),
                  title: m(template.title),
                  // English on purpose: the prompt is sent to the agent.
                  prompt: template.description,
                  schedule: scheduleDraftForTask(template),
                },
              });
              navigation.navigate("SettingsScheduledTaskNew");
            }}
          />
        ) : null}
      </ScrollView>
    </SettingsScreen>
  );
}

export function SettingsScheduledTaskNewRouteScreen() {
  const gt = useGT();
  return <SettingsScheduledTaskEditorScreen title={gt`New scheduled task`} />;
}

export function SettingsScheduledTaskEditRouteScreen() {
  const gt = useGT();
  return <SettingsScheduledTaskEditorScreen title={gt`Edit scheduled task`} />;
}

function SettingsScheduledTaskEditorScreen({ title }: { readonly title: string }) {
  const gt = useGT();
  const {
    editor,
    voiceOwnerKey,
    readEditor,
    setEditor,
    hasChanges,
    saving,
    setSaving,
    draftForEnvironment,
  } = useScheduledTaskEditor();
  const { availableTargets } = useSettingsEnvironmentFilter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  // Set once the save lands, so the removal guard lets the editor close.
  const saved = useRef(false);
  const ownerKey = editor ? `${voiceOwnerKey}:${editor.environmentId}` : null;
  const prompt = editor?.draft.prompt ?? "";
  const [selectionState, setSelectionState] = useState<{
    readonly ownerKey: string | null;
    readonly selection: ComposerEditorSelection;
  } | null>(null);
  const selection =
    selectionState?.ownerKey === ownerKey
      ? selectionState.selection
      : { start: prompt.length, end: prompt.length };
  const setSelection = (next: ComposerEditorSelection) =>
    setSelectionState({ ownerKey, selection: next });
  const setPrompt = (next: string) =>
    setEditor((current) =>
      current
        ? {
            ...current,
            draft: { ...current.draft, prompt: next },
          }
        : current,
    );
  const voiceInput = useVoiceInputController({
    ownerKey,
    label: editor?.draft.title.trim() || title,
    selection,
    readDraftMessage: () => {
      const current = readEditor();
      if (current?.environmentId !== editor?.environmentId) return null;
      return current?.draft.prompt ?? null;
    },
    onChangeSelection: setSelection,
    onChangeDraftMessage: (text) => {
      if (readEditor()?.environmentId === editor?.environmentId) setPrompt(text);
    },
    disabled: saving,
  });
  const discardDictation = voiceInput.discard;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the shared recorder must release this draft when its editor closes or changes environments
  useEffect(() => discardDictation, [discardDictation]);
  const preventRemove = hasChanges || saving || voiceInput.isBusy;
  usePreventRemove(preventRemove, ({ data }) => {
    if (saved.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) {
      Dialog.alert(gt`Saving task`, gt`Wait for the task to finish saving before leaving.`);
      return;
    }
    Dialog.alert(
      gt`Discard changes?`,
      gt`Your unsaved changes will be lost.`,
      [
        { text: gt`Keep editing`, style: "cancel" },
        {
          text: gt`Discard changes`,
          style: "destructive",
          onPress: () => {
            discardDictation();
            discardScheduledTaskEditor();
            navigation.dispatch(data.action);
          },
        },
      ],
      { cancelable: true },
    );
  });
  return (
    <SettingsScreen
      title={title}
      // Native Back pops before removal guards; a bar action lets the guard run first.
      guardBack={preventRemove}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {editor ? (
          <TaskForm
            key={editor.environmentId}
            environmentId={editor.environmentId}
            environmentLabel={
              availableTargets.find((target) => target.environmentId === editor.environmentId)
                ?.label ?? editor.environmentLabel
            }
            availableTargets={availableTargets}
            draft={editor.draft}
            saving={saving}
            setSaving={setSaving}
            dictationPending={voiceInput.blocksSubmission}
            promptField={
              <ScheduledTaskPromptField
                value={prompt}
                onChange={setPrompt}
                selection={selection}
                onChangeSelection={setSelection}
                disabled={saving}
                voiceInput={voiceInput}
              />
            }
            setDraft={(update) => {
              if (!saving)
                setEditor((current) =>
                  current ? { ...current, draft: update(current.draft) } : current,
                );
            }}
            setEnvironmentDraft={(update) => {
              if (!saving)
                setEditor((current) =>
                  current && current.environmentId === editor.environmentId
                    ? { ...current, draft: update(current.draft) }
                    : current,
                );
            }}
            onSaved={(task) => {
              if (navigation.isFocused()) {
                saved.current = true;
                markScheduledTaskEditorSaved();
                navigation.goBack();
                return;
              }
              if (readEditor() === null) return;
              // A covered editor now edits the task it created, so saving again does not create another.
              setEditor((current) =>
                current ? { ...current, draft: { ...current.draft, task } } : current,
              );
              markScheduledTaskEditorSaved();
            }}
            onChangeEnvironment={(target) => {
              setEditor((current) =>
                !current || target.environmentId === current.environmentId
                  ? current
                  : {
                      environmentId: target.environmentId,
                      environmentLabel: target.label,
                      draft: {
                        ...draftForEnvironment(target.environmentId),
                        title: current.draft.title,
                        prompt: current.draft.prompt,
                        schedule: current.draft.schedule,
                        enabled: current.draft.enabled,
                      },
                    },
              );
            }}
          />
        ) : (
          <SettingsNote>
            {availableTargets.length === 0
              ? gt`Connect an environment to create a scheduled task.`
              : gt`No environments match the current filters. Change the filters to create a task.`}
          </SettingsNote>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function TaskForm({
  environmentId,
  environmentLabel,
  availableTargets,
  draft,
  saving,
  setSaving,
  dictationPending,
  promptField,
  setDraft,
  setEnvironmentDraft,
  onSaved,
  onChangeEnvironment,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly availableTargets: readonly SettingsTarget[];
  readonly draft: Draft;
  readonly saving: boolean;
  readonly setSaving: (saving: boolean) => void;
  readonly dictationPending: boolean;
  readonly promptField: ReactNode;
  readonly setDraft: (update: (current: Draft) => Draft) => void;
  readonly setEnvironmentDraft: (update: (current: Draft) => Draft) => void;
  readonly onSaved: (task: ScheduledTask) => void;
  readonly onChangeEnvironment: (target: SettingsTarget) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { readEditor } = useScheduledTaskEditor();
  const navigation = useNavigation<NativeStackNavigationProp<ScheduledTaskRoutes>>();
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  // Pinned first. The chosen project stays listed after it is archived.
  const projects = useProjects()
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        (project.archivedAt == null ||
          project.id === draft.projectId ||
          project.id === draft.task?.projectId),
    )
    .sort((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));
  const draftProject = projects.find((project) => project.id === draft.projectId) ?? null;
  const automaticBaseRef = draft.workspace === "worktree" && !trimAsciiWhitespace(draft.baseRef);
  const automaticBaseRefCwd = automaticBaseRef ? (draftProject?.workspaceRoot ?? null) : null;
  const { choices: repositoryChoices } = useWorktreeRepositoryChoices(
    draftProject,
    draft.workspace === "worktree",
  );
  const repositorySelection = resolveWorktreeRepositorySelection(
    { choices: repositoryChoices, chosen: draft.repositories },
    m,
  );
  const automaticBaseRefs = usePaginatedBranches({
    environmentId,
    cwd: automaticBaseRefCwd,
    query: "",
  });
  const worktreeBaseRef = scheduledTaskWorktreeBaseRef(draft.baseRef, automaticBaseRefs.refs);
  // Until the project's refs load, the automatic base would save as `main`. A failed lookup falls back to it.
  const automaticBaseRefLoading =
    automaticBaseRefCwd !== null &&
    automaticBaseRefs.data === null &&
    automaticBaseRefs.error === null;
  const config = useEnvironmentServerConfig(environmentId);
  const destinationLabel = useScheduledTaskDestinationLabel(environmentId, draft.threadId);
  const boundThread = useScheduledTaskThread(environmentId, draft.threadId);
  // Bound runs use the thread's current model, so the locked row shows that one.
  const shownSelection =
    draft.threadId === null ? draft.modelSelection : (boundThread?.modelSelection ?? null);
  // Includes hidden models so the row can name a task's model that was hidden later.
  const modelOptions = buildModelOptions(
    config,
    null,
    undefined,
    draft.projectId,
    shownSelection !== null,
  );
  // Existing webhook tasks keep the option so they can still switch to a timer.
  const webhookDenial = managedCapabilityDenial(config?.managedPolicy, "webhookTasks", m);
  // The server refuses an enabled webhook task under this policy.
  const webhookBlockedByPolicy =
    draft.enabled && draft.schedule.mode === "webhook" && webhookDenial !== undefined;
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "scheduled task upsert",
    reportFailure: false,
  });
  const submissionPending = useRef(false);
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const [runAtPicker, setRunAtPicker] = useState<"date" | "time" | null>(null);
  const liveTask = tasks.data?.tasks.find((task) => task.id === draft.task?.id);
  const taskMissing = draft.task !== null && tasks.data !== null && !liveTask;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- synchronize the shared editor and its pickers with live task updates before the next input
  useLayoutEffect(() => {
    if (liveTask && !saving) rebaseScheduledTaskEditor(environmentId, liveTask);
  }, [environmentId, liveTask, saving]);
  const runAtZone = scheduleTimeZoneLabel(tasks.data?.timeZone);
  const eligibleTargets =
    draft.schedule.mode === "webhook"
      ? availableTargets.filter(
          (target) => target.serverConfig?.environment.capabilities.webhookTasks,
        )
      : availableTargets;
  const environmentUnavailable = !eligibleTargets.some(
    (target) => target.environmentId === environmentId,
  );

  const failure = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      void getMessages().then((resolveMessage) => {
        Dialog.alert(title, atomCommandFailureMessage(result, resolveMessage));
      });
    }
  };

  const offersOnce =
    config?.environment.capabilities.oneTimeSchedules === true ||
    draft.task?.schedule.type === "once";
  const offersThreadModes = config?.environment.capabilities.scheduledTaskThreadModes === true;
  const threadMode = offersThreadModes
    ? draft.threadMode
    : scheduledTaskThreadMode({ threadId: draft.threadId });
  const offersGateScripts = config?.environment.capabilities.scheduledTaskGateScripts === true;
  const save = async () => {
    const current = readEditor();
    if (!current || current.environmentId !== environmentId) return;
    const draft = current.draft;
    const base = appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.initial?.draft;
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      submissionPending.current ||
      saving ||
      dictationPending ||
      taskMissing ||
      environmentUnavailable ||
      automaticBaseRefLoading
    )
      return;
    const liveTask = tasks.data?.tasks.find((task) => task.id === draft.task?.id);
    if (draft.schedule.mode === "webhook" && !config?.environment.capabilities.webhookTasks) return;
    const sendWebhookSettings = cannotInheritWebhookSettings(
      base?.schedule.mode,
      liveTask?.schedule.type,
    );
    const schedule = scheduleFromDraft(draft.schedule, sendWebhookSettings);
    if (
      draft.schedule.mode === "webhook" &&
      parseMaxDeliveryAge(draft.schedule.maxDeliveryAgeMinutes) === undefined
    ) {
      Dialog.alert(
        gt`Invalid age limit`,
        gt`Enter whole minutes from 1 to ${{ max: MAX_WEBHOOK_DELIVERY_AGE_MINUTES }}, or leave it blank.`,
      );
      return;
    }
    if (draft.schedule.mode === "once" && !offersOnce) {
      Dialog.alert(
        gt`Once is not available here`,
        gt`This environment runs an older ${{ product: "Supaterm" }}. Update it to schedule a one-time task, or pick another schedule.`,
      );
      return;
    }
    if (
      draft.schedule.mode === "webhook" &&
      (sendWebhookSettings ||
        webhookFilterDraftsChanged(draft.schedule.savedFilters, draft.schedule.filters))
    ) {
      const parsedFilters = parseWebhookFilterDrafts(draft.schedule.filters, m);
      if ("error" in parsedFilters) {
        Dialog.alert(gt`Invalid filter`, parsedFilters.error);
        return;
      }
    }
    if (draft.schedule.mode === "webhook" && schedule === null) {
      Dialog.alert(
        gt`Invalid webhook settings`,
        gt`Each dedupe key must contain a valid request placeholder. The coalesce window must be whole seconds from 10 to 3600, or blank.`,
      );
      return;
    }
    if (
      !draft.title.trim() ||
      !draft.prompt.trim() ||
      !draft.projectId ||
      !draft.modelSelection ||
      !schedule ||
      (draft.workspace === "existing_worktree" && !draft.checkoutPath.trim())
    ) {
      Dialog.alert(
        gt`Incomplete task`,
        gt`Add a name, prompt, project, model, valid schedule, and checkout path if needed.`,
      );
      return;
    }
    if (!projects.some((project) => project.id === draft.projectId)) {
      Dialog.alert(gt`Project unavailable`, gt`Choose a project in this environment.`);
      return;
    }
    const input: ScheduledTaskUpsertInput = {
      ...(draft.task ? { id: draft.task.id, requireExisting: true } : {}),
      ...(schedule.type === "webhook" && draft.schedule.signature !== null
        ? { requireWebhookSignature: true }
        : {}),
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      projectId: draft.projectId,
      modelSelection: withImplicitFastModeSelection(draft.modelSelection, config?.providers ?? []),
      schedule,
      enabled: draft.enabled,
      threadId: draft.threadId,
      // A thread bound elsewhere during the edit is not the user's to drop.
      ...(draft.threadId === null && base?.threadId != null ? { unbindThread: true } : {}),
      ...(offersThreadModes ? { threadMode: draft.threadMode } : {}),
      ...(draft.sendMode === (draft.task?.sendMode ?? "queue") ? {} : { sendMode: draft.sendMode }),
      workspaceStrategy: scheduledTaskWorkspaceStrategy({
        mode: draft.workspace,
        baseRef: worktreeBaseRef,
        startFromOrigin: draft.startFromOrigin,
        worktreePath: draft.checkoutPath,
        selection: repositorySelection,
      }),
      // Tasks have no mode picker; a mode above the administrator's ceiling is refused.
      runtimeMode:
        clampManagedRuntimeMode(config?.managedPolicy, draft.runtimeMode) ?? draft.runtimeMode,
      ...(offersGateScripts ? { gateScript: draft.gateScript.trim() || null } : {}),
      creationSource: draft.task?.creationSource ?? "mobile",
    };
    submissionPending.current = true;
    setSaving(true);
    const result = await upsert({ environmentId, input });
    setSaving(false);
    submissionPending.current = false;
    if (result._tag === "Failure") {
      failure(gt`Could not save task`, result);
      return;
    }
    onSaved(result.value.task);
  };

  return (
    <View className="gap-6">
      <View
        className="gap-6"
        pointerEvents={saving ? "none" : "auto"}
        accessibilityElementsHidden={saving}
        importantForAccessibility={saving ? "no-hide-descendants" : "auto"}
      >
        {taskMissing ? (
          <SettingsNote tone="danger">
            <T>This task no longer exists.</T>
          </SettingsNote>
        ) : null}

        {environmentUnavailable ? (
          <SettingsNote live>
            <T>This environment is disconnected. Reconnect before saving.</T>
          </SettingsNote>
        ) : null}
        <SettingsSection>
          <FormField
            label={gt`Name`}
            disabled={saving}
            value={draft.title}
            placeholder={gt`Check for issues`}
            onChange={(title) => setDraft((current) => ({ ...current, title }))}
          />
          {promptField}
        </SettingsSection>

        <SettingsSection title={gt({ context: "section heading: project and model" })`Context`}>
          <SettingsSelectRow
            label={gt`Runs on`}
            value={environmentLabel}
            valueIcon={
              <EnvironmentMachineSymbol
                kind={resolveEnvironmentMachineKind(config)}
                size={18}
                tintColorClassName="accent-foreground-muted"
              />
            }
            actions={
              draft.task || saving || dictationPending
                ? []
                : eligibleTargets.map((target) => ({
                    id: target.environmentId,
                    title: target.label,
                    image:
                      ENVIRONMENT_MACHINE_SYMBOLS[
                        resolveEnvironmentMachineKind(target.serverConfig)
                      ],
                    state: target.environmentId === environmentId ? "on" : undefined,
                  }))
            }
            onSelect={(id) => {
              const target = eligibleTargets.find((entry) => entry.environmentId === id);
              if (target) onChangeEnvironment(target);
            }}
          />
          <SettingsSelectRow
            label={gt`Project`}
            borderTop
            value={
              projects.find((project) => project.id === draft.projectId)?.title ??
              (projects.length ? gt`Choose project` : gt`No projects available`)
            }
            actions={projects.map((project) => ({
              id: project.id,
              title: project.title,
              state: project.id === draft.projectId ? "on" : undefined,
            }))}
            onSelect={(id) => {
              const project = projects.find((item) => item.id === id);
              if (!project) return;
              setEnvironmentDraft((current) => {
                const selectedProvider = config?.providers.find(
                  (provider) => provider.instanceId === current.modelSelection?.instanceId,
                );
                const keepsExplicitModel =
                  current.modelSelectionIsExplicit &&
                  (current.modelSelection === null ||
                    !config?.settings ||
                    (selectedProvider
                      ? resolveReportedProviderEnabled(
                          config.settings,
                          project.id,
                          selectedProvider,
                        )
                      : resolveProjectProviderInstanceEnabled(
                          config.settings,
                          project.id,
                          current.modelSelection.instanceId,
                        )));
                return {
                  ...changeDraftProject(current, project.id),
                  modelSelection: keepsExplicitModel
                    ? current.modelSelection
                    : scheduledTaskDefaultModel(config, project),
                  modelSelectionIsExplicit: keepsExplicitModel,
                };
              });
            }}
          />
          <PickerRow
            label={gt`Model`}
            borderTop
            value={
              modelOptions.find(
                (option) =>
                  option.selection.instanceId === shownSelection?.instanceId &&
                  option.selection.model === shownSelection?.model,
              )?.label ??
              shownSelection?.model ??
              (modelOptions.length ? gt`Choose model` : gt`No models available`)
            }
            onPress={() => navigation.navigate("SettingsScheduledTaskModel")}
            // The saved selection only seeds new threads; bound runs ignore it.
            disabled={
              saving || dictationPending || environmentUnavailable || draft.threadId !== null
            }
          />
        </SettingsSection>

        <SettingsSection
          title={gt`Destination`}
          footer={
            threadMode === "new_thread"
              ? undefined
              : threadMode === "continue"
                ? draft.threadId === null
                  ? gt`Runs continue one conversation. The first run starts the thread. Deleting it also deletes this task.`
                  : gt`Runs continue one conversation. Deleting it also deletes this task.`
                : draft.threadId === null
                  ? gt`Runs share one thread, each in a fresh session without earlier runs' context. The first run starts the thread. Deleting it also deletes this task.`
                  : gt`Runs share one thread, each in a fresh session without earlier runs' context. Deleting it also deletes this task.`
          }
        >
          {offersThreadModes ? (
            <SettingsSelectRow
              label={gt`Runs go to`}
              value={m(THREAD_MODE_LABELS[threadMode])}
              actions={(Object.keys(THREAD_MODE_LABELS) as ScheduledTaskThreadMode[]).map(
                (mode) => ({
                  id: mode,
                  title: m(THREAD_MODE_LABELS[mode]),
                  state: threadMode === mode ? "on" : undefined,
                }),
              )}
              onSelect={(id) => {
                if (id === "new_thread")
                  setDraft((current) => ({ ...unbindDraftFromThread(current), threadMode: id }));
                else if (id === "continue" || id === "fresh_session")
                  setDraft((current) => ({ ...current, threadMode: id }));
              }}
            />
          ) : null}
          {!offersThreadModes || threadMode !== "new_thread" ? (
            <PickerRow
              label={gt`Thread`}
              borderTop={offersThreadModes}
              value={
                threadMode === "new_thread" ? m(THREAD_MODE_LABELS.new_thread) : destinationLabel
              }
              onPress={() => navigation.navigate("SettingsScheduledTaskThread")}
              disabled={!draft.projectId || saving || dictationPending || environmentUnavailable}
            />
          ) : null}
        </SettingsSection>

        {draft.threadMode === "continue" &&
        config?.environment.capabilities.scheduledTaskSendMode === true ? (
          <SettingsSection
            title={gt`Thread`}
            footer={m(SCHEDULED_TASK_SEND_MODE_COPY[draft.sendMode].description)}
          >
            <SettingsSelectRow
              label={gt({ context: "how a scheduled task sends its prompt" })`Delivery`}
              value={m(SCHEDULED_TASK_SEND_MODE_COPY[draft.sendMode].label)}
              actions={
                saving || dictationPending
                  ? []
                  : SCHEDULED_TASK_SEND_MODES.map((mode) => ({
                      id: mode,
                      title: m(SCHEDULED_TASK_SEND_MODE_COPY[mode].label),
                      state: mode === draft.sendMode ? "on" : undefined,
                    }))
              }
              onSelect={(id) => {
                const mode = SCHEDULED_TASK_SEND_MODES.find((candidate) => candidate === id);
                if (mode) setDraft((current) => ({ ...current, sendMode: mode }));
              }}
            />
          </SettingsSection>
        ) : null}

        <SettingsSection title={gt`Workspace`}>
          <SettingsSelectRow
            label={gt`Run in`}
            value={
              draft.workspace === "worktree"
                ? gt`New worktree`
                : draft.workspace === "root"
                  ? gt`Project checkout`
                  : gt`Specific checkout`
            }
            actions={[
              {
                id: "worktree",
                title: gt`New worktree`,
                state: draft.workspace === "worktree" ? "on" : undefined,
              },
              {
                id: "root",
                title: gt`Project checkout`,
                state: draft.workspace === "root" ? "on" : undefined,
              },
              {
                id: "existing_worktree",
                title: gt`Specific checkout`,
                state: draft.workspace === "existing_worktree" ? "on" : undefined,
              },
            ]}
            onSelect={(id) => {
              if (id === "worktree" || id === "root" || id === "existing_worktree")
                setDraft((current) => ({ ...current, workspace: id }));
            }}
          />
          {draft.workspace === "worktree" ? (
            <PickerRow
              label={gt`Base branch`}
              value={resolveNewTaskBranchLabel(
                {
                  branchName: automaticBaseRefLoading ? null : worktreeBaseRef,
                  startFromOrigin: draft.startFromOrigin,
                  workspaceMode: "worktree",
                },
                m,
              )}
              borderTop
              disabled={!draft.projectId || saving || dictationPending || environmentUnavailable}
              onPress={() => navigation.navigate("SettingsScheduledTaskBranch")}
            />
          ) : null}
          {draft.workspace === "worktree" &&
          repositoryChoices !== null &&
          (repositoryChoices.length > 0 || repositorySelection.unavailable.length > 0) ? (
            <PickerRow
              label={gt`Repositories`}
              value={
                repositorySelection.unavailable.length > 0
                  ? gt`A repository is unavailable`
                  : repositorySelection.label
              }
              borderTop
              disabled={saving || dictationPending || environmentUnavailable}
              onPress={() => navigation.navigate("SettingsScheduledTaskRepositories")}
            />
          ) : null}
          {draft.workspace === "existing_worktree" ? (
            <FormField
              label={gt`Checkout path`}
              disabled={saving}
              value={draft.checkoutPath}
              borderTop
              onChange={(checkoutPath) =>
                setEnvironmentDraft((current) => ({
                  ...current,
                  checkoutPath: resolvePastedPath(current.checkoutPath, checkoutPath),
                }))
              }
            />
          ) : null}
        </SettingsSection>

        <SettingsSection
          title={gt({ context: "noun, section heading" })`Schedule`}
          footer={
            draft.schedule.mode === "fixed_time"
              ? gt`Time uses the environment's time zone, which may differ from your phone's.`
              : undefined
          }
        >
          <View className="px-4 py-2">
            <SegmentedControl
              size="comfortable"
              variant="card"
              options={[
                { value: "fixed_time", label: gt`At a time` },
                // Older servers reject one-time schedules on save.
                ...(offersOnce || draft.schedule.mode === "once"
                  ? [
                      {
                        value: "once" as const,
                        label: gt({ context: "one-time schedule option" })`Once`,
                      },
                    ]
                  : []),
                { value: "interval", label: gt`Every interval` },
                ...((config?.environment.capabilities.webhookTasks &&
                  webhookDenial === undefined) ||
                draft.schedule.mode === "webhook"
                  ? [{ value: "webhook" as const, label: gt`On webhook` }]
                  : []),
              ]}
              selected={draft.schedule.mode}
              onSelect={(mode) => {
                setTimePickerOpen(false);
                setRunAtPicker(null);
                setDraft((current) => ({
                  ...current,
                  prompt:
                    mode === "webhook" && !current.prompt.trim()
                      ? DEFAULT_WEBHOOK_PROMPT
                      : current.prompt,
                  schedule: {
                    ...current.schedule,
                    mode,
                    runAt:
                      mode === "once" && !current.schedule.runAt
                        ? nextLocalHour(Date.now()).toISOString()
                        : current.schedule.runAt,
                  },
                }));
              }}
            />
          </View>
          {draft.schedule.mode === "fixed_time" ? (
            <>
              <ListRowSeparator />
              <ListActionRow
                label={gt({ context: "time of day" })`Time`}
                detail={
                  runAtZone
                    ? `${formatTime(draft.schedule.timeOfDay)} ${runAtZone}`
                    : formatTime(draft.schedule.timeOfDay)
                }
                accessibilityLabel={
                  runAtZone
                    ? gt`Time, ${{ time: formatTime(draft.schedule.timeOfDay) }} ${{ zone: runAtZone }}`
                    : gt`Time, ${{ time: formatTime(draft.schedule.timeOfDay) }}`
                }
                expanded={timePickerOpen}
                onPress={() => setTimePickerOpen((open) => !open)}
              />
              {timePickerOpen ? (
                <DateTimePicker
                  value={timePickerValue(draft.schedule.timeOfDay)}
                  mode="time"
                  display={Platform.OS === "ios" ? "spinner" : "default"}
                  onDismiss={() => setTimePickerOpen(false)}
                  onValueChange={(_, selected) => {
                    if (Platform.OS === "android") setTimePickerOpen(false);
                    const timeOfDay = `${String(selected.getHours()).padStart(2, "0")}:${String(selected.getMinutes()).padStart(2, "0")}`;
                    setDraft((current) => ({
                      ...current,
                      schedule: { ...current.schedule, timeOfDay },
                    }));
                  }}
                />
              ) : null}
              <SettingsSelectRow
                label={gt({ context: "noun, which days a task repeats on" })`Repeat`}
                value={repeatLabel(draft.schedule.weekdays, m, locale)}
                borderTop
                actions={[
                  {
                    id: "every_day",
                    title: gt`Every day`,
                    state: draft.schedule.weekdays.length === 7 ? "on" : undefined,
                  },
                  {
                    id: "weekdays",
                    title: gt`Weekdays`,
                    state: isWeekdays(draft.schedule.weekdays) ? "on" : undefined,
                  },
                  ...DAYS.map((day) => ({
                    id: String(day.index),
                    title: weekdayShortLabel(day.index, locale),
                    attributes: { keepsMenuPresented: true },
                    state: draft.schedule.weekdays.includes(day.index)
                      ? ("on" as const)
                      : undefined,
                  })),
                ]}
                onSelect={(id) => {
                  setDraft((current) => {
                    const weekdays =
                      id === "every_day"
                        ? DAYS.map((day) => day.index)
                        : id === "weekdays"
                          ? [1, 2, 3, 4, 5]
                          : (() => {
                              const day = DAYS.find((item) => String(item.index) === id);
                              if (!day) return current.schedule.weekdays;
                              return current.schedule.weekdays.includes(day.index)
                                ? current.schedule.weekdays.filter((index) => index !== day.index)
                                : [...current.schedule.weekdays, day.index];
                            })();
                    return { ...current, schedule: { ...current.schedule, weekdays } };
                  });
                }}
              />
            </>
          ) : webhookBlockedByPolicy ? (
            <>
              <ListRowSeparator />
              <Text className="px-4 py-3 text-sm text-foreground-muted">
                {gt`${{ reason: webhookDenial }} Switch the task to a timer, or turn it off, to save it.`}
              </Text>
            </>
          ) : draft.schedule.mode === "once" ? (
            (["date", "time"] as const).map((field) => {
              const runAt = new Date(draft.schedule.runAt);
              const label = field === "date" ? formatRunAtDate(runAt) : formatRunAtTime(runAt);
              return (
                <View key={field}>
                  <ListRowSeparator />
                  <ListActionRow
                    label={field === "date" ? gt`Date` : gt({ context: "time of day" })`Time`}
                    detail={label}
                    accessibilityLabel={
                      field === "date" ? gt`Date, ${{ date: label }}` : gt`Time, ${{ time: label }}`
                    }
                    expanded={runAtPicker === field}
                    onPress={() => setRunAtPicker((open) => (open === field ? null : field))}
                  />
                  {runAtPicker === field ? (
                    <DateTimePicker
                      value={runAt}
                      mode={field}
                      display={Platform.OS === "ios" ? "spinner" : "default"}
                      onDismiss={() => setRunAtPicker(null)}
                      onValueChange={(_, selected) => {
                        // Android shows a dialog that closes on pick; iOS stays inline.
                        if (Platform.OS === "android") setRunAtPicker(null);
                        setDraft((current) => ({
                          ...current,
                          schedule: { ...current.schedule, runAt: selected.toISOString() },
                        }));
                      }}
                    />
                  ) : null}
                </View>
              );
            })
          ) : draft.schedule.mode === "webhook" ? (
            <>
              <WebhookScheduleDetails
                environmentId={environmentId}
                task={canOperate ? (liveTask ?? null) : null}
                signatureConfigured={draft.schedule.signature !== null}
              />
              <WebhookFilterRows
                filters={draft.schedule.filters}
                disabled={saving}
                onChange={(update) =>
                  setDraft((current) => ({
                    ...current,
                    schedule: { ...current.schedule, filters: update(current.schedule.filters) },
                  }))
                }
              />
              <FormField
                label={gt`Duplicate request key`}
                verbatim
                value={draft.schedule.replayKey}
                placeholder="{{headers.delivery-id}}"
                disabled={saving}
                borderTop
                onChange={(replayKey) =>
                  setDraft((current) => ({
                    ...current,
                    schedule: { ...current.schedule, replayKey },
                  }))
                }
              />
              <Text className="px-4 pb-3 text-sm text-foreground-muted">
                <T>Requests with the same key run only once within 7 days.</T>
              </Text>
              <FormField
                label={gt`Coalesce key template`}
                verbatim
                value={draft.schedule.coalesceKey}
                placeholder="{{body.id}}"
                disabled={saving}
                borderTop
                onChange={(coalesceKey) =>
                  setDraft((current) => ({
                    ...current,
                    schedule: { ...current.schedule, coalesceKey },
                  }))
                }
              />
              <FormField
                label={gt`Coalesce window (seconds, 10–3600)`}
                value={draft.schedule.coalesceWindowSeconds}
                placeholder="120"
                keyboardType="number-pad"
                disabled={saving}
                borderTop
                onChange={(coalesceWindowSeconds) =>
                  setDraft((current) => ({
                    ...current,
                    schedule: { ...current.schedule, coalesceWindowSeconds },
                  }))
                }
              />
              <Text className="px-4 pb-3 text-sm text-foreground-muted">
                <T>
                  Coalescing runs the latest payload when the window from the first delivery closes.
                  Empty keys run normally.
                </T>
              </Text>
            </>
          ) : (
            <>
              <FormField
                label={gt`Minutes between runs`}
                value={draft.schedule.intervalMinutes}
                keyboardType="decimal-pad"
                disabled={saving}
                borderTop
                onChange={(intervalMinutes) =>
                  setDraft((current) => ({
                    ...current,
                    schedule: { ...current.schedule, intervalMinutes },
                  }))
                }
              />
              {!(parseIntervalMinutes(draft.schedule.intervalMinutes) >= 1) ? (
                <Text className="px-4 pb-3 text-sm text-danger-foreground">
                  <T>Intervals must be at least 1 minute. Update this interval before saving.</T>
                </Text>
              ) : draft.task?.schedule.type === "interval" &&
                draft.task.schedule.everyMs < 60_000 ? (
                <Text className="px-4 pb-3 text-sm text-foreground-muted">
                  <T>
                    This task previously ran more than once per minute. Saving requires an interval
                    of at least 1 minute.
                  </T>
                </Text>
              ) : null}
            </>
          )}
          {offersGateScripts && draft.schedule.mode !== "webhook" ? (
            <>
              <FormField
                label={gt`Gate script (optional)`}
                value={draft.gateScript}
                placeholder={scheduledTaskGateScriptExample(config.environment.platform.os)}
                disabled={saving}
                borderTop
                verbatim
                onChange={(gateScript) => setDraft((current) => ({ ...current, gateScript }))}
              />
              <Text className="px-4 pb-3 text-sm text-foreground-muted">
                <T>Runs before each scheduled run. The agent starts only if it exits 0.</T>
              </Text>
            </>
          ) : null}
        </SettingsSection>

        {draft.schedule.mode === "webhook" &&
        !webhookBlockedByPolicy &&
        canOperate &&
        liveTask?.schedule.type === "webhook" &&
        liveTask.webhook ? (
          <WebhookUrlRotation
            environmentId={environmentId}
            taskId={liveTask.id}
            disabled={saving || environmentUnavailable}
          />
        ) : null}

        <SettingsSection>
          <ListRowLayout
            label={gt({ context: "switch label, whether the task runs" })`Enabled`}
            accessory={
              <ThemedSwitch
                accessibilityLabel={gt`Task enabled`}
                value={draft.enabled}
                onValueChange={(enabled) => setDraft((current) => ({ ...current, enabled }))}
              />
            }
          />
        </SettingsSection>
      </View>
      <Button
        tone="primary"
        fullWidth
        loading={saving}
        disabled={
          !canOperate ||
          dictationPending ||
          taskMissing ||
          environmentUnavailable ||
          automaticBaseRefLoading ||
          webhookBlockedByPolicy
        }
        onPress={() => void save()}
        label={saving ? gt`Saving…` : draft.task ? gt`Save changes` : gt`Create task`}
      />
    </View>
  );
}

function WebhookScheduleDetails({
  environmentId,
  task,
  signatureConfigured,
}: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
  readonly signatureConfigured: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const preparedConnection = usePreparedConnection(environmentId);
  const connection = preparedConnection._tag === "Some" ? preparedConnection.value : null;
  const webhook = task?.schedule.type === "webhook" ? task.webhook : undefined;
  const resolved = webhook ? webhookAddress(webhook, connection, m) : null;
  return (
    <>
      <ListRowSeparator />
      <View className="gap-2 px-4 py-3">
        <Text className="text-sm text-foreground-muted">
          {gt`The prompt can use ${{ body: "{{body.a.b}}" }}, ${{ headers: "{{headers.name}}" }}, ${{ query: "{{query.name}}" }}, ${{ wholeBody: "{{body}}" }} and ${{ request: "{{request}}" }}. The filled-in prompt is all the agent sees.`}
        </Text>
        {task === null || resolved === null ? (
          <Text className="text-sm text-foreground-muted">
            <T>Save the task to get its webhook URL.</T>
          </Text>
        ) : (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Copy webhook URL`}
              accessibilityHint={gt`Copies the URL to the clipboard`}
              disabled={!resolved.copyable}
              onPress={() => void tryCopyTextWithHaptic(resolved.address)}
              className="gap-1 active:opacity-70"
            >
              <Text textRole="body" className="text-foreground">
                {resolved.copyable ? gt`Webhook URL` : gt`Webhook path`}
              </Text>
              <Text className="text-sm text-foreground-muted" numberOfLines={2} selectable>
                {resolved.address}
              </Text>
            </Pressable>
            {resolved.note !== null ? (
              <Text className="text-sm text-foreground-muted">{resolved.note}</Text>
            ) : null}
          </>
        )}
        {signatureConfigured ? (
          <Text className="text-sm text-foreground-muted">
            <T>Signature check configured on desktop/web.</T>
          </Text>
        ) : null}
      </View>
    </>
  );
}

function WebhookUrlRotation({
  environmentId,
  taskId,
  disabled,
}: {
  readonly environmentId: EnvironmentId;
  readonly taskId: ScheduledTask["id"];
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const [rotating, setRotating] = useState(false);
  const rotate = useAtomCommand(serverEnvironment.rotateScheduledTaskWebhookToken, {
    label: "scheduled task rotate webhook token",
    reportFailure: false,
  });
  return (
    <SettingsSection>
      <ListActionRow
        tone="danger"
        label={rotating ? gt`Rotating…` : gt`Rotate URL`}
        loading={rotating}
        disabled={disabled || rotating}
        onPress={() =>
          Dialog.alert(gt`Rotate URL?`, gt`The current URL stops working immediately.`, [
            { text: gt`Cancel`, style: "cancel" },
            {
              text: gt({ context: "verb, replace the webhook URL" })`Rotate`,
              style: "destructive",
              onPress: () => {
                setRotating(true);
                void rotate({ environmentId, input: { id: taskId } }).then(async (result) => {
                  setRotating(false);
                  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                    Dialog.alert(
                      gt`Could not rotate URL`,
                      atomCommandFailureMessage(result, await getMessages()),
                    );
                  }
                });
              },
            },
          ])
        }
      />
    </SettingsSection>
  );
}

function EnvironmentTasks({
  environment,
  now,
  projectIds,
  onOpen,
}: {
  readonly environment: SettingsTarget;
  readonly now: number;
  readonly projectIds: readonly ProjectId[] | null;
  readonly onOpen: (task: ScheduledTask | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const environmentId = environment.environmentId;
  const newTaskLabel = gt`New task`;
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const data = tasks.error ? null : tasks.data;
  const visibleTasks = data?.tasks.filter(
    (task) => projectIds === null || projectIds.includes(task.projectId),
  );
  const empty = visibleTasks?.length === 0;
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const setEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "scheduled task enabled",
    reportFailure: false,
  });
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled task run",
    reportFailure: false,
  });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled task delete",
    reportFailure: false,
  });
  const selectDetail = useSelectWorkspaceDetail();
  const failure = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      void getMessages().then((resolveMessage) => {
        Dialog.alert(title, atomCommandFailureMessage(result, resolveMessage));
      });
    }
  };

  const act = async (task: LiveScheduledTask, action: "run" | "delete" | { enabled: boolean }) => {
    if (task.togglePending || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return;
    const id = task.id;
    if (action === "run") {
      failure(gt`Could not run task`, await runNow({ environmentId, input: { id } }));
    } else if (action === "delete") {
      failure(gt`Could not delete task`, await remove({ environmentId, input: { id } }));
    } else {
      failure(
        gt`Could not update task`,
        await setEnabled({ environmentId, input: { id, enabled: action.enabled } }),
      );
    }
  };

  return (
    <SettingsSection
      title={environment.label}
      titleIcon={
        <EnvironmentMachineSymbol
          kind={resolveEnvironmentMachineKind(environment.serverConfig)}
          size={16}
          tintColorClassName={
            Platform.OS === "android" ? "accent-primary" : "accent-foreground-muted"
          }
        />
      }
      problem={tasks.error ?? undefined}
      footer={
        empty
          ? projectIds === null
            ? gt`No scheduled tasks yet.`
            : gt`No tasks in this project.`
          : undefined
      }
    >
      {tasks.error || tasks.data ? null : <ListRowLayout disabled label={<T>Loading tasks…</T>} />}
      {visibleTasks?.map((task, index) => {
        const scheduleLine = taskScheduleLine(task, now, data?.timeZone, m, locale);
        const disabled = !canOperate || !!task.togglePending;
        const toggleDisabled = disabled || (!task.enabled && !!task.blockedByPolicy);
        const lastRunLine = task.lastRunError
          ? gt`Last run failed: ${{ error: task.lastRunError }}`
          : null;
        return (
          <Animated.View
            key={task.id}
            entering={FadeIn.duration(140)}
            exiting={FadeOut.duration(120)}
            layout={LinearTransition.duration(180)}
          >
            {index > 0 ? <ListRowSeparator /> : null}
            <View className="flex-row items-center gap-1 pe-0.5">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={[gt`Edit ${{ title: task.title }}`, scheduleLine, lastRunLine]
                  .filter(Boolean)
                  .join(", ")}
                disabled={task.togglePending}
                accessibilityState={{ busy: task.togglePending }}
                onPress={() => onOpen(task)}
                className="min-h-16 min-w-0 flex-1 justify-center gap-0.5 py-3 ps-4 active:opacity-70"
              >
                <Text textRole="body" className="text-foreground" numberOfLines={2}>
                  {task.title}
                </Text>
                <Text textRole="footnote" className="text-foreground-muted">
                  {scheduleLine}
                </Text>
                {lastRunLine ? (
                  <Text textRole="footnote" className="text-danger-foreground" numberOfLines={2}>
                    {lastRunLine}
                  </Text>
                ) : null}
              </Pressable>
              <ThemedSwitch
                accessibilityLabel={gt`${{ label: gt`Task enabled` }}, ${{ value: task.title }}`}
                value={task.enabled}
                style={{ alignSelf: "center" }}
                disabled={toggleDisabled}
                onValueChange={(enabled) => void act(task, { enabled })}
              />
              <Menu
                actions={[
                  {
                    id: "edit",
                    title: gt`Edit`,
                    image: "pencil",
                    attributes: { disabled: !!task.togglePending },
                  },
                  ...(task.threadId !== null && scheduledTaskThreadMode(task) !== "new_thread"
                    ? [{ id: "thread", title: gt`Open thread`, image: "bubble.left" }]
                    : []),
                  {
                    id: "toggle",
                    title: task.enabled ? gt`Pause` : gt`Resume`,
                    image: task.enabled ? "pause" : "play",
                    attributes: { disabled: toggleDisabled },
                  },
                  ...(task.schedule.type === "webhook"
                    ? []
                    : [
                        {
                          id: "run",
                          title: gt`Run now`,
                          image: "arrow.right.circle",
                          attributes: { disabled },
                        },
                      ]),
                  {
                    id: "delete",
                    title: gt({ context: "verb, deletes the scheduled task" })`Delete`,
                    image: "trash",
                    attributes: { destructive: true, disabled },
                  },
                ]}
                onPressAction={({ nativeEvent }) => {
                  const action = nativeEvent.event;
                  if (action !== "edit" && action !== "thread" && disabled) return;
                  if (action === "edit") {
                    if (!task.togglePending) onOpen(task);
                  } else if (action === "thread" && task.threadId !== null) {
                    selectDetail({
                      name: "Thread",
                      params: {
                        environmentId: String(environmentId),
                        threadId: String(task.threadId),
                      },
                    });
                  } else if (action === "delete") {
                    Dialog.alert(gt`Delete task?`, task.title, [
                      { text: gt`Cancel`, style: "cancel" },
                      {
                        text: gt({ context: "verb, deletes the scheduled task" })`Delete`,
                        style: "destructive",
                        onPress: () => void act(task, "delete"),
                      },
                    ]);
                  } else if (action === "toggle") {
                    void act(task, { enabled: !task.enabled });
                  } else if (action === "run") {
                    void act(task, action);
                  }
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Actions for ${{ title: task.title }}`}
                  className="size-[44px] items-center justify-center active:opacity-60 android:size-[48px]"
                >
                  <SymbolView
                    name="ellipsis"
                    size={18}
                    tintColorClassName="accent-icon"
                    type="monochrome"
                  />
                </Pressable>
              </Menu>
            </View>
          </Animated.View>
        );
      })}
      {empty && canOperate ? (
        <ListActionRow
          icon="plus"
          label={newTaskLabel}
          accessibilityLabel={gt`${{ label: newTaskLabel }}, ${{ value: environment.label }}`}
          onPress={() => onOpen(null)}
        />
      ) : null}
    </SettingsSection>
  );
}

function ScheduledTaskTemplates({
  environment,
  laterEnvironments,
  onUseTemplate,
}: {
  readonly environment: SettingsTarget;
  readonly laterEnvironments: readonly SettingsTarget[];
  readonly onUseTemplate: (environment: SettingsTarget, template: ScheduledTaskTemplate) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const environmentId = environment.environmentId;
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  if (tasks.error || tasks.data?.tasks.length !== 0 || !canOperate) {
    const [nextEnvironment, ...restEnvironments] = laterEnvironments;
    return nextEnvironment ? (
      <ScheduledTaskTemplates
        key={nextEnvironment.environmentId}
        environment={nextEnvironment}
        laterEnvironments={restEnvironments}
        onUseTemplate={onUseTemplate}
      />
    ) : null;
  }
  const useTemplateLabel = gt`Use template`;
  return (
    <SettingsSection title={gt`Start from an example`} separated>
      {SCHEDULED_TASK_TEMPLATES.map((template) => (
        <ListRow
          key={template.id}
          label={m(template.title)}
          description={m(template.description)}
          meta={
            <Text
              textRole="footnote"
              className="text-foreground-muted"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {m(template.badge)}
            </Text>
          }
          accessibilityLabel={[
            gt`${{ label: useTemplateLabel }}, ${{ value: m(template.title) }}`,
            m(template.description),
            m(template.badge),
          ].join(", ")}
          onPress={() => onUseTemplate(environment, template)}
        />
      ))}
    </SettingsSection>
  );
}
