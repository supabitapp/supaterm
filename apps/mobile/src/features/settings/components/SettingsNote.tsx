import type { ReactNode } from "react";

import { AppText } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";

export function SettingsNote(props: {
  readonly children: ReactNode;
  readonly tone?: "muted" | "danger";
  readonly live?: boolean;
  readonly selectable?: boolean;
  readonly accessibilityLabel?: string;
}) {
  const danger = props.tone === "danger";
  return (
    <AppText
      textRole="footnote"
      selectable={props.selectable}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole={danger ? "alert" : undefined}
      accessibilityLiveRegion={danger || props.live ? "polite" : undefined}
      lineBreakStrategyIOS="push-out"
      className={cn("px-4", danger ? "text-danger-foreground" : "text-foreground-muted")}
    >
      {props.children}
    </AppText>
  );
}
