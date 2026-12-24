import { useState } from "react";
import {
  DEFAULT_SNOOZE_PRESETS,
  MAX_SNOOZE_PRESET_MINUTES,
  MAX_SNOOZE_PRESETS,
  SnoozePresetDay,
  type SnoozePresetSetting,
} from "@supaterm/contracts/settings";
import {
  resolveSnoozePreset,
  resolveSnoozePresets,
  snoozePresetId,
} from "@supaterm/client-runtime/state/thread-snooze";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { PlusIcon, XIcon } from "@supaterm/icons";

import { useNowMinute } from "../../hooks/useNowMinute";
import {
  carrySnoozeRowKeys,
  reconcileSnoozeDraft,
  sortSnoozeRows,
} from "./SnoozePresetsSettings.logic";
import { formatShortTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { commitNumberFieldOnEnter } from "./commitNumberFieldOnEnter";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";
import { T, useGT, Var, useMessages, msg, plural, type Msg } from "gt-react";

const UNIT_MINUTES = { minutes: 1, hours: 60, days: 24 * 60 } as const;
type DurationUnit = keyof typeof UNIT_MINUTES;
const UNIT_LABELS: Record<DurationUnit, (values: { count: number }) => string | Msg> = {
  minutes: ({ count }: { count: number }) =>
    msg`${plural({ count }, { one: "minute", other: "minutes" })}`,
  hours: ({ count }: { count: number }) =>
    msg`${plural({ count }, { one: "hour", other: "hours" })}`,
  days: ({ count }: { count: number }) =>
    msg({
      context: "after In, as in: In 2 days",
    })`${plural({ count }, { one: "day", other: "days" })}`,
};

const WHEN_LABELS: Record<"after" | SnoozePresetDay, string | Msg> = {
  after: msg({ context: "snooze for a duration, as in: In 2 hours" })`In`,
  today: msg("Today"),
  tomorrow: msg("Tomorrow"),
  monday: msg("Monday"),
  tuesday: msg("Tuesday"),
  wednesday: msg("Wednesday"),
  thursday: msg("Thursday"),
  friday: msg("Friday"),
  saturday: msg("Saturday"),
  sunday: msg("Sunday"),
};
const WHEN_VALUES = ["after", ...SnoozePresetDay.literals] as const;

// Offered in order when adding, skipping any already in the list.
const ADD_CANDIDATES: ReadonlyArray<SnoozePresetSetting> = [
  ...DEFAULT_SNOOZE_PRESETS,
  { kind: "after", minutes: 30 },
  { kind: "at", day: "saturday", time: "09:00" },
  { kind: "after", minutes: 24 * 60 },
];

function splitMinutes(minutes: number): { amount: number; unit: DurationUnit } {
  if (minutes % UNIT_MINUTES.days === 0)
    return { amount: minutes / UNIT_MINUTES.days, unit: "days" };
  if (minutes % UNIT_MINUTES.hours === 0) {
    return { amount: minutes / UNIT_MINUTES.hours, unit: "hours" };
  }
  return { amount: minutes, unit: "minutes" };
}

function nextCandidate(presets: ReadonlyArray<SnoozePresetSetting>): SnoozePresetSetting {
  const used = new Set(presets.map(snoozePresetId));
  return (
    ADD_CANDIDATES.find((candidate) => !used.has(snoozePresetId(candidate))) ?? {
      kind: "after",
      minutes: 60,
    }
  );
}

// Row order is only display order, so it does not make a list differ from the defaults.
export function sameSnoozePresets(
  left: ReadonlyArray<SnoozePresetSetting>,
  right: ReadonlyArray<SnoozePresetSetting>,
) {
  const ids = (presets: ReadonlyArray<SnoozePresetSetting>) =>
    presets.map(snoozePresetId).toSorted();
  return Equal.equals(ids(left), ids(right));
}

const isSnoozePresetDay = Schema.is(SnoozePresetDay);

interface KindMemory {
  readonly minutes: number;
  readonly time: string;
}

function withWhen(
  preset: SnoozePresetSetting,
  when: string,
  memory: KindMemory,
): SnoozePresetSetting | null {
  if (when === "after") {
    return preset.kind === "after" ? preset : { kind: "after", minutes: memory.minutes };
  }
  if (!isSnoozePresetDay(when)) return null;
  return { kind: "at", day: when, time: preset.kind === "at" ? preset.time : memory.time };
}

/**
 * Edits the snooze menu's options. Rows sort by wake time like the menu, but only when focus
 * leaves the list, so a row never moves under the pointer mid-edit.
 */
export function SnoozePresetsRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const saved = settings.snoozePresets;
  const nowMinute = useNowMinute();
  const now = new Date(`${nowMinute}Z`);
  // Edits build on a local draft, so a second edit before the first save echoes back
  // does not restore what the first one changed. Echoes of our own writes keep the draft.
  // Row keys survive removals and sorts, so a row's in-progress field state stays with it.
  // One state, so a sort queued in the same event as an edit applies on top of it.
  const [rows, setRows] = useState(() =>
    sortSnoozeRows(
      saved,
      saved.map((_, index) => index),
      now,
    ),
  );
  const { presets, keys } = rows;
  const [nextKey, setNextKey] = useState(saved.length);
  // Null forces the next render to adopt the saved value, as after a failed write.
  const [savedSource, setSavedSource] = useState<ReadonlyArray<SnoozePresetSetting> | null>(saved);
  // Environments disagree, so equal-looking edits and Reset must still write to all of them.
  const mixed = useScopedSettingsMixed(["snoozePresets"]);
  const [written, setWritten] = useState<ReadonlyArray<ReadonlyArray<SnoozePresetSetting>>>([]);
  const freshKeys = (count: number) => {
    setNextKey(nextKey + count);
    return Array.from({ length: count }, (_, index) => nextKey + index);
  };
  if (!Equal.equals(savedSource, saved)) {
    setSavedSource(saved);
    const reconciled = reconcileSnoozeDraft(written, saved);
    if (reconciled.adopt) {
      setWritten([]);
      setRows(sortSnoozeRows(saved, carrySnoozeRowKeys(rows, saved, freshKeys), now));
    } else {
      setWritten(reconciled.pending);
    }
  }
  const save = (
    snoozePresets: ReadonlyArray<SnoozePresetSetting>,
    nextKeys: ReadonlyArray<number> = keys,
  ) => {
    if (!mixed && Equal.equals(snoozePresets, presets)) return;
    setRows({ presets: snoozePresets, keys: nextKeys });
    setWritten((previous) => [...previous, snoozePresets]);
    updateSettings(
      { snoozePresets },
      {
        onFailed: () => {
          setWritten([]);
          setSavedSource(null);
        },
      },
    );
  };
  const replaceAt = (index: number, next: SnoozePresetSetting) =>
    save(presets.map((preset, candidate) => (candidate === index ? next : preset)));

  return (
    <SettingsRow
      serverScoped
      settingKeys={["snoozePresets"]}
      {...searchableSetting("snooze-options")}
      description={gt`Choices in every snooze menu, listed soonest first. Weekdays mean the next one after today.`}
      resetAction={
        !mixed && sameSnoozePresets(presets, DEFAULT_SNOOZE_PRESETS) ? null : (
          <SettingResetButton
            label={gt({ context: "setting name in a reset button label" })`snooze options`}
            onClick={() => {
              const sorted = sortSnoozeRows(
                DEFAULT_SNOOZE_PRESETS,
                freshKeys(DEFAULT_SNOOZE_PRESETS.length),
                now,
              );
              save(sorted.presets, sorted.keys);
            }}
          />
        )
      }
    >
      <SnoozePresetList
        presets={presets}
        keys={keys}
        timestampFormat={settings.timestampFormat}
        onChange={replaceAt}
        onRemove={(index) =>
          save(
            presets.filter((_, candidate) => candidate !== index),
            keys.filter((_, candidate) => candidate !== index),
          )
        }
        onAdd={() => save([...presets, nextCandidate(presets)], [...keys, ...freshKeys(1)])}
        onMarkDone={() => setRows((current) => sortSnoozeRows(current.presets, current.keys, now))}
      />
    </SettingsRow>
  );
}

function SnoozePresetList(props: {
  presets: ReadonlyArray<SnoozePresetSetting>;
  keys: ReadonlyArray<number>;
  timestampFormat: Parameters<typeof formatShortTimestamp>[1];
  onChange: (index: number, preset: SnoozePresetSetting) => void;
  onRemove: (index: number) => void;
  onAdd: () => void;
  onMarkDone: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const nowMinute = useNowMinute();
  const now = new Date(`${nowMinute}Z`);
  const formatTime = (date: Date) =>
    formatShortTimestamp(date.toISOString(), props.timestampFormat);
  const seenIds = new Set<string>();
  const seenWakes = new Set<string>();
  const previews = props.presets.map((preset) => {
    const resolved = resolveSnoozePreset(preset, now, formatTime, messages);
    if (resolved === null) return { tone: "muted", text: gt`Passed for today` } as const;
    if (seenIds.has(resolved.id)) {
      return { tone: "muted", text: gt`Duplicate of an option above` } as const;
    }
    if (seenWakes.has(resolved.snoozedUntil)) {
      return { tone: "muted", text: gt`Same time as an option above` } as const;
    }
    seenIds.add(resolved.id);
    seenWakes.add(resolved.snoozedUntil);
    return { tone: "menu", label: resolved.label, when: resolved.whenLabel } as const;
  });

  const menuPresets = resolveSnoozePresets(now, {
    presets: props.presets,
    formatTime,
    resolve: messages,
  });
  const showMenuOrder =
    props.presets.length === 0 ||
    props.presets.some((preset, index) => snoozePresetId(preset) !== menuPresets[index]?.id);
  const repeatedLabels = new Set(
    menuPresets
      .map((preset) => preset.label)
      .filter((label, index, labels) => labels.indexOf(label) !== index),
  );
  const menuOrder = menuPresets.map((preset) =>
    repeatedLabels.has(preset.label) ? `${preset.label} ${preset.whenLabel}` : preset.label,
  );

  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 gap-y-3 pt-3 pb-2 @min-[40rem]/settings-row:grid-cols-[auto_minmax(0,1fr)_auto_auto] @min-[40rem]/settings-row:gap-y-2"
      onBlur={(event) => {
        const list = event.currentTarget;
        const next = event.relatedTarget;
        if (list.contains(next)) return;
        // Select popups portal out of the list, so focus moving into one is not leaving it.
        if (next instanceof Element && next.closest('[data-slot="select-popup"]')) return;
        // Waits for the amount field's blur commit, and skips its Enter blur-and-refocus.
        queueMicrotask(() => {
          if (!list.contains(document.activeElement)) props.onMarkDone();
        });
      }}
    >
      {props.presets.map((preset, index) => {
        const preview = previews[index]!;
        return (
          <div
            key={props.keys[index]}
            role="group"
            aria-label={gt`Snooze option ${{ number: index + 1 }}`}
            className="col-span-full grid grid-cols-subgrid items-center gap-y-1 text-xs text-muted-foreground @max-[40rem]/settings-row:not-first:border-t @max-[40rem]/settings-row:not-first:border-border/50 @max-[40rem]/settings-row:not-first:pt-3"
          >
            <SnoozePresetFields preset={preset} onChange={(next) => props.onChange(index, next)} />
            {preview.tone === "menu" ? (
              <>
                <span
                  dir="auto"
                  className="truncate text-foreground @min-[40rem]/settings-row:text-end"
                >
                  {preview.label}
                </span>
                <span className="text-end tabular-nums">{preview.when}</span>
              </>
            ) : (
              <span className="col-span-2 @min-[40rem]/settings-row:text-end">{preview.text}</span>
            )}
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label={gt`Remove snooze option ${{ number: index + 1 }}`}
              onClick={() => props.onRemove(index)}
            >
              <XIcon />
            </Button>
          </div>
        );
      })}
      {showMenuOrder ? (
        <p className="col-span-full text-xs text-muted-foreground">
          {menuOrder.length === 0
            ? gt`Menus offer only Custom…`
            : gt`Menu now: ${{ options: menuOrder.join(" · ") }}`}
        </p>
      ) : null}
      <div className="col-span-full -ms-2 flex flex-wrap items-center">
        <Button
          variant="ghost-muted"
          size="sm-touch"
          // Not `disabled`: that drops focus, which the list would read as leaving it and sort.
          aria-disabled={props.presets.length >= MAX_SNOOZE_PRESETS || undefined}
          onClick={props.presets.length >= MAX_SNOOZE_PRESETS ? undefined : props.onAdd}
        >
          <PlusIcon />
          <T>Add option</T>
        </Button>
        {props.presets.length >= MAX_SNOOZE_PRESETS ? (
          <span className="ps-2 text-xs text-muted-foreground">
            <T>
              Up to <Var>{MAX_SNOOZE_PRESETS}</Var> options
            </T>
          </span>
        ) : null}
      </div>
    </div>
  );
}

function SnoozePresetFields(props: {
  preset: SnoozePresetSetting;
  onChange: (preset: SnoozePresetSetting) => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const { preset, onChange } = props;
  const when = preset.kind === "after" ? "after" : preset.day;
  // Switching between a duration and a set time keeps the other kind's last value, so a
  // misclick on "When" can be undone without retyping it.
  const [memory, setMemory] = useState<KindMemory>({ minutes: 60, time: "09:00" });
  return (
    <div className="col-span-full grid min-w-0 items-center gap-2 @min-[26rem]/settings-row:grid-cols-[9rem_16rem] @min-[40rem]/settings-row:col-span-1">
      <Select
        value={when}
        items={Object.fromEntries(WHEN_VALUES.map((value) => [value, m(WHEN_LABELS[value])]))}
        onValueChange={(value) => {
          const next = value === null ? null : withWhen(preset, value, memory);
          if (!next) return;
          if (next.kind !== preset.kind) {
            setMemory(
              preset.kind === "after"
                ? { ...memory, minutes: preset.minutes }
                : { ...memory, time: preset.time },
            );
          }
          onChange(next);
        }}
      >
        <SelectTrigger size="sm" className="min-w-0" aria-label={gt`When`}>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {WHEN_VALUES.map((value) => (
            <SelectItem hideIndicator key={value} value={value}>
              {m(WHEN_LABELS[value])}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      {preset.kind === "after" ? (
        <DurationFields
          minutes={preset.minutes}
          onChange={(minutes) => onChange({ ...preset, minutes })}
        />
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-xs text-muted-foreground">
            {gt({ context: "before a time of day, as in: Monday at 09:00" })`at`}
          </span>
          <Input
            nativeInput
            size="sm"
            type="time"
            className="min-w-0 flex-1"
            aria-label={gt({ context: "time of day" })`Time`}
            value={preset.time}
            onChange={(event) => {
              if (/^\d{2}:\d{2}$/.test(event.target.value)) {
                onChange({ ...preset, time: event.target.value });
              }
            }}
          />
        </div>
      )}
    </div>
  );
}

function DurationFields(props: { minutes: number; onChange: (minutes: number) => void }) {
  const gt = useGT();
  const m = useMessages();
  // The chosen unit stays put while stepping, so 59 → 60 minutes does not jump to hours.
  const [chosenUnit, setChosenUnit] = useState(() => splitMinutes(props.minutes).unit);
  const unit =
    props.minutes % UNIT_MINUTES[chosenUnit] === 0 ? chosenUnit : splitMinutes(props.minutes).unit;
  const amount = props.minutes / UNIT_MINUTES[unit];
  const maxAmount = Math.floor(MAX_SNOOZE_PRESET_MINUTES / UNIT_MINUTES[unit]);
  // Typing stays local until the field commits (blur, Enter, or a step), so half-typed
  // values never reach the server.
  const [draft, setDraft] = useState<number | null>(amount);
  const [draftSource, setDraftSource] = useState(`${props.minutes}:${unit}`);
  if (draftSource !== `${props.minutes}:${unit}`) {
    setDraftSource(`${props.minutes}:${unit}`);
    setDraft(amount);
  }
  return (
    <div className="flex min-w-0 items-center gap-2">
      <NumberField
        size="sm"
        className="min-w-0 flex-1"
        min={1}
        max={maxAmount}
        step={1}
        value={draft}
        onValueChange={setDraft}
        onValueCommitted={(value) => {
          if (value === null) {
            setDraft(amount);
            return;
          }
          const next = Math.min(maxAmount, Math.max(1, Math.round(value)));
          setDraft(next);
          if (next !== amount) props.onChange(next * UNIT_MINUTES[unit]);
        }}
      >
        <NumberFieldGroup>
          <NumberFieldDecrement aria-label={gt`Decrease`} />
          <NumberFieldInput aria-label={gt`Amount`} onKeyDown={commitNumberFieldOnEnter} />
          <NumberFieldIncrement aria-label={gt`Increase`} />
        </NumberFieldGroup>
      </NumberField>
      <Select
        value={unit}
        items={Object.fromEntries(
          (Object.keys(UNIT_LABELS) as DurationUnit[]).map((value) => [
            value,
            m(UNIT_LABELS[value]({ count: amount })),
          ]),
        )}
        onValueChange={(value) => {
          if (value === "minutes" || value === "hours" || value === "days") {
            setChosenUnit(value);
            props.onChange(Math.min(amount * UNIT_MINUTES[value], MAX_SNOOZE_PRESET_MINUTES));
          }
        }}
      >
        <SelectTrigger
          size="sm"
          className="w-28 min-w-0 shrink-0"
          aria-label={gt({ context: "unit of time" })`Unit`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {(Object.keys(UNIT_LABELS) as DurationUnit[]).map((value) => (
            <SelectItem hideIndicator key={value} value={value}>
              {m(UNIT_LABELS[value]({ count: amount }))}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}
