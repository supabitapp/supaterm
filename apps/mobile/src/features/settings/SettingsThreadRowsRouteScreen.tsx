import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useAtomValue } from "@effect/atom-react";
import {
  COMPACT_THREAD_ROW_LAYOUT,
  MOBILE_DEFAULT_STORED_LAYOUT,
  SIDEBAR_ROW_ITEMS,
  THREAD_ROWS_OPTIONS,
  findSidebarRowToken,
  insertSidebarRowSpacer,
  isDefaultSidebarRowLayout,
  moveSidebarRowToken,
  resolveSidebarRowLayout,
  setSidebarRowLineKept,
  setSidebarRowTokenForm,
  sidebarRowItemForms,
  storedSidebarRowLayout,
  withoutSidebarRowItem,
  type SidebarRowItemForm,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "@supaterm/client-runtime/thread-row-layout";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MOBILE_SHAPE } from "../../lib/designTokens";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { cn } from "../../lib/cn";
import { formatCompactRelativeTime } from "@supaterm/client-runtime/relative-time";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { presentThreadPr } from "../../state/thread-pr-presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  ThreadRowLines,
  ThreadRowStatus,
  threadRowItemNode,
  useThreadRowMetrics,
  type ThreadRowItemContent,
  type ThreadRowStatusValue,
} from "../threads/thread-list-items";
import {
  changeThreadSwipe,
  DEFAULT_THREAD_SWIPES,
  hasDefaultThreadSwipes,
  THREAD_SWIPE_ACTIONS,
} from "../../lib/threadSwipePreferences";
import { THREAD_LIST_ROW_CONTENT_CLASS_NAME } from "../threads/thread-list-row-appearance";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { threadRowLayoutEditedAt, useThreadRows } from "../threads/thread-row-layout";
import { ThreadRowLayoutLanes } from "./ThreadRowLayoutLanes";

const SAMPLE_ENVIRONMENT_ID = EnvironmentId.make("thread-rows-sample");
const SAMPLE_NOW = Date.parse("2026-01-02T12:00:00Z");
const HOUR = 3_600_000;

/**
 * The built-in sample threads: a working one with every item, a done one, and one with only a
 * project and a title.
 */
function useSampleContent() {
  const gt = useGT();
  const m = useMessages();
  const metrics = useThreadRowMetrics();
  // The working timer counts from the real clock, so it runs while the preview is open.
  const [workingSince] = useState(() => new Date(Date.now() - 4 * 60_000).toISOString());
  const title = gt({ context: "sample thread title" })`Add dynamic workflows to mobile`;
  const full: ThreadRowItemContent = {
    environmentId: SAMPLE_ENVIRONMENT_ID,
    title,
    titleClassName: "text-base text-foreground-muted",
    project: {
      title: "supaterm",
      projectIcon: { kind: "monogram", text: "ST", color: "blue" },
      workspaceRoot: null,
      faviconPath: null,
    },
    projectIconClassName: "opacity-60",
    projectDisplayName: "supaterm",
    branch: "supaterm/mobile-workflows",
    issues: [{ displayKey: "#41" }, { displayKey: "#42" }],
    pr: presentThreadPr(
      {
        number: 18642,
        title,
        url: "https://example.com/pull/18642",
        baseRef: "main",
        headRef: "supaterm/mobile-workflows",
        state: "merged",
      },
      null,
      m,
    ),
    environmentLabel: gt({ context: "sample machine name" })`Studio Mac`,
    environmentMachine: "laptop",
    agents: {
      instance: {
        driverKind: ProviderDriverKind.make("codex"),
        displayName: "Codex",
        showBadge: false,
      },
      iconUrl: null,
      nameLabel: null,
    },
    subagents: 2,
    timeLabel: formatCompactRelativeTime(
      new Date(SAMPLE_NOW - 3 * HOUR).toISOString(),
      m,
      SAMPLE_NOW,
    ),
    metrics,
    tone: {
      text: "text-foreground-tertiary",
      icon: "accent-foreground-tertiary",
      mutedIcon: "accent-foreground-muted",
      time: "text-foreground-tertiary",
      providerSurfaceColor: undefined,
    },
  };
  const sparse: ThreadRowItemContent = {
    ...full,
    title: gt({ context: "sample thread title" })`Quick question about the sidebar`,
    branch: null,
    issues: undefined,
    pr: null,
    environmentLabel: null,
    agents: null,
    subagents: 0,
    timeLabel: formatCompactRelativeTime(
      new Date(SAMPLE_NOW - 48 * HOUR).toISOString(),
      m,
      SAMPLE_NOW,
    ),
  };
  const done: ThreadRowItemContent = {
    ...full,
    titleClassName: "text-base font-supaterm-medium text-foreground",
    projectIconClassName: undefined,
    title: gt({ context: "sample thread title" })`Fix the flaky deploy check`,
    issues: undefined,
    pr: null,
    subagents: 0,
    timeLabel: formatCompactRelativeTime(
      new Date(SAMPLE_NOW - 26 * HOUR).toISOString(),
      m,
      SAMPLE_NOW,
    ),
  };
  const rows = [
    {
      key: "full",
      content: full,
      status: { kind: "status", status: "working", timerStartedAt: workingSince },
    },
    { key: "done", content: done, status: { kind: "status", status: "ready" } },
    { key: "sparse", content: sparse, status: null },
  ] satisfies ReadonlyArray<{
    key: string;
    content: ThreadRowItemContent;
    status: ThreadRowStatusValue | null;
  }>;
  return { full, rows };
}

/** A pictured choice card, used for Row height and for an item's forms. */
function PictureChoice(props: {
  readonly label: string;
  readonly picture: ReactNode;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.selected, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="flex-1 justify-between gap-3 bg-grouped-card p-3 active:opacity-70"
      style={{ borderRadius: MOBILE_SHAPE.group.compact }}
    >
      {props.picture}
      <View className="flex-row items-center gap-2 px-0.5">
        {props.selected ? (
          <View className="size-5 items-center justify-center rounded-full bg-primary">
            <SymbolView name="checkmark" size={12} tintColorClassName="accent-primary-foreground" />
          </View>
        ) : (
          <View className="size-5 rounded-full border-[1.5px] border-foreground-tertiary" />
        )}
        <Text textRole="footnote" className="shrink font-supaterm-medium">
          {props.label}
        </Text>
      </View>
    </Pressable>
  );
}

// Lines each sketched thread has: one full, one with only a title, one without a last line.
const SKETCH_ROWS = [
  { key: "full", lines: [true, true, true] },
  { key: "title-only", lines: [false, true, false] },
  { key: "no-last-line", lines: [true, true, false] },
] as const;
const SKETCH_LINES = ["project", "title", "details"] as const;
const SKETCH_LINE_WIDTHS = [40, 80, 60] as const;

function HeightSketch(props: { readonly sameHeight: boolean }) {
  // Fit each thread drops a thread's empty lines; Same height keeps them as blank space.
  return (
    <View className="gap-1 rounded-xl bg-screen p-2">
      {SKETCH_ROWS.map(({ key, lines }) => (
        <View key={key} className="gap-1 rounded-md bg-subtle px-2 py-[7px]">
          {SKETCH_LINES.map((name, line) =>
            lines[line] || props.sameHeight ? (
              <View
                key={name}
                className={cn(
                  "h-1 rounded-sm",
                  lines[line] &&
                    (line === 1 ? "bg-foreground-secondary" : "bg-foreground-tertiary"),
                )}
                style={{ width: `${SKETCH_LINE_WIDTHS[line]}%` }}
              />
            ) : null,
          )}
        </View>
      ))}
    </View>
  );
}

export function SettingsThreadRowsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const ready = AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const save = useAtomCommand(saveMobilePreferences);
  const { rows, setRows } = useThreadRows();
  const detailed = rows === "detailed";
  const m = useMessages();
  const sample = useSampleContent();
  const [dragging, setDragging] = useState(false);
  const [formKey, setFormKey] = useState<string | null>(null);
  const swipes = (ready ? preferences.value.threadSwipes : undefined) ?? DEFAULT_THREAD_SWIPES;
  const swipeLabels = {
    "mark-done": gt`Mark as Done`,
    pin: gt({ context: "verb, thread action" })`Pin`,
    "copy-thread": gt`Copy thread`,
    "mark-unread": gt`Mark unread`,
    snooze: gt({ context: "verb, thread action" })`Snooze`,
  };
  const swipeRows = [
    { slot: "full", title: gt`Full swipe`, choices: THREAD_SWIPE_ACTIONS },
    {
      slot: "secondary",
      title: gt`Second button`,
      choices: THREAD_SWIPE_ACTIONS.filter((id) => id !== swipes.full),
    },
  ] as const;
  const layout = resolveSidebarRowLayout(
    AsyncResult.isSuccess(preferences) ? (preferences.value.threadRowLayout ?? {}) : {},
    MOBILE_DEFAULT_STORED_LAYOUT,
  );
  // The thread list does not track terminals, so the preview leaves them out as the list does.
  const rowLayout = detailed
    ? withoutSidebarRowItem(layout, "terminals")
    : COMPACT_THREAD_ROW_LAYOUT;
  // Each edit reads the newest saved layout, so quick changes never undo one another.
  const edit = (change: (current: SidebarRowLayout) => SidebarRowLayout) => {
    void save({
      transform: (current) => ({
        // Chosen outright, so an arrangement edited back to the stock one stays on Detailed.
        threadRows: "detailed",
        threadRowLayout: storedSidebarRowLayout(
          change(
            resolveSidebarRowLayout(current.threadRowLayout ?? {}, MOBILE_DEFAULT_STORED_LAYOUT),
          ),
          MOBILE_DEFAULT_STORED_LAYOUT,
        ),
        threadRowLayoutSetAt: threadRowLayoutEditedAt(current),
      }),
    });
  };
  const sameHeight = layout.keepLines.length > 0;
  const formItem = formKey ? findSidebarRowToken(layout, formKey) : null;
  const formToken = formItem?.token;
  const setSameHeight = (value: boolean) =>
    edit((current) =>
      setSidebarRowLineKept(setSidebarRowLineKept(current, "middle", value), "bottom", value),
    );

  return (
    <SettingsScreen title={gt`Thread rows`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        scrollEnabled={!dragging}
      >
        <SettingsSection
          footer={gt`Compact rows take one line. Detailed rows add a second, and you choose what they show.`}
        >
          {THREAD_ROWS_OPTIONS.map((option, index) => (
            <SettingsChoiceRow
              key={option.value}
              label={m(option.label)}
              selected={rows === option.value}
              separated={index > 0}
              disabled={!ready}
              onPress={() => setRows(option.value)}
            />
          ))}
        </SettingsSection>
        <SettingsSection>
          <SettingsSwitchRow
            label={gt`Group color background`}
            value={ready && preferences.value.sidebarThreadGroupTint === true}
            disabled={!ready}
            onValueChange={(value) => void save({ sidebarThreadGroupTint: value })}
          />
        </SettingsSection>
        <SettingsSection
          title={gt({ context: "sample of how thread rows look" })`Preview`}
          trailing={
            <Text textRole="label" className="shrink pr-4 text-right text-foreground-tertiary">
              {gt`Sample threads`}
            </Text>
          }
        >
          <View pointerEvents="none">
            {sample.rows.map(({ key, content, status }) => (
              <View key={key} className={THREAD_LIST_ROW_CONTENT_CLASS_NAME}>
                <ThreadRowLines
                  content={content}
                  layout={rowLayout}
                  status={
                    status ? (
                      <ThreadRowStatus
                        environmentId={content.environmentId}
                        selected={false}
                        textClassName={content.tone.text}
                        value={status}
                      />
                    ) : undefined
                  }
                />
              </View>
            ))}
          </View>
        </SettingsSection>
        {detailed ? (
          <>
            <SettingsSection
              title={gt({ context: "arrangement of items in a thread row" })`Layout`}
              trailing={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Add spacer`}
                  disabled={!ready}
                  onPress={() =>
                    edit(
                      (current) =>
                        insertSidebarRowSpacer(current, "bottom", Number.POSITIVE_INFINITY).layout,
                    )
                  }
                  className="-my-4 flex-row items-center gap-1 py-4 pr-4 pl-2 active:opacity-60"
                  style={{ opacity: ready ? 1 : 0.4 }}
                >
                  <SymbolView name="plus" size={14} tintColorClassName="accent-primary-text" />
                  <Text className="font-supaterm-medium text-primary-text">
                    {gt({ context: "flexible empty space in a layout" })`Spacer`}
                  </Text>
                </Pressable>
              }
              footer={gt`Touch and hold an item to drag it to another line, or to Hidden to hide it. Tap the title, Branch or Environment to change how it shows.`}
            >
              <ThreadRowLayoutLanes
                layout={layout}
                disabled={!ready}
                edit={edit}
                sample={{ ...sample.full, title: gt`Thread title` }}
                onDragActiveChange={setDragging}
                onChooseForm={(token) => setFormKey(token.key)}
              />
            </SettingsSection>
            <View className="gap-2">
              <Text
                accessibilityRole="header"
                textRole="footnote"
                className="px-4 font-supaterm-medium text-foreground-secondary"
              >
                {gt`Row height`}
              </Text>
              <View accessibilityRole="radiogroup" className="flex-row gap-2.5">
                <PictureChoice
                  label={gt`Fit each thread`}
                  picture={<HeightSketch sameHeight={false} />}
                  selected={!sameHeight}
                  disabled={!ready}
                  onPress={() => setSameHeight(false)}
                />
                <PictureChoice
                  label={gt({ context: "every thread row has the same height" })`Same height`}
                  picture={<HeightSketch sameHeight />}
                  selected={sameHeight}
                  disabled={!ready}
                  onPress={() => setSameHeight(true)}
                />
              </View>
            </View>
            <View className="rounded-full bg-grouped-card">
              <Button
                label={gt`Reset to default`}
                tone="text"
                fullWidth
                disabled={!ready || isDefaultSidebarRowLayout(layout, MOBILE_DEFAULT_STORED_LAYOUT)}
                onPress={() => {
                  void save({
                    transform: (current) => ({
                      threadRows: "detailed",
                      threadRowLayout: {},
                      threadRowLayoutSetAt: threadRowLayoutEditedAt(current),
                    }),
                  });
                }}
              />
            </View>
          </>
        ) : null}
        <SettingsSection
          title={gt`Swipe actions`}
          footer={gt`A full swipe runs the first button. Snooze opens a time picker.`}
        >
          {swipeRows.map(({ slot, title, choices }) => (
            <Menu
              key={slot}
              title={title}
              actions={choices.map((id) => ({
                id,
                title: swipeLabels[id],
                state: id === swipes[slot] ? ("on" as const) : ("off" as const),
              }))}
              onPressAction={({ nativeEvent }) => {
                const id = nativeEvent.event;
                void save({
                  transform: (current) => ({
                    threadSwipes: changeThreadSwipe(
                      current.threadSwipes ?? DEFAULT_THREAD_SWIPES,
                      slot,
                      id,
                    ),
                  }),
                });
              }}
            >
              <SettingsRow
                disabled={!ready}
                icon={slot === "full" ? "arrow.left" : "ellipsis"}
                label={title}
                valuePosition="trailing"
                value={swipeLabels[swipes[slot]]}
              />
            </Menu>
          ))}
          {!hasDefaultThreadSwipes(swipes) ? (
            <Button
              label={gt`Reset swipe actions`}
              tone="text"
              fullWidth
              onPress={() => void save({ threadSwipes: DEFAULT_THREAD_SWIPES })}
            />
          ) : null}
        </SettingsSection>
      </ScreenScrollView>
      {formToken?.form ? (
        <ItemFormSheet
          token={formToken}
          form={formToken.form}
          content={sample.full}
          disabled={!ready}
          onChoose={(form) =>
            edit((current) => setSidebarRowTokenForm(current, formToken.key, form))
          }
          onHide={
            // Every row needs its title, so it cannot be hidden.
            formItem?.line === "hidden" || formToken.id === "title"
              ? null
              : () => {
                  edit((current) =>
                    moveSidebarRowToken(current, formToken.key, "hidden", Number.POSITIVE_INFINITY),
                  );
                  setFormKey(null);
                }
          }
          onClose={() => setFormKey(null)}
        />
      ) : null}
    </SettingsScreen>
  );
}

// Icon only comes first, as it is the reason to open the sheet.
const FORM_ORDER: ReadonlyArray<SidebarRowItemForm> = [
  "compact",
  "wide",
  "name",
  "truncate",
  "wrap",
];

/** Icon only keeps a name, such as a computer's, off the thread list; Title can wrap or not. */
function ItemFormSheet(props: {
  readonly token: SidebarRowToken;
  readonly form: SidebarRowItemForm;
  readonly content: ThreadRowItemContent;
  readonly disabled: boolean;
  readonly onChoose: (form: SidebarRowItemForm) => void;
  /** Null when the item is already hidden. */
  readonly onHide: (() => void) | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const forms = FORM_ORDER.filter((form) => sidebarRowItemForms(props.token.id).includes(form));
  const formLabel = (form: SidebarRowItemForm) => {
    switch (form) {
      case "compact":
        return gt`Icon only`;
      case "wide":
        return gt`Icon and name`;
      case "name":
        return gt`Name only`;
      case "truncate":
        return gt({ context: "thread title stays on one line" })`One line`;
      case "wrap":
        return gt({ context: "thread title may wrap" })`Wrap to two lines`;
    }
  };
  const name = m(
    SIDEBAR_ROW_ITEMS.find((item) => item.id === props.token.id)?.label ??
      SIDEBAR_ROW_ITEMS[0].label,
  );
  return (
    <Sheet title={gt`Show ${{ item: name }} as`} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 px-5 pt-2 pb-8"
      >
        <View accessibilityRole="radiogroup" className="flex-row gap-2.5">
          {forms.map((form) => (
            <PictureChoice
              key={form}
              label={formLabel(form)}
              picture={
                <View className="h-16 items-center justify-center overflow-hidden rounded-xl bg-screen px-3">
                  <View
                    className={cn(
                      "max-w-full flex-row items-center",
                      props.token.id === "title" && "w-full",
                    )}
                  >
                    {props.token.id === "title" ? (
                      <View className="flex-1">
                        {threadRowItemNode({ ...props.token, form }, props.content)}
                      </View>
                    ) : (
                      threadRowItemNode({ ...props.token, form }, props.content)
                    )}
                  </View>
                </View>
              }
              selected={props.form === form}
              disabled={props.disabled}
              onPress={() => props.onChoose(form)}
            />
          ))}
        </View>
        {props.onHide ? (
          <View className="rounded-full bg-grouped-card">
            <Button
              label={gt`Hide ${{ item: name }}`}
              tone="text"
              fullWidth
              disabled={props.disabled}
              onPress={props.onHide}
            />
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
