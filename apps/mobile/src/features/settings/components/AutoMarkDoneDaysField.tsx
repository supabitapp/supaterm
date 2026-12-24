import { useGT, plural, part } from "gt-react-native";
import {
  MAX_SIDEBAR_AUTO_MARK_DONE_AFTER_DAYS,
  MIN_SIDEBAR_AUTO_MARK_DONE_AFTER_DAYS,
} from "@supaterm/contracts/settings";
import type { ComponentProps } from "react";
import { NumberField } from "../../../components/ui/NumberField";

export type AutoMarkDoneDaysFieldProps = Pick<
  ComponentProps<typeof NumberField>,
  "value" | "onValueChange" | "disabled"
>;

export function AutoMarkDoneDaysField(props: AutoMarkDoneDaysFieldProps) {
  const gt = useGT();
  return (
    <NumberField
      {...props}
      min={MIN_SIDEBAR_AUTO_MARK_DONE_AFTER_DAYS}
      max={MAX_SIDEBAR_AUTO_MARK_DONE_AFTER_DAYS}
      label={gt`Days before automatically marking as Done`}
      formatValue={(value) =>
        gt`${plural({ count: value }, { one: part`${{ count: value }} day`, other: part`${{ count: value }} days` })}`
      }
    />
  );
}
