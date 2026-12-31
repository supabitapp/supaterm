import { resolveWeekStartsOn } from "@supaterm/client-runtime/locales";
import {
  FIRST_USAGE_DAY,
  USAGE_PRESETS,
  localUsageDay,
  selectedUsagePeriod,
  usageDateDraft,
  usageDateLabel,
  usagePeriodLabel,
  type UsagePeriod,
  type UsagePreset,
} from "@supaterm/client-runtime/state/usage-period";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import DateTimePicker, { useDefaultStyles } from "react-native-ui-datepicker";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useFormattingLocale } from "../../i18n/formattingLocale";

const navigationTarget = {
  minWidth: 48,
  minHeight: 48,
  alignItems: "center",
  justifyContent: "center",
} as const;

interface PickerProps {
  period: UsagePeriod;
  onApply: (period: UsagePeriod) => void;
}

export function UsageDatePicker(props: PickerProps) {
  const [open, setOpen] = useState(false);
  const label = usagePeriodLabel(props.period, useFormattingLocale(), useMessages());
  return (
    <View className="w-full">
      <Button fullWidth icon="calendar" label={label} onPress={() => setOpen(true)} />
      {open ? <DateRangeSheet {...props} onClose={() => setOpen(false)} /> : null}
    </View>
  );
}

function DateRangeSheet({ period, onApply, onClose }: PickerProps & { onClose: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { colorScheme, colors } = useControlTheme();
  const defaults = useDefaultStyles(colorScheme);
  const [today] = useState(() => new Date());
  const [draft, setDraft] = useState(() => usageDateDraft(period, today));
  const [closing, setClosing] = useState(false);
  const selected = selectedUsagePeriod(draft);
  const options = [
    ...USAGE_PRESETS.map((option) => ({
      value: option.days,
      label: m(option.short),
      accessibilityLabel: m(option.label),
    })),
    { value: "custom" as const, label: gt`Custom`, accessibilityLabel: gt`Custom range` },
  ];
  const foreground = { color: colors["--color-foreground"] };
  const selectedLabel = { color: colors["--color-primary-foreground"] };
  return (
    <Sheet
      title={gt`Date range`}
      initialDetent={0.75}
      open={!closing}
      onClose={onClose}
      confirm={{
        label: gt`Apply`,
        disabled: selected === null,
        onPress: () => {
          if (!selected) return;
          setClosing(true);
          onApply(selected);
        },
      }}
    >
      <SheetScrollView contentContainerClassName="px-4 pt-4">
        <View className="w-full max-w-[480px] self-center gap-4">
          <SegmentedControl<UsagePreset | "custom">
            options={options}
            selected={draft.preset ?? "custom"}
            size="comfortable"
            onSelect={(value) =>
              setDraft(
                value === "custom"
                  ? { from: undefined, to: undefined }
                  : usageDateDraft(value, today),
              )
            }
          />
          <AppText
            accessibilityLiveRegion="polite"
            className="text-center text-base font-supaterm-medium tabular-nums text-foreground"
          >
            {usageDateLabel(draft, locale, m)}
          </AppText>
          <DateTimePicker
            key={draft.preset ?? "custom"}
            mode="range"
            allowRangeReset
            locale={locale.toLowerCase()}
            showOutsideDays={false}
            firstDayOfWeek={resolveWeekStartsOn(locale) ?? 0}
            minDate={FIRST_USAGE_DAY}
            maxDate={today}
            startDate={draft.from && localUsageDay(draft.from)}
            endDate={draft.to && localUsageDay(draft.to)}
            containerHeight={337}
            onChange={({ startDate, endDate }) => {
              if (startDate instanceof Date) {
                setDraft({ from: startDate, to: endDate instanceof Date ? endDate : undefined });
              } else if (draft.from && !draft.to) {
                setDraft({ from: draft.from, to: draft.from });
              }
            }}
            styles={{
              ...defaults,
              button_prev: navigationTarget,
              button_next: navigationTarget,
              month_selector: navigationTarget,
              year_selector: navigationTarget,
              day_label: { ...foreground, fontSize: 16, fontVariant: ["tabular-nums"] },
              weekday_label: {
                ...defaults.weekday_label,
                color: colors["--color-foreground-muted"],
              },
              month_selector_label: { ...defaults.month_selector_label, ...foreground },
              year_selector_label: { ...defaults.year_selector_label, ...foreground },
              range_fill: { backgroundColor: colors["--color-secondary"] },
              range_middle_label: foreground,
              selected: { backgroundColor: colors["--color-primary"] },
              selected_label: selectedLabel,
              range_start_label: selectedLabel,
              range_end_label: selectedLabel,
              day: { borderRadius: 10 },
            }}
          />
        </View>
      </SheetScrollView>
    </Sheet>
  );
}
