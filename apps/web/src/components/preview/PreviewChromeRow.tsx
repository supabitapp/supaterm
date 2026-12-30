import {
  previewStreamControlLabel,
  type PreviewStreamControl,
} from "@supaterm/client-runtime/preview/server-browser-stream";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import {
  BotIcon,
  EyeIcon,
  MousePointerFilledIcon,
  UserIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CameraIcon,
  ExternalLinkIcon,
  MousePointerClickIcon,
  PictureInPictureIcon,
} from "@supaterm/icons";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useState,
} from "react";

import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useShortcutLabel } from "~/hooks/useShortcutLabel";
import { PREVIEW_FOCUS_SHORTCUT_OPTIONS } from "~/lib/previewFocus";
import { cn } from "~/lib/utils";
import { T, useGT, useMessages } from "gt-react";
import { preloadThreadPreviewMiniPlayer } from "./ThreadPreviewMiniPlayerHost";

interface Props {
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  refreshDisabled: boolean;
  inputDisabled?: boolean | undefined;
  /** Owned by the caller so its shortcut handler can focus the address bar directly. */
  urlInputRef: RefObject<HTMLInputElement | null>;
  onBack: () => void;
  onForward: () => void;
  onRefresh: () => void;
  onStopLoading: () => void;
  onSubmit: (url: string) => void;
  onOpenInBrowser?: (() => void) | undefined;
  onCapture?: ((record: boolean) => void) | undefined;
  captureDisabled?: boolean | undefined;
  recording?: boolean | undefined;
  onToggleFloating?: (() => void) | undefined;
  floatingDisabled?: boolean | undefined;
  onPickElement?: (() => void) | undefined;
  pickActive?: boolean | undefined;
  pickDisabled?: boolean | undefined;
  pickDisabledReason?: string | undefined;
  streamControl?: ReactNode;
  trailingActions?: ReactNode;
  leadingActions?: ReactNode;
}

const controllerIcons = {
  you: MousePointerFilledIcon,
  agent: BotIcon,
  "another-viewer": UserIcon,
  unclaimed: EyeIcon,
};

export function PreviewStreamControlButton({
  control,
  onChange,
}: {
  control: PreviewStreamControl | null;
  onChange: (action: "takeControl" | "releaseControl") => void;
}) {
  const messages = useMessages();
  const status = previewStreamControlLabel(control, messages);
  const ownsPage = control?.controller === "you";
  const action = ownsPage ? <T>Release control</T> : <T>Take control</T>;
  const available = control?.canOperate && control.controller !== "another-viewer";
  const Icon = control?.canOperate ? controllerIcons[control.controller] : EyeIcon;
  return (
    <>
      <span role="status" className="sr-only">
        {status}
      </span>
      <SharedTooltipTrigger
        render={
          <Button
            type="button"
            variant={available && !ownsPage ? "secondary" : "ghost-muted"}
            size="xs"
            aria-disabled={!available || undefined}
            aria-description={available ? status : undefined}
            onClick={
              available ? () => onChange(ownsPage ? "releaseControl" : "takeControl") : undefined
            }
          />
        }
        label={
          available ? (
            <>
              {status} · {action}
            </>
          ) : (
            status
          )
        }
      >
        <Icon aria-hidden />
        <span className="w-26 truncate sm:w-23 @max-[20rem]/chrome:sr-only @min-[25rem]/chrome:@max-[30rem]/chrome:sr-only">
          {available ? action : status}
        </span>
      </SharedTooltipTrigger>
    </>
  );
}

const NOOP = () => {};

export function PreviewChromeRow({
  url,
  loading,
  canGoBack,
  canGoForward,
  refreshDisabled,
  inputDisabled,
  urlInputRef: inputRef,
  onBack,
  onForward,
  onRefresh,
  onStopLoading,
  onSubmit,
  onOpenInBrowser,
  onCapture,
  captureDisabled,
  recording,
  onToggleFloating,
  floatingDisabled,
  onPickElement,
  pickActive,
  pickDisabled,
  pickDisabledReason,
  streamControl,
  trailingActions,
  leadingActions,
}: Props) {
  const gt = useGT();
  const refreshShortcut = useShortcutLabel("preview.refresh", PREVIEW_FOCUS_SHORTCUT_OPTIONS);
  const [draft, setDraft] = useState(url);
  const [inputFocused, setInputFocused] = useState(false);

  const submit = (event?: FormEvent | KeyboardEvent) => {
    event?.preventDefault();
    const next = draft.trim();
    if (next.length === 0) return;
    onSubmit(next);
    inputRef.current?.blur();
  };

  return (
    <div className="@container/chrome relative shrink-0">
      <form
        onSubmit={submit}
        className="flex items-center gap-1 border-b border-border/60 bg-background px-2 py-1.5 in-data-[preview-panel-mode=inline]:pt-0 @max-[25rem]/chrome:flex-wrap"
      >
        <div
          className="flex items-center gap-0.5 @max-[25rem]/chrome:me-auto"
          role="group"
          aria-label={gt`Navigation`}
        >
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={canGoBack ? onBack : NOOP}
                disabled={!canGoBack}
                aria-label={gt({ context: "browser navigation" })`Back`}
                type="button"
              />
            }
            label={
              <>
                <T context="browser navigation">Back</T>
              </>
            }
          >
            <ArrowLeftIcon />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={canGoForward ? onForward : NOOP}
                disabled={!canGoForward}
                aria-label={gt({ context: "browser navigation" })`Forward`}
                type="button"
              />
            }
            label={
              <>
                <T context="browser navigation">Forward</T>
              </>
            }
          >
            <ArrowRightIcon />
          </SharedTooltipTrigger>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={refreshDisabled ? NOOP : loading ? onStopLoading : onRefresh}
                  disabled={refreshDisabled}
                  aria-label={
                    loading ? gt({ context: "stop loading the page" })`Stop` : gt`Refresh`
                  }
                  type="button"
                />
              }
            >
              <RefreshIcon refreshing={loading} />
            </TooltipTrigger>
            <TooltipPopup shortcut={loading ? null : refreshShortcut}>
              {loading ? gt({ context: "stop loading the page" })`Stop` : gt`Refresh`}
            </TooltipPopup>
          </Tooltip>
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-1 @max-[25rem]/chrome:order-first @max-[25rem]/chrome:basis-full">
          {leadingActions}

          <InputGroup variant="subtle" className="group/address h-7 flex-1">
            <Tooltip>
              <TooltipTrigger
                render={
                  <InputGroupInput
                    ref={inputRef}
                    value={inputFocused ? draft : url}
                    onChange={(event) => setDraft(event.target.value)}
                    onFocus={() => {
                      setDraft(url);
                      setInputFocused(true);
                      queueMicrotask(() => inputRef.current?.select());
                    }}
                    onBlur={() => {
                      setInputFocused(false);
                    }}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229) {
                        // A trusted Enter would still submit the form implicitly.
                        if (event.key === "Enter") event.preventDefault();
                        if (event.key === "Escape") event.stopPropagation();
                        return;
                      }
                      if (event.key === "Enter") submit(event);
                      if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        setDraft(url);
                        inputRef.current?.blur();
                      }
                    }}
                    placeholder={gt`Search or enter URL`}
                    aria-label={gt`Search or enter URL`}
                    data-workspace-focus-default
                    spellCheck={false}
                    disabled={inputDisabled}
                    data-preview-url-input
                    size="sm"
                  />
                }
              />
            </Tooltip>
            {onOpenInBrowser && !inputFocused ? (
              <InputGroupAddon align="inline-end">
                <span className="flex pointer-fine:pointer-events-none pointer-fine:opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100 group-hover/address:pointer-events-auto group-hover/address:opacity-100">
                  <SharedTooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={onOpenInBrowser}
                        aria-label={gt`Open in system browser`}
                        type="button"
                      />
                    }
                    label={
                      <>
                        <T>Open in system browser</T>
                      </>
                    }
                  >
                    <ExternalLinkIcon />
                  </SharedTooltipTrigger>
                </span>
              </InputGroupAddon>
            ) : null}
          </InputGroup>
        </div>

        {streamControl}
        {onPickElement ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant={pickActive ? "secondary" : "ghost"}
                  size="icon-xs"
                  onClick={pickDisabled ? undefined : onPickElement}
                  aria-disabled={pickDisabled || undefined}
                  aria-description={
                    pickDisabled && pickDisabledReason ? pickDisabledReason : undefined
                  }
                  aria-label={pickActive ? gt`Cancel annotation` : gt`Annotate preview`}
                  aria-pressed={pickActive ? "true" : "false"}
                  type="button"
                />
              }
            >
              <MousePointerClickIcon className={cn(pickActive && "text-primary")} />
            </TooltipTrigger>
            {pickDisabled && pickDisabledReason ? (
              <TooltipPopup>{pickDisabledReason}</TooltipPopup>
            ) : (
              <TooltipPopup shortcut={pickActive ? "Esc" : null}>
                {pickActive ? gt`Cancel annotation` : gt`Annotate elements, regions, and drawings`}
              </TooltipPopup>
            )}
          </Tooltip>
        ) : null}
        {onCapture ? (
          <SharedTooltipTrigger
            render={
              <Button
                variant={recording ? "secondary" : "ghost"}
                size="icon-xs"
                onClick={(event) => onCapture(event.shiftKey)}
                aria-label={recording ? gt`Stop recording` : gt`Capture screenshot`}
                type="button"
                className="relative"
                disabled={captureDisabled}
              />
            }
            label={recording ? gt`Stop recording` : gt`Screenshot · Shift-click to record`}
          >
            <CameraIcon className={cn(recording && "text-destructive")} />
            {recording ? (
              <span className="absolute right-0.5 top-0.5 size-1.5 motion-safe:animate-status-pulse rounded-full bg-destructive" />
            ) : null}
          </SharedTooltipTrigger>
        ) : null}
        {onToggleFloating ? (
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                onPointerEnter={floatingDisabled ? undefined : preloadThreadPreviewMiniPlayer}
                onFocus={floatingDisabled ? undefined : preloadThreadPreviewMiniPlayer}
                onClick={onToggleFloating}
                aria-label={gt`Float preview over chat`}
                aria-pressed="false"
                type="button"
                disabled={floatingDisabled}
              />
            }
            label={gt`Float preview over chat`}
          >
            <PictureInPictureIcon />
          </SharedTooltipTrigger>
        ) : null}
        {trailingActions}
      </form>
      <div
        aria-hidden
        data-loading={loading}
        className="preview-loading-progress pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 w-full origin-left rounded-r-full bg-primary"
      />
    </div>
  );
}
