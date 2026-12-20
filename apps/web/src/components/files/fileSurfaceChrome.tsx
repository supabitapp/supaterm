import {
  useEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { EllipsisIcon, type IconComponent } from "@supaterm/icons";
import { readFilePreviewSize } from "@supaterm/client-runtime/file-preview";
import { formatAttachmentSize } from "@supaterm/client-runtime/state/attachments";
import { resolveEventKeys } from "@supaterm/shared/keybindingMatching";

import { T, useGT, useMessages } from "gt-react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { Spinner } from "~/components/ui/spinner";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { Toggle } from "~/components/ui/toggle";
import { DIFF_SURFACE_THEME_UNSAFE_CSS } from "~/lib/diffRendering";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { cn, isMacPlatform } from "~/lib/utils";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

export const FILE_SURFACE_SUBHEADER_CLASS =
  "flex h-10 min-h-10 shrink-0 items-center gap-2 border-b border-border/60 bg-background px-3 in-data-[preview-panel-mode=inline]:mb-3 in-data-[preview-panel-mode=inline]:h-7 in-data-[preview-panel-mode=inline]:min-h-7 in-data-[preview-panel-mode=inline]:border-b-transparent";

/** A header whose `FileSurfaceFoldingActions` fold when it is narrow. */
export const FILE_SURFACE_FOLDING_HEADER_CLASS = `${FILE_SURFACE_SUBHEADER_CLASS} @container/file-surface`;

export const FILE_LINK_REVEAL_ATTRIBUTE = "data-file-link-reveal";

export const FILE_LINK_REVEAL_UNSAFE_CSS = `
  ${DIFF_SURFACE_THEME_UNSAFE_CSS}

  diffs-container {
    --diffs-bg: var(--code-background, var(--background)) !important;
    --diffs-light-bg: var(--code-background, var(--background)) !important;
    --diffs-dark-bg: var(--code-background, var(--background)) !important;
    background-color: var(--code-background, var(--background)) !important;
    color: var(--code-foreground, var(--foreground)) !important;
  }

  /* Tint through --diffs-line-bg, not background-color. The editor paints row
     tints on a layer below its text selection; a background on the row itself
     covers the selection and makes selected text on this line invisible. */
  [${FILE_LINK_REVEAL_ATTRIBUTE}][data-line] {
    --diffs-line-bg: light-dark(
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 82%,
        var(--diffs-bg-selection-override, var(--diffs-selection-base))
      ),
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 75%,
        var(--diffs-bg-selection-override, var(--diffs-selection-base))
      )
    ) !important;
  }

  [${FILE_LINK_REVEAL_ATTRIBUTE}][data-column-number] {
    background-color: light-dark(
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 75%,
        var(--diffs-bg-selection-number-override, var(--diffs-selection-base))
      ),
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 60%,
        var(--diffs-bg-selection-number-override, var(--diffs-selection-base))
      )
    ) !important;
    color: var(--diffs-selection-number-fg) !important;
  }
`;

export function FileSurfaceAction(props: {
  readonly label: string;
  readonly icon: IconComponent;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  /** Keeps a disabled button focusable, so pressing it does not drop keyboard focus. */
  readonly focusableWhenDisabled?: boolean;
  readonly onPress: () => void;
}) {
  const pressed = props.pressed;
  const disabled = props.disabled ?? false;
  const focusable = disabled && props.focusableWhenDisabled === true;
  return (
    <SharedTooltipTrigger
      render={
        pressed === undefined ? (
          <Button
            type="button"
            className="shrink-0"
            disabled={disabled && !focusable}
            aria-disabled={focusable || undefined}
            onClick={focusable ? undefined : props.onPress}
            aria-label={props.label}
            variant="ghost"
            size="icon-sm"
          />
        ) : (
          <Toggle
            className="shrink-0"
            pressed={pressed}
            disabled={disabled}
            onPressedChange={props.onPress}
            aria-label={props.label}
            variant="ghost"
            size="sm"
          />
        )
      }
      label={props.label}
    >
      <props.icon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

export interface FileSurfaceFoldingAction {
  readonly id: string;
  readonly label: string;
  readonly icon: IconComponent;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}

/**
 * Header actions that sit inline while a `FILE_SURFACE_FOLDING_HEADER_CLASS` header has room and
 * fold into one menu below it. A lone action stays inline: a menu of one item saves no room.
 * Both forms mount at once, so an action's state belongs to the caller, not to a child here.
 */
export function FileSurfaceFoldingActions(props: {
  readonly actions: ReadonlyArray<FileSurfaceFoldingAction>;
  /** A control that draws itself for either place, shown before the actions. */
  readonly leading?: { readonly toolbar: ReactNode; readonly menu: ReactNode } | undefined;
}) {
  const gt = useGT();
  const label = gt`More file actions`;
  const folds = props.actions.length + (props.leading ? 1 : 0) > 1;
  // A side stays visible while one of its popups is open, so crossing the width never strands one.
  return (
    <>
      <div
        className={cn(
          "flex items-center gap-1",
          folds && "@max-lg/file-surface:not-has-[[data-popup-open]]:hidden",
        )}
      >
        {props.leading?.toolbar}
        {props.actions.map(({ id, ...action }) => (
          <FileSurfaceAction key={id} {...action} />
        ))}
      </div>
      {folds ? (
        <div className="flex @lg/file-surface:not-has-[[data-popup-open]]:hidden">
          <Menu>
            <SharedTooltipTrigger
              render={
                <MenuTrigger
                  render={
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={label} />
                  }
                />
              }
              label={label}
            >
              <EllipsisIcon className="size-3.5" />
            </SharedTooltipTrigger>
            <MenuPopup align="end">
              {props.leading?.menu}
              {props.actions.map((action) => (
                <MenuItem
                  key={action.id}
                  disabled={action.disabled ?? false}
                  onClick={action.onPress}
                >
                  <action.icon />
                  <MenuItemLabel>{action.label}</MenuItemLabel>
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        </div>
      ) : null}
    </>
  );
}

export function FileSurfaceNotice(props: { readonly children: ReactNode }) {
  return (
    <div
      role="status"
      className="shrink-0 border-b border-warning/20 bg-warning-surface px-3 py-1.5 text-2xs text-warning-foreground"
    >
      {props.children}
    </div>
  );
}

export function FileSurfaceLoading(props: { readonly className?: string }) {
  const gt = useGT();
  return (
    <div
      role="status"
      aria-label={gt`Loading file`}
      className={cn(
        "flex min-h-0 flex-1 items-center justify-center text-muted-foreground",
        props.className,
      )}
    >
      <Spinner size="lg" />
    </div>
  );
}

interface FileDownloadSize {
  readonly src?: string | undefined;
  readonly sizeBytes?: number | undefined;
}

function FilePreviewDownloadSize({ src, sizeBytes }: FileDownloadSize) {
  const messages = useMessages();
  const locale = useFormattingLocale();
  const [headerSize, setHeaderSize] = useState<number>();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Read missing file metadata without downloading the body.
  useEffect(() => {
    if ((sizeBytes ?? 0) > 0 || !src) return;
    const controller = new AbortController();
    void readFilePreviewSize(src, controller.signal).then((size) => {
      if (!controller.signal.aborted) setHeaderSize(size);
    });
    return () => controller.abort();
  }, [src, sizeBytes]);
  const size = (sizeBytes || headerSize) ?? 0;
  return size > 0 ? (
    <p className="text-muted-foreground tabular-nums">
      {formatAttachmentSize(size, messages, locale)}
    </p>
  ) : null;
}

export function FileSurfaceFailure(props: {
  readonly message: string;
  readonly onRetry?: (() => void) | undefined;
  readonly onLoadAnyway?: (() => void) | undefined;
  readonly downloadSize?: FileDownloadSize | undefined;
  readonly actions?: ReactNode;
}) {
  const action = props.onLoadAnyway ?? props.onRetry;
  return (
    <div
      role="alert"
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-xs leading-relaxed"
    >
      <div className="space-y-1">
        <p className="text-destructive">{props.message}</p>
        {props.onLoadAnyway && props.downloadSize ? (
          <FilePreviewDownloadSize key={props.downloadSize.src} {...props.downloadSize} />
        ) : null}
      </div>
      {action || props.actions ? (
        <div className="flex items-center gap-1">
          {action ? (
            <Button type="button" size="xs" variant="outline" onClick={action}>
              {props.onLoadAnyway ? <T>Load anyway</T> : <T>Try again</T>}
            </Button>
          ) : null}
          {props.actions}
        </div>
      ) : null}
    </div>
  );
}

export function isScopedSelectAllEvent(event: ReactKeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing) return false;
  const mac = isMacPlatform(navigator.platform);
  // React bubbles keys from portaled children (the image dialog) through this surface.
  return (
    (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
    !event.shiftKey &&
    !event.altKey &&
    resolveEventKeys(event).has("a") &&
    isElementOfAnyWindow(event.target) &&
    event.currentTarget.contains(event.target)
  );
}

/** Cmd/Ctrl+A inside a preview selects only that preview, not the whole app. */
export function selectRenderedContentOnSelectAll(event: ReactKeyboardEvent<HTMLElement>) {
  // composedPath()[0] sees inputs inside shadow roots, such as a code cell's Find bar.
  const origin = event.nativeEvent.composedPath()[0];
  if (
    !isScopedSelectAllEvent(event) ||
    (origin && isElementOfAnyWindow(origin) && origin.matches("input, textarea"))
  ) {
    return;
  }
  event.preventDefault();
  event.currentTarget.ownerDocument.getSelection()?.selectAllChildren(event.currentTarget);
}
