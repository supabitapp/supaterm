import { resolveWeekStartsOn } from "@supaterm/client-runtime/locales";
import {
  FIRST_USAGE_DAY,
  USAGE_PRESETS,
  selectedUsagePeriod,
  usageDateDraft,
  usageDateLabel,
  usagePeriodLabel,
  type UsagePeriod,
} from "@supaterm/client-runtime/state/usage-period";
import { CalendarIcon, ChevronDownIcon } from "@supaterm/icons";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Calendar } from "../ui/calendar";
import { Kbd } from "../ui/kbd";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

interface PickerProps {
  period: UsagePeriod;
  onApply: (period: UsagePeriod) => void;
  shortcutFor: (preset: (typeof USAGE_PRESETS)[number]) => string | null;
}

export function UsageDatePicker(props: PickerProps) {
  const gt = useGT();
  const label = usagePeriodLabel(props.period, useFormattingLocale(), useMessages());
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={gt`Usage period`}
        aria-description={label}
        render={<Button variant="ghost" size="comfortable" className="min-w-0 shrink" />}
      >
        <CalendarIcon className="hidden @sm/usage-header:block" aria-hidden />
        <span className="line-clamp-2 max-w-56 whitespace-normal text-balance text-sm leading-tight tabular-nums">
          {label}
        </span>
        <ChevronDownIcon aria-hidden />
      </PopoverTrigger>
      <PopoverPopup autoSize align="end" aria-label={gt`Date range`} padding="none">
        <DateRangeForm {...props} close={() => setOpen(false)} />
      </PopoverPopup>
    </Popover>
  );
}

function DateRangeForm({
  period,
  onApply,
  shortcutFor,
  close,
}: PickerProps & { close: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const wide = useMediaQuery("(min-width: 54rem)");
  const [today] = useState(() => new Date());
  const [draft, setDraft] = useState(() => usageDateDraft(period, today));
  const [month, setMonth] = useState(draft.preset ? today : (draft.from ?? today));
  const selected = selectedUsagePeriod(draft);
  return (
    <div className="flex max-h-[calc(var(--available-height)-1.25rem)] max-w-[calc(var(--available-width)-1.25rem)] flex-col gap-2">
      <div className={cn("flex min-h-0 gap-2 overflow-auto", !wide && "flex-col")}>
        <div
          className={cn(
            "flex shrink-0 gap-0.5",
            wide ? "flex-col border-e pe-2" : "flex-wrap justify-center",
          )}
        >
          {USAGE_PRESETS.map((preset) => (
            <Button
              key={preset.days}
              variant={draft.preset === preset.days ? "secondary" : "ghost"}
              aria-pressed={draft.preset === preset.days}
              aria-label={m(preset.label)}
              size={wide ? "comfortable" : "comfortable-sm"}
              onClick={() => {
                setDraft(usageDateDraft(preset.days, today));
                setMonth(today);
              }}
            >
              {wide ? (
                <span className="flex-1 text-start">{m(preset.label)}</span>
              ) : (
                m(preset.short)
              )}
              {wide && (
                <Kbd variant="plain" aria-hidden>
                  {shortcutFor(preset)}
                </Kbd>
              )}
            </Button>
          ))}
          <Button
            size={wide ? "comfortable" : "comfortable-sm"}
            variant={draft.preset === undefined ? "secondary" : "ghost"}
            aria-pressed={draft.preset === undefined}
            onClick={() => setDraft({ from: undefined, to: undefined })}
          >
            <span className="flex-1 text-start">{wide ? gt`Custom range` : gt`Custom`}</span>
          </Button>
        </div>
        <div className="flex shrink-0 justify-center">
          <Calendar
            mode="range"
            required
            resetOnSelect
            selected={draft}
            onSelect={({ from, to }) => setDraft({ from, to })}
            numberOfMonths={wide ? 2 : 1}
            weekStartsOn={resolveWeekStartsOn(locale) ?? 0}
            startMonth={new Date(FIRST_USAGE_DAY + "T00:00:00")}
            month={month}
            onMonthChange={setMonth}
            endMonth={today}
            disabled={{ after: today }}
            showOutsideDays={false}
            fixedWeeks
          />
        </div>
      </div>
      <div
        className={cn(
          "shrink-0 items-center gap-2 border-t pt-2",
          wide ? "flex" : "grid grid-cols-2",
        )}
      >
        <span
          className={cn(
            "min-w-0 text-sm tabular-nums",
            wide ? "flex-1 ps-2" : "col-span-2 text-center",
          )}
          aria-live="polite"
        >
          {usageDateLabel(draft, locale, m)}
        </span>
        <Button size="comfortable" variant="ghost" onClick={close}>{gt`Cancel`}</Button>
        <Button
          size="comfortable"
          disabled={!selected}
          onClick={() => {
            if (selected) onApply(selected);
            close();
          }}
        >{gt`Apply`}</Button>
      </div>
    </div>
  );
}
