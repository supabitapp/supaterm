import { Spinner } from "~/components/ui/spinner";

import { Toast } from "@base-ui/react/toast";
import { useState, type CSSProperties, type ComponentPropsWithoutRef, type ReactNode } from "react";
import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  XIcon,
  CheckIcon,
  CopyIcon,
} from "@supaterm/icons";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { Button, buttonVariants } from "~/components/ui/button";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import {
  buildVisibleToastLayout,
  hasVisibleToastAction,
  isLongErrorToastDescription,
  shouldHideCollapsedToastContent,
  shouldRenderThreadScopedToast,
} from "./toast.logic";
import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import { useShallow } from "zustand/react/shallow";
import { useChatPaneStore } from "~/chatPanes/store";
import { msg, useGT } from "gt-react";
import { useWorkingThreadPopout } from "~/threadPopoutStore";
import { PortalContainerContext } from "./portal-container";
import { SharedTooltipTrigger } from "./shared-tooltip";

export type ThreadToastData = {
  threadRef?: ScopedThreadRef | null;
  threadId?: ThreadId | null;
  leadingIcon?: ReactNode;
  tooltipStyle?: boolean;
  onClose?: (() => void) | undefined;
  hideCopyButton?: boolean;
  copyText?: string;
  additionalActions?: ReadonlyArray<{
    id: string;
    props: ComponentPropsWithoutRef<"button">;
  }>;
  secondaryActionProps?: ComponentPropsWithoutRef<"button">;
  secondaryActionVariant?:
    | "default"
    | "destructive"
    | "destructive-outline"
    | "ghost"
    | "link"
    | "outline"
    | "secondary";
  /** The description is written for the user and must be read whole, so long errors keep it unclamped. */
  fullDescription?: boolean;
  actionLayout?: "inline" | "stacked-end";
};

type BaseToastManager = ReturnType<typeof Toast.createToastManager<ThreadToastData>>;
type ToastManagerListener = Parameters<BaseToastManager[" subscribe"]>[0];
type ToastManagerEvent = Parameters<ToastManagerListener>[0];

/**
 * base-ui's manager drops events while no provider is subscribed. App services raise toasts
 * from before the first render (and while the root error view replaces the providers), so hold
 * those until a provider listens.
 */
function createBufferedToastManager(): BaseToastManager {
  const manager = Toast.createToastManager<ThreadToastData>();
  const listeners = new Set<ToastManagerListener>();
  const pending: ToastManagerEvent[] = [];
  manager[" subscribe"]((event) => {
    if (listeners.size === 0) {
      pending.push(event);
      return;
    }
    for (const listener of listeners) listener(event);
  });
  return {
    ...manager,
    " subscribe"(listener) {
      listeners.add(listener);
      for (const event of pending.splice(0)) listener(event);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const toastManager = createBufferedToastManager();
const anchoredToastManager = createBufferedToastManager();
type ToastId = ReturnType<typeof toastManager.add>;

const TOAST_ICONS = {
  error: CircleAlertIcon,
  info: InfoIcon,
  loading: Spinner,
  success: CircleCheckIcon,
  warning: TriangleAlertIcon,
} as const;

const toastCornerDismissClass = "absolute z-20 -top-1.5 -right-1.5";
const toastCornerOrbClass = cn(
  "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/60 bg-popover/92 text-muted-foreground shadow-sm outline-none backdrop-blur-sm",
  "transition-[color,background-color,box-shadow] hover:bg-popover hover:text-foreground",
  "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
);

function handleToastDismissClick(
  manager: typeof toastManager | typeof anchoredToastManager,
  toastId: ToastId,
  onClose: (() => void) | undefined,
) {
  onClose?.();
  manager.close(toastId);
}

function CopyErrorButton({ text }: { text: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "error-message",
      unavailableMessage: msg("Clipboard API is unavailable while copying error-message."),
      failureMessage: msg("Failed to copy error-message to the clipboard."),
    },
  });
  const label = isCopied ? gt`Copied error` : gt`Copy error`;

  const Icon = isCopied ? CheckIcon : CopyIcon;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-label={label}
          className="[--control-icon-color:currentColor] rounded-md text-muted-foreground/80 hover:bg-transparent hover:text-muted-foreground"
          onClick={() => copyToClipboard(text)}
        />
      }
      label={label}
    >
      <Icon className={cn("size-3", isCopied && "text-success")} />
    </SharedTooltipTrigger>
  );
}

function ToastExpandToggle({
  open,
  onToggle,
  expandLabel,
  collapseLabel,
}: {
  open: boolean;
  onToggle: () => void;
  expandLabel: string;
  collapseLabel: string;
}) {
  return (
    <button
      aria-expanded={open}
      className="inline-flex cursor-pointer items-center gap-1 rounded-md py-0.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      onClick={onToggle}
      type="button"
    >
      {open ? (
        <ChevronUpIcon className="size-3.5 shrink-0 opacity-80" strokeWidth={2.25} />
      ) : (
        <ChevronDownIcon className="size-3.5 shrink-0 opacity-80" strokeWidth={2.25} />
      )}
      {open ? collapseLabel : expandLabel}
    </button>
  );
}

function ToastLongErrorDescription() {
  const [open, setOpen] = useState(false);
  const gt = useGT();

  return (
    <div className="min-w-0">
      <Toast.Description
        className={cn(
          "min-w-0 select-text wrap-break-word whitespace-pre-line text-muted-foreground",
          open ? "max-h-48 overflow-y-auto overscroll-contain pr-0.5" : "line-clamp-4",
        )}
        data-slot="toast-description"
      />
      <ToastExpandToggle
        collapseLabel={gt`Show less`}
        expandLabel={gt`Show more`}
        onToggle={() => setOpen((prev) => !prev)}
        open={open}
      />
    </div>
  );
}

type ToastIconComponent = (typeof TOAST_ICONS)[keyof typeof TOAST_ICONS];

interface ToastBodyDescriptor {
  readonly Icon: ToastIconComponent | null | undefined;
  readonly stackedActionLayout: boolean;
  readonly secondaryActionVariant: NonNullable<ThreadToastData["secondaryActionVariant"]>;
  readonly copyErrorText: string | null;
  readonly hasTrailingControls: boolean;
  readonly inlineContentEndPad: string;
}

function deriveToastBodyDescriptor(toast: {
  readonly type?: string | undefined;
  readonly description?: unknown;
  readonly actionProps?: unknown;
  readonly data?: ThreadToastData | undefined;
}): ToastBodyDescriptor {
  const Icon = toast.type ? TOAST_ICONS[toast.type as keyof typeof TOAST_ICONS] : null;
  const stackedActionLayout =
    hasVisibleToastAction(toast.actionProps) && toast.data?.actionLayout === "stacked-end";
  const secondaryActionVariant: NonNullable<ThreadToastData["secondaryActionVariant"]> =
    toast.data?.secondaryActionVariant ?? "outline";
  const copyErrorText =
    toast.type === "error" && !toast.data?.hideCopyButton
      ? (toast.data?.copyText ?? (typeof toast.description === "string" ? toast.description : null))
      : null;
  const hasAdditionalActions = (toast.data?.additionalActions?.length ?? 0) > 0;
  const hasSecondaryAction = toast.data?.secondaryActionProps !== undefined;
  const hasTrailingControls =
    copyErrorText !== null ||
    hasVisibleToastAction(toast.actionProps) ||
    hasAdditionalActions ||
    hasSecondaryAction;
  const inlineContentEndPad = hasTrailingControls ? "pr-6" : "pr-3.5";
  return {
    Icon,
    stackedActionLayout,
    secondaryActionVariant,
    copyErrorText,
    hasTrailingControls,
    inlineContentEndPad,
  };
}

interface ToastBodyContentProps extends ToastBodyDescriptor {
  readonly actionProps: { readonly children?: ReactNode } | undefined;
  readonly toastData: ThreadToastData | undefined;
  readonly toastDescription: unknown;
  readonly toastType: unknown;
}

function ToastBodyContent({
  stackedActionLayout,
  Icon,
  copyErrorText,
  actionProps,
  secondaryActionVariant,
  hasTrailingControls,
  toastData,
  toastDescription,
  toastType,
}: ToastBodyContentProps) {
  const additionalActions = toastData?.additionalActions ?? [];
  const secondaryActionProps = toastData?.secondaryActionProps;
  const leadingIcon = toastData?.leadingIcon;
  const { className: secondaryActionClassName, ...secondaryActionRest } =
    secondaryActionProps ?? {};

  return (
    <>
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-col gap-0.5",
          stackedActionLayout ? "pr-5" : "flex-1",
        )}
      >
        <div
          className={cn(
            "flex min-w-0 gap-2",
            !stackedActionLayout && !hasTrailingControls && "pr-6",
          )}
        >
          {leadingIcon ? (
            <div
              className="flex h-lh w-4 shrink-0 items-center justify-center"
              data-slot="toast-icon"
            >
              {leadingIcon}
            </div>
          ) : Icon ? (
            <div
              className="[&>svg]:h-lh [&>svg]:w-4 [&_svg]:pointer-events-none [&_svg]:shrink-0"
              data-slot="toast-icon"
            >
              <Icon className="in-data-[type=error]:text-destructive in-data-[type=info]:text-info in-data-[type=success]:text-success in-data-[type=warning]:text-warning in-data-[type=loading]:opacity-80" />
            </div>
          ) : null}
          <Toast.Title className="min-w-0 wrap-break-word font-medium" data-slot="toast-title" />
        </div>
        {!toastData?.fullDescription && isLongErrorToastDescription(toastType, toastDescription) ? (
          <ToastLongErrorDescription />
        ) : (
          <Toast.Description
            className="min-w-0 select-text wrap-break-word whitespace-pre-line text-muted-foreground"
            data-slot="toast-description"
          />
        )}
      </div>
      {hasTrailingControls ? (
        <div
          className={cn(
            "flex items-center gap-1.5",
            stackedActionLayout ? "w-full flex-wrap justify-end" : "shrink-0",
          )}
        >
          {copyErrorText !== null ? <CopyErrorButton text={copyErrorText} /> : null}
          {additionalActions.map(({ id, props: { className, ...props } }) => (
            <Button
              {...props}
              className={className}
              key={id}
              size="xs"
              type="button"
              variant={secondaryActionVariant}
            />
          ))}
          {secondaryActionProps ? (
            <Button
              {...secondaryActionRest}
              className={secondaryActionClassName}
              size="xs"
              type="button"
              variant={secondaryActionVariant}
            />
          ) : null}
          {hasVisibleToastAction(actionProps) ? (
            <Toast.Action
              className={cn(buttonVariants({ size: "xs" }), "shrink-0")}
              data-slot="toast-action"
            >
              {actionProps?.children}
            </Toast.Action>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

type ToastPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

interface ToastProviderProps extends Toast.Provider.Props {
  position?: ToastPosition;
}

function useActiveThreadRefFromRoute(): ScopedThreadRef | null {
  const routeTarget = useThreadRouteTarget();
  const activeDraftSession = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );

  if (routeTarget?.kind === "server") {
    return routeTarget.threadRef;
  }
  if (routeTarget?.kind === "draft" && activeDraftSession) {
    return {
      environmentId: activeDraftSession.environmentId,
      threadId: activeDraftSession.threadId,
    };
  }
  return null;
}

function useVisibleThreadRefs(
  popoutThread: ScopedThreadRef | undefined,
): ReadonlyArray<ScopedThreadRef> {
  const activeThreadRef = useActiveThreadRefFromRoute();
  const paneThreadRefs = useChatPaneStore(
    useShallow((state) =>
      (state.layout?.cells ?? []).flatMap((cell) =>
        cell.target.kind === "server" ? [cell.target.threadRef] : [],
      ),
    ),
  );
  if (popoutThread) return [popoutThread];
  return activeThreadRef ? [activeThreadRef, ...paneThreadRefs] : paneThreadRefs;
}

const consumeToastEscape: NonNullable<Toast.Root.Props["onKeyDown"]> = (event) => {
  if (
    event.key !== "Escape" ||
    !event.currentTarget.contains(event.currentTarget.ownerDocument.activeElement)
  )
    return;
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229)
    return event.preventBaseUIHandler();
  event.preventDefault();
  event.nativeEvent.stopPropagation();
};

function ToastProvider({ children, position, ...props }: ToastProviderProps) {
  return (
    <Toast.Provider limit={Infinity} toastManager={toastManager} {...props}>
      {children}
      <Toasts position={position} />
    </Toast.Provider>
  );
}

function ToastWindowPortal({
  container,
  ...props
}: Omit<Toast.Portal.Props, "container"> & { container: HTMLElement | undefined }) {
  return (
    <PortalContainerContext value={container}>
      <Toast.Portal container={container} {...props} />
    </PortalContainerContext>
  );
}

function Toasts({ position: preferredPosition }: { position: ToastPosition | undefined }) {
  const [room, setRoom] = useState(0);
  function measureRoom(element: HTMLDivElement | null) {
    if (!element) return;
    return observeResize(element, () => setRoom(element.clientHeight));
  }
  const besideChat = !preferredPosition && room >= 140;
  const position = preferredPosition ?? (besideChat ? "bottom-right" : "top-center");
  const workingPopout = useWorkingThreadPopout();
  const gt = useGT();
  const { toasts } = Toast.useToastManager<ThreadToastData>();
  const visibleThreadRefs = useVisibleThreadRefs(workingPopout?.threadRef);
  const isTop = position.startsWith("top");
  const visibleToasts = toasts.filter((toast) =>
    shouldRenderThreadScopedToast(toast.data, visibleThreadRefs),
  );
  const { items, liveCount, totalHeight, frontmostHeight } = buildVisibleToastLayout(visibleToasts);
  const clipFront = besideChat && frontmostHeight + 48 > room;
  const verticalSwipe = isTop ? "up" : "down";
  const horizontalSwipe = position.includes("left") ? "left" : "right";

  return (
    <ToastWindowPortal data-slot="toast-portal" container={workingPopout?.popups}>
      {!preferredPosition && (
        <div
          aria-hidden
          ref={measureRoom}
          className="pointer-events-none invisible fixed top-full w-px supports-[top:anchor(top)]:top-[calc(anchor(--notification-space_top,100%)+12px)] bottom-[anchor(--notification-space_bottom,0px)]"
        />
      )}
      <Toast.Viewport
        aria-label={gt({ context: "screen reader name of the toast area" })`Notifications`}
        className={cn(
          "fixed z-100 mx-auto flex w-[calc(100%-1rem)] max-w-94 [--toast-header-offset:var(--workspace-topbar-height)] [--toast-inset:--spacing(4)] data-expanded:overflow-y-auto data-expanded:overscroll-contain [scrollbar-width:none]",
          "data-[position*=top]:top-[calc(8px+var(--toast-header-offset))]",
          !besideChat && "data-[position*=bottom]:bottom-[8px]",
          "data-[position*=left]:left-(--toast-inset)",
          besideChat
            ? "bottom-[calc(anchor(--notification-space_bottom)-8px)] right-[calc(anchor(--notification-space_right)-8px)] w-[calc(var(--thread-details-panel-width)+16px)]"
            : "data-[position*=right]:right-(--toast-inset)",
          !isTop && "flex-col-reverse",
          clipFront && "h-(--stack-limit) overflow-y-auto",
          "data-expanded:h-(--stack-height) data-expanded:max-h-(--stack-limit)",
          "data-[position*=center]:-translate-x-1/2 data-[position*=center]:left-1/2",
        )}
        data-position={position}
        data-slot="toast-viewport"
        style={
          {
            "--stack-height": `${totalHeight + liveCount * 12 + 4}px`,
            "--stack-limit": besideChat
              ? `${room}px`
              : "min(50dvh, calc(100dvh - var(--toast-header-offset) - 2rem))",
            "--toast-frontmost-height": `${frontmostHeight}px`,
          } as CSSProperties
        }
      >
        {liveCount > 3 && (
          <span
            aria-hidden
            className="absolute right-5 z-10000 rounded-full border bg-popover px-2 text-xs tabular-nums in-data-expanded:hidden"
            style={
              isTop
                ? { top: "calc(var(--toast-frontmost-height) + 24px)" }
                : { bottom: "calc(var(--toast-frontmost-height) + 24px)" }
            }
          >
            +{liveCount - 3}
          </span>
        )}
        {items.map(({ toast, visibleIndex, offsetY }) => {
          const hideCollapsedContent = shouldHideCollapsedToastContent(visibleIndex, items.length);
          const bodyDescriptor = deriveToastBodyDescriptor(toast);
          const { stackedActionLayout, inlineContentEndPad } = bodyDescriptor;

          return (
            <Toast.Root
              className={cn(
                "dropdown-glass absolute z-[calc(9999-var(--toast-index))] inset-x-[8px] w-[calc(100%-16px)] overflow-visible select-none rounded-lg text-popover-foreground shadow-xl shadow-black/25 motion-safe:[transition:transform_240ms_var(--ease-drawer),opacity_240ms_var(--ease-drawer),height_150ms]",
                "data-[position*=top]:top-[8px] data-[position*=top]:bottom-auto data-[position*=top]:origin-top",
                "data-[position*=bottom]:top-auto data-[position*=bottom]:bottom-[8px] data-[position*=bottom]:origin-bottom",
                "not-data-expanded:after:absolute not-data-expanded:after:left-0 not-data-expanded:after:h-[calc(var(--toast-gap)+1px)] not-data-expanded:after:w-full",
                "data-[position*=top]:after:top-full",
                "data-[position*=bottom]:after:bottom-full",
                visibleIndex > 0
                  ? "not-data-expanded:[--toast-calc-height:var(--toast-frontmost-height)] data-expanded:[--toast-calc-height:max(var(--toast-frontmost-height,var(--toast-height)),var(--toast-height))]"
                  : "[--toast-calc-height:max(var(--toast-frontmost-height,var(--toast-height)),var(--toast-height))]",
                "[--toast-gap:12px] [--toast-peek:12px] [--toast-scale:calc(max(0,1-(var(--toast-index)*.1)))] [--toast-shrink:calc(1-var(--toast-scale))]",
                // Base UI measures with height:auto; --toast-height as min-height would prevent shrinking.
                visibleIndex > 0
                  ? "not-data-expanded:h-(--toast-calc-height) data-expanded:h-auto"
                  : "h-auto",
                "data-[position*=top]:[--toast-calc-offset-y:calc(var(--toast-offset-y)+var(--toast-index)*var(--toast-gap)+var(--toast-swipe-movement-y))]",
                "data-[position*=bottom]:[--toast-calc-offset-y:calc(var(--toast-offset-y)*-1+var(--toast-index)*var(--toast-gap)*-1+var(--toast-swipe-movement-y))]",
                "data-[position*=top]:transform-[translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)+(var(--toast-index)*var(--toast-peek))+(var(--toast-shrink)*var(--toast-calc-height))))_scale(var(--toast-scale))]",
                "data-[position*=bottom]:transform-[translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)-(var(--toast-index)*var(--toast-peek))-(var(--toast-shrink)*var(--toast-calc-height))))_scale(var(--toast-scale))]",
                "data-limited:opacity-0 data-starting-style:opacity-0",
                visibleIndex >= 3 && "not-data-expanded:invisible not-data-expanded:opacity-0",
                "data-position:data-expanded:transform-[translateX(var(--toast-swipe-movement-x))_translateY(var(--toast-calc-offset-y))]",
                "data-[position*=top]:data-starting-style:transform-[translateY(calc(-100%-var(--toast-inset)))]",
                "data-[position*=bottom]:data-starting-style:transform-[translateY(14px)]",
                "data-[position*=top]:data-[position*=right]:data-starting-style:transform-[translateX(calc(100%+var(--toast-inset)))_translateY(var(--toast-calc-offset-y))]",
                "data-ending-style:opacity-0",
                "motion-safe:data-ending-style:[transition:transform_160ms_var(--ease-in),opacity_160ms_var(--ease-in),height_150ms]",
                // A swiped toast keeps the finger's momentum instead of easing in from rest.
                "data-ending-style:data-swipe-direction:[transition-timing-function:var(--ease-out)]",
                "data-ending-style:not-data-limited:not-data-swipe-direction:transform-[translateY(var(--toast-calc-offset-y))]",
                "data-[position*=top]:data-[position*=right]:data-ending-style:not-data-limited:not-data-swipe-direction:transform-[translateX(calc(100%+var(--toast-inset)))_translateY(var(--toast-calc-offset-y))]",
                "data-ending-style:data-[swipe-direction=left]:transform-[translateX(calc(var(--toast-swipe-movement-x)-100%-var(--toast-inset)))_translateY(var(--toast-calc-offset-y))]",
                "data-ending-style:data-[swipe-direction=right]:transform-[translateX(calc(var(--toast-swipe-movement-x)+100%+var(--toast-inset)))_translateY(var(--toast-calc-offset-y))]",
                "data-ending-style:data-[swipe-direction=up]:transform-[translateY(calc(var(--toast-swipe-movement-y)-100%-var(--toast-inset)))]",
                "data-ending-style:data-[swipe-direction=down]:transform-[translateY(calc(var(--toast-swipe-movement-y)+100%+var(--toast-inset)))]",
                "data-expanded:data-ending-style:data-[swipe-direction=left]:transform-[translateX(calc(var(--toast-swipe-movement-x)-100%-var(--toast-inset)))_translateY(var(--toast-calc-offset-y))]",
                "data-expanded:data-ending-style:data-[swipe-direction=right]:transform-[translateX(calc(var(--toast-swipe-movement-x)+100%+var(--toast-inset)))_translateY(var(--toast-calc-offset-y))]",
                "data-expanded:data-ending-style:data-[swipe-direction=up]:transform-[translateY(calc(var(--toast-swipe-movement-y)-100%-var(--toast-inset)))]",
                "data-expanded:data-ending-style:data-[swipe-direction=down]:transform-[translateY(calc(var(--toast-swipe-movement-y)+100%+var(--toast-inset)))]",
              )}
              data-position={position}
              key={toast.id}
              onKeyDown={toast.transitionStatus === "ending" ? undefined : consumeToastEscape}
              style={
                {
                  "--toast-index": visibleIndex,
                  "--toast-offset-y": `${offsetY}px`,
                } as CSSProperties
              }
              swipeDirection={
                liveCount > 1 || clipFront
                  ? []
                  : position.includes("center")
                    ? [verticalSwipe]
                    : [horizontalSwipe, verticalSwipe]
              }
              toast={toast}
            >
              <div
                className={cn(
                  toastCornerDismissClass,
                  hideCollapsedContent &&
                    "in-[[data-slot=toast-viewport]:not([data-expanded])]:invisible",
                )}
              >
                <button
                  aria-label={gt`Dismiss notification`}
                  className={toastCornerOrbClass}
                  data-slot="toast-close"
                  onClick={() =>
                    handleToastDismissClick(toastManager, toast.id, toast.data?.onClose)
                  }
                  type="button"
                >
                  <XIcon className="size-3" weight="bold" />
                </button>
              </div>
              <Toast.Content
                className={cn(
                  // overflow-x:clip preserves visible vertical overflow; hidden would force overflow-y:auto
                  // and clip detail panels.
                  "pointer-events-auto min-h-0 overflow-y-visible pl-3.5 text-sm transition-opacity duration-250 [overflow-x:clip] data-expanded:opacity-100",
                  stackedActionLayout
                    ? "flex flex-col gap-2 py-2.5 pr-3.5"
                    : cn("py-3", "flex items-center justify-between gap-1.5", inlineContentEndPad),
                  hideCollapsedContent &&
                    "not-data-expanded:pointer-events-none not-data-expanded:opacity-0",
                )}
              >
                <ToastBodyContent
                  {...bodyDescriptor}
                  actionProps={toast.actionProps}
                  toastData={toast.data}
                  toastDescription={toast.description}
                  toastType={toast.type}
                />
              </Toast.Content>
            </Toast.Root>
          );
        })}
      </Toast.Viewport>
    </ToastWindowPortal>
  );
}

function AnchoredToastProvider({ children, ...props }: Toast.Provider.Props) {
  return (
    <Toast.Provider toastManager={anchoredToastManager} {...props}>
      {children}
      <AnchoredToasts />
    </Toast.Provider>
  );
}

function AnchoredToasts() {
  const { toasts } = Toast.useToastManager<ThreadToastData>();
  const workingPopout = useWorkingThreadPopout();
  const gt = useGT();
  const visibleThreadRefs = useVisibleThreadRefs(workingPopout?.threadRef);
  const targetDocument = workingPopout?.window.document ?? document;
  const visibleToasts = toasts.filter(
    (toast) =>
      shouldRenderThreadScopedToast(toast.data, visibleThreadRefs) &&
      toast.positionerProps?.anchor?.ownerDocument === targetDocument,
  );

  return (
    // Chromium exposes clickable or focusable empty divs, which NVDA browse mode reads as blank lines.
    // React marks portal containers and onClick elements clickable; onClickCapture is delegated only.
    <ToastWindowPortal
      data-slot="toast-portal-anchored"
      container={workingPopout?.popups}
      role="none"
    >
      <Toast.Viewport
        aria-label={undefined}
        className="outline-none"
        data-slot="toast-viewport-anchored"
        render={({ onClick, ...props }) => <div {...props} onClickCapture={onClick} />}
        role={undefined}
        tabIndex={visibleToasts.length > 0 ? -1 : undefined}
      >
        {visibleToasts.map((toast) => {
          const tooltipStyle = toast.data?.tooltipStyle ?? false;
          const bodyDescriptor = deriveToastBodyDescriptor(toast);
          const { stackedActionLayout, inlineContentEndPad } = bodyDescriptor;

          return (
            <Toast.Positioner
              className="z-100 max-w-[min(--spacing(64),var(--available-width))]"
              data-slot="toast-positioner"
              key={toast.id}
              sideOffset={toast.positionerProps?.sideOffset ?? 4}
              toast={toast}
            >
              <Toast.Root
                className={cn(
                  "dropdown-glass relative overflow-visible text-balance text-popover-foreground text-xs shadow-xl shadow-black/25 transition-[scale,opacity] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0",
                  tooltipStyle ? "rounded-md" : "rounded-lg",
                )}
                data-slot="toast-popup"
                onKeyDown={toast.transitionStatus === "ending" ? undefined : consumeToastEscape}
                toast={toast}
              >
                {tooltipStyle ? (
                  <Toast.Content className="pointer-events-auto px-2 py-1">
                    <Toast.Title data-slot="toast-title" />
                  </Toast.Content>
                ) : (
                  <>
                    <div className={toastCornerDismissClass}>
                      <button
                        aria-label={gt`Dismiss notification`}
                        className={toastCornerOrbClass}
                        data-slot="toast-close"
                        onClick={() =>
                          handleToastDismissClick(
                            anchoredToastManager,
                            toast.id,
                            toast.data?.onClose,
                          )
                        }
                        type="button"
                      >
                        <XIcon className="size-3" strokeWidth={2.25} />
                      </button>
                    </div>
                    <Toast.Content
                      className={cn(
                        "pointer-events-auto min-h-0 overflow-y-visible pl-3.5 text-sm [overflow-x:clip]",
                        stackedActionLayout
                          ? "flex flex-col gap-2 py-2.5 pr-3.5"
                          : cn(
                              "py-3",
                              "flex items-center justify-between gap-1.5",
                              inlineContentEndPad,
                            ),
                      )}
                    >
                      <ToastBodyContent
                        {...bodyDescriptor}
                        actionProps={toast.actionProps}
                        toastData={toast.data}
                        toastDescription={toast.description}
                        toastType={toast.type}
                      />
                    </Toast.Content>
                  </>
                )}
              </Toast.Root>
            </Toast.Positioner>
          );
        })}
      </Toast.Viewport>
    </ToastWindowPortal>
  );
}

export { stackedThreadToast } from "./toastHelpers";
export type { StackedThreadToastOptions } from "./toastHelpers";

export {
  ToastProvider,
  type ToastPosition,
  toastManager,
  AnchoredToastProvider,
  anchoredToastManager,
};
