import { T, Var } from "gt-react";
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import type { ComponentProps } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { ComboboxTrigger } from "../ui/combobox";
import { ComposerControl } from "./ComposerControl";
import {
  THREAD_DETAILS_PANEL_ROW_CLASS,
  THREAD_DETAILS_PANEL_SELECT_ROW_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_PRIMARY_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_SECONDARY_CLASS,
  THREAD_DETAILS_PANEL_LINK_SPLIT_PRIMARY_CLASS,
  THREAD_DETAILS_PANEL_CHECKS_CLASS,
  THREAD_DETAILS_PANEL_ICON_ACTION_CLASS,
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_SELECT_LABEL_CLASS,
  THREAD_DETAILS_PANEL_SELECT_ICON_CLASS,
} from "./threadDetailsPanelStyles";
import { ChevronDownIcon, MinusIcon, PlusIcon } from "@supaterm/icons";

const parts = {
  "group-row": `${THREAD_DETAILS_PANEL_ROW_CLASS} hover:!bg-transparent dark:hover:!bg-transparent`,
  row: THREAD_DETAILS_PANEL_ROW_CLASS,
  backgroundAgent: cn(
    THREAD_DETAILS_PANEL_ROW_CLASS,
    "group/subagent px-2 data-popup-open:bg-black/[0.035] dark:data-popup-open:bg-white/[0.08]",
  ),
  title: cn(
    THREAD_DETAILS_PANEL_ROW_CLASS,
    "h-auto items-start pt-1.5 pb-0 disabled:opacity-100 sm:h-auto [&>svg]:mt-px",
  ),
  select: THREAD_DETAILS_PANEL_SELECT_ROW_CLASS,
  primary: THREAD_DETAILS_PANEL_SPLIT_PRIMARY_CLASS,
  secondary: THREAD_DETAILS_PANEL_SPLIT_SECONDARY_CLASS,
  "link-primary": THREAD_DETAILS_PANEL_LINK_SPLIT_PRIMARY_CLASS,
  checks: THREAD_DETAILS_PANEL_CHECKS_CLASS,
  icon: THREAD_DETAILS_PANEL_ICON_ACTION_CLASS,
};

export function ThreadDetailsControl({
  panel = true,
  part = "row",
  multiline = false,
  tone = "default",
  className,
  size = "default",
  variant = "default",
  render,
  children,
  ...props
}: ComponentProps<typeof Button> & {
  panel?: boolean;
  part?: keyof typeof parts;
  multiline?: boolean;
  tone?: "default" | "muted" | "destructive";
}) {
  const control = useRender({
    defaultTagName: "button",
    render,
    props: mergeProps<"button">(
      {
        type: render ? undefined : "button",
        className: cn(
          "relative inline-flex shrink-0 cursor-pointer items-center whitespace-nowrap border outline-none transition-[box-shadow,scale] [&:is(:hover,:active):not([aria-haspopup]):not(:disabled):not([aria-disabled=true])]:will-change-[scale] [&:active:not([aria-haspopup])]:scale-[0.97] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-8 pointer-coarse:after:min-w-8 pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 disabled:pointer-events-none disabled:opacity-64 aria-disabled:cursor-not-allowed aria-disabled:opacity-64 [&_svg]:shrink-0",
          parts[part],
          multiline &&
            "h-auto min-h-6 py-0.75 disabled:opacity-100 pointer-coarse:h-auto pointer-coarse:min-h-11",
          tone === "muted" && "text-muted-foreground hover:text-foreground/80",
          tone === "destructive" &&
            "text-destructive hover:text-destructive data-pressed:text-destructive",
          className,
        ),
      },
      props,
      {
        children:
          part === "select" ? (
            <>
              <span data-slot="select-label" className={THREAD_DETAILS_PANEL_SELECT_LABEL_CLASS}>
                {children}
              </span>
              <span data-slot="select-icon" className={THREAD_DETAILS_PANEL_SELECT_ICON_CLASS}>
                <ChevronDownIcon className={THREAD_DETAILS_PANEL_CHEVRON_CLASS} />
              </span>
            </>
          ) : (
            children
          ),
      },
    ),
  });
  if (!panel) {
    return (
      <Button
        {...props}
        render={render}
        size={multiline ? "sm-multiline" : size}
        variant={variant}
        className={className}
      >
        {children}
      </Button>
    );
  }
  return control;
}

/** Searchable context pickers share the same toolbar and panel density as selects. */
export function ThreadDetailsComboboxControl({
  panel,
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof ComboboxTrigger>, "className"> & {
  panel: boolean;
  className?: string;
}) {
  return (
    <ComboboxTrigger
      {...props}
      render={
        panel ? (
          <ThreadDetailsControl part="select" className={className} />
        ) : (
          <ComposerControl size="xs" className={className} />
        )
      }
    >
      {children}
      {panel ? null : <ChevronDownIcon className="size-3 shrink-0 opacity-50" />}
    </ComboboxTrigger>
  );
}

export function ThreadDetailsMoreButton({
  expanded,
  remaining,
  onToggle,
}: {
  expanded: boolean;
  remaining: number;
  onToggle: () => void;
}) {
  const Icon = expanded ? MinusIcon : PlusIcon;
  return (
    <ThreadDetailsControl
      variant="ghost"
      size="sm"
      aria-expanded={expanded}
      onClick={onToggle}
      part="row"
      tone="muted"
      className="w-full active:scale-100"
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {expanded ? (
        <T>Show less</T>
      ) : (
        <T>
          Show <Var>{remaining}</Var> more
        </T>
      )}
    </ThreadDetailsControl>
  );
}
