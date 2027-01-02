import { PanelLeftIcon } from "@supaterm/icons";
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";

import * as React from "react";
import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import { Input, type InputProps } from "~/components/ui/input";
import { closeOpenPopups } from "~/components/ui/open-popups";
import { ScrollArea } from "~/components/ui/scroll-area";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "~/components/ui/sheet";
import {
  Tooltip,
  TooltipPopup,
  TooltipScrollDismissArea,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  useCollapsiblePanel,
} from "~/components/ui/resizable";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { getLocalStorageItem, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { resolveSidebarState, type ResponsiveSidebarState } from "./sidebarState";
import * as Schema from "effect/Schema";
import { announceSidebarVisibility } from "~/lib/accessibilityAnnouncements";
import { useGT, T, type M, useMessages } from "gt-react";
import { useStableCallback } from "~/hooks/useStableCallback";

const SIDEBAR_WIDTH = 16 * 16;
const SIDEBAR_WIDTH_MOBILE = "calc(100vw - var(--spacing) * 3)";

type SidebarContextProps = {
  state: ResponsiveSidebarState;
  open: boolean;
  setOpen: (open: boolean) => void;
  openMobile: boolean;
  mobileSheetMounted: boolean;
  setMobileSheetMounted: (mounted: boolean) => void;
  setOpenMobile: (open: boolean) => void;
  isMobile: boolean;
  toggleSidebar: () => void;
};

type SidebarResizableOptions = {
  defaultWidth?: number;
  minWidth?: number;
  storageKey?: string;
};

type SidebarMobileContextProps = Pick<SidebarContextProps, "isMobile" | "setOpenMobile">;

const SidebarContext = React.createContext<SidebarContextProps | null>(null);
// Unchanged by open and close, so the thread list does not re-render every row on each toggle.
const SidebarMobileContext = React.createContext<SidebarMobileContextProps | null>(null);

function useSidebar() {
  const context = React.use(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.");
  }

  return context;
}

function useSidebarMobile() {
  const context = React.use(SidebarMobileContext);
  if (!context) {
    throw new Error("useSidebarMobile must be used within a SidebarProvider.");
  }

  return context;
}

function useSidebarVisibility() {
  const { isMobile, open, openMobile } = useSidebar();
  return isMobile ? openMobile : open;
}

/** Whether the mobile sidebar sheet covers the page; false outside a SidebarProvider. */
function useMobileSidebarSheetMounted() {
  const context = React.use(SidebarContext);
  return context !== null && context.isMobile && context.mobileSheetMounted;
}

/** Closes the mobile sidebar sheet when `open` turns true, so it cannot hide what just opened. */
function useCloseMobileSidebarOnOpen(open: boolean) {
  const setOpenMobile = React.use(SidebarMobileContext)?.setOpenMobile;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- shortcuts, menus and agents all open panels through stores, so no single handler sees every open
  React.useEffect(() => {
    if (open) setOpenMobile?.(false);
  }, [open, setOpenMobile]);
}

// The md breakpoint, also read when a shortcut fires.
const SIDEBAR_MOBILE_QUERY = "(max-width: 767px)";

function isMobileViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia(SIDEBAR_MOBILE_QUERY).matches;
}

function readStoredSidebarOpen(storageKey: string | undefined): boolean | null {
  if (!storageKey) return null;
  try {
    return getLocalStorageItem(storageKey, Schema.Boolean);
  } catch (error) {
    console.error("Could not restore persisted sidebar state.", error);
    return null;
  }
}

// The desktop sidebar turns inert once collapsed, which drops focus to the body.
function moveFocusOutOfCollapsingSidebar() {
  const sidebar = document.activeElement?.closest<HTMLElement>('[data-slot="sidebar"]');
  const wrapper = sidebar?.closest<HTMLElement>('[data-slot="sidebar-wrapper"]');
  if (!sidebar || !wrapper) return;
  const trigger = Array.from(
    wrapper.querySelectorAll<HTMLElement>('[data-sidebar="trigger"]'),
  ).find((element) => !sidebar.contains(element));
  trigger?.focus({ preventScroll: true });
}

interface SidebarOpenState {
  readonly open: boolean;
  readonly openMobile: boolean;
}

/** Per-provider open state, kept outside React so shortcuts can toggle it at event time. */
function createSidebarOpenStore(defaultOpen: boolean, storageKey: string | undefined, m: M) {
  let state: SidebarOpenState = {
    open: readStoredSidebarOpen(storageKey) ?? defaultOpen,
    openMobile: false,
  };
  const listeners = new Set<() => void>();
  const publish = (next: SidebarOpenState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const setOpen = (open: boolean) => {
    if (!open && state.open) moveFocusOutOfCollapsingSidebar();
    if (open !== state.open) {
      if (!isMobileViewport()) announceSidebarVisibility(open, m);
      publish({ ...state, open });
    }
    if (storageKey) writeLocalStorageValue(storageKey, open, defaultOpen, Schema.Boolean);
  };
  const setOpenMobile = (openMobile: boolean) => {
    if (openMobile === state.openMobile) return;
    // Popups stack above the sheet, and a keyboard shortcut gives them no outside press.
    if (openMobile) closeOpenPopups();
    publish({ ...state, openMobile });
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      const mobileQuery = window.matchMedia(SIDEBAR_MOBILE_QUERY);
      // Otherwise a sheet left open reappears over the page when the window narrows again.
      const closeSheetWhenWidened = () => {
        if (!mobileQuery.matches) setOpenMobile(false);
      };
      mobileQuery.addEventListener("change", closeSheetWhenWidened);
      return () => {
        listeners.delete(listener);
        mobileQuery.removeEventListener("change", closeSheetWhenWidened);
      };
    },
    getSnapshot: () => state,
    setOpen,
    setOpenMobile,
    toggle: () => (isMobileViewport() ? setOpenMobile(!state.openMobile) : setOpen(!state.open)),
  };
}

function SidebarProvider({
  defaultOpen = true,
  storageKey,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  defaultOpen?: boolean;
  storageKey?: string;
}) {
  const isMobile = useMediaQuery(SIDEBAR_MOBILE_QUERY);
  const m = useStableCallback(useMessages());
  const [store] = React.useState(() => createSidebarOpenStore(defaultOpen, storageKey, m));
  const { open, openMobile } = React.useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const [mobileSheetMounted, setMobileSheetMounted] = React.useState(false);
  if (openMobile && !mobileSheetMounted) {
    setMobileSheetMounted(true);
  }
  // Widening mid-close unmounts the sheet before its close completes.
  if (!isMobile && !openMobile && mobileSheetMounted) {
    setMobileSheetMounted(false);
  }

  const state = resolveSidebarState({ isMobile, open, openMobile });

  const contextValue = {
    isMobile,
    open,
    openMobile,
    mobileSheetMounted,
    setMobileSheetMounted,
    setOpen: store.setOpen,
    setOpenMobile: store.setOpenMobile,
    state,
    toggleSidebar: store.toggle,
  };
  const mobileContextValue = { isMobile, setOpenMobile: store.setOpenMobile };

  return (
    <SidebarContext value={contextValue}>
      <SidebarMobileContext value={mobileContextValue}>
        <ResizablePanelGroup
          className={cn("group/sidebar-wrapper flex min-h-svh w-full", className)}
          data-sidebar-state={state}
          data-slot="sidebar-wrapper"
          style={
            {
              "--workspace-titlebar-content-left":
                "calc(var(--workspace-controls-left) + var(--workspace-titlebar-control-size) + var(--workspace-titlebar-control-gap))",
              ...style,
            } as React.CSSProperties
          }
          {...props}
        >
          {children}
        </ResizablePanelGroup>
      </SidebarMobileContext>
    </SidebarContext>
  );
}

function Sidebar({
  side = "left",
  resizable,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  side?: "left" | "right";
  /** Omit for a fixed-width sidebar. */
  resizable?: SidebarResizableOptions;
}) {
  const gt = useGT();
  const { isMobile, open, setOpen, state, openMobile, setOpenMobile, setMobileSheetMounted } =
    useSidebar();
  const defaultWidth = resizable?.defaultWidth ?? SIDEBAR_WIDTH;
  const { panelProps, handleProps } = useCollapsiblePanel({
    storageKey: resizable?.storageKey ?? null,
    defaultWidth,
    minWidth: resizable?.minWidth ?? defaultWidth,
    maxWidth: resizable ? undefined : defaultWidth,
    open,
    onCollapse: () => setOpen(false),
  });
  const offcanvasCollapsed = !isMobile && state === "collapsed";

  if (isMobile) {
    return (
      <Sheet
        onOpenChange={setOpenMobile}
        onOpenChangeComplete={(open) => {
          if (!open) setMobileSheetMounted(false);
        }}
        open={openMobile}
      >
        {/* Children stay mounted while closed so their window shortcuts, like thread jumps, keep working. */}
        <SheetPopup
          layer="navigation"
          keepMounted
          className={cn(
            "w-(--sidebar-width) max-w-none bg-sidebar surface-grain p-0 text-sidebar-foreground",
            className,
          )}
          data-mobile="true"
          data-sidebar="sidebar"
          data-slot="sidebar"
          showCloseButton={false}
          side={side}
          style={
            {
              "--sidebar-width": SIDEBAR_WIDTH_MOBILE,
            } as React.CSSProperties
          }
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{props["aria-label"] ?? gt`Sidebar`}</SheetTitle>
            <SheetDescription>
              <T>Displays the mobile sidebar.</T>
            </SheetDescription>
          </SheetHeader>
          <div
            className={cn(
              "flex h-full w-full flex-col pb-safe pt-safe",
              side === "left" ? "pl-safe" : "pr-safe",
            )}
            {...props}
          >
            {children}
          </div>
        </SheetPopup>
      </Sheet>
    );
  }

  const panel = (
    <ResizablePanel
      {...panelProps}
      className={cn("flex", side === "left" && "justify-end")}
      data-sidebar-panel=""
      id={`sidebar-${side}`}
    >
      <div
        className="group flex h-full w-full text-sidebar-foreground"
        inert={offcanvasCollapsed}
        data-side={side}
        data-slot="sidebar"
        data-state={state}
      >
        <div
          className={cn("flex h-full w-full", side === "right" && "border-l", className)}
          data-slot="sidebar-container"
          {...props}
        >
          <div
            className="flex h-full w-full flex-col bg-sidebar surface-grain"
            data-sidebar="sidebar"
            data-slot="sidebar-inner"
          >
            {children}
          </div>
        </div>
      </div>
    </ResizablePanel>
  );
  const handle = resizable ? (
    <ResizableHandle
      aria-label={gt`Resize sidebar`}
      className="after:inset-y-[calc(var(--workspace-inset)+var(--workspace-card-radius))]! after:left-0! after:translate-x-0!"
      {...handleProps}
    />
  ) : null;
  return side === "left" ? (
    <>
      {panel}
      {handle}
    </>
  ) : (
    <>
      {handle}
      {panel}
    </>
  );
}

function SidebarTrigger({ className, onClick, ...props }: React.ComponentProps<typeof Button>) {
  const { toggleSidebar } = useSidebar();
  const isOpen = useSidebarVisibility();

  return (
    <Button
      className={cn(
        "size-[var(--workspace-titlebar-control-size)]! [-webkit-app-region:no-drag]",
        className,
      )}
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      aria-pressed={isOpen}
      onClick={(event) => {
        onClick?.(event);
        toggleSidebar();
      }}
      size="icon"
      variant="ghost"
      {...props}
    >
      <PanelLeftIcon
        weight="duotone"
        className={cn(
          "size-4 [&>path[opacity]]:opacity-100 [&>path[opacity]]:origin-left [&>path[opacity]]:transform-fill",
          "[[data-panel-animations=true]_&>path[opacity]]:motion-safe:transition-[scale] [[data-panel-animations=true]_&>path[opacity]]:motion-safe:duration-(--panel-animation-duration) [[data-panel-animations=true]_&>path[opacity]]:motion-safe:ease-drawer",
          !isOpen && "[&>path[opacity]]:scale-x-0",
        )}
      />
      <span className="sr-only">
        <T>Toggle Sidebar</T>
      </span>
    </Button>
  );
}

function SidebarInput({ className, ...props }: Omit<InputProps, "unstyled" | "variant">) {
  return (
    <Input
      className={cn(
        "[&_[data-slot=input]]:h-auto [&_[data-slot=input]]:p-0 [&_[data-slot=input]]:font-medium [&_[data-slot=input]]:text-sidebar-foreground [&_[data-slot=input]]:text-sm max-md:[&_[data-slot=input]]:text-base pointer-coarse:[&_[data-slot=input]]:text-base [&_[data-slot=input]]:leading-normal [&_[data-slot=input]]:placeholder:text-sidebar-muted-foreground",
        className,
      )}
      unstyled
      {...props}
    />
  );
}

/** The card's inner box. Undefined outside a `SidebarInsetPanel`, null until it mounts. */
const WorkspaceOverlayContext = React.createContext<HTMLElement | null | undefined>(undefined);

const useWorkspaceOverlayContainer = () => React.use(WorkspaceOverlayContext);

/**
 * The rounded card beside the sidebar. Mount it once around every route's
 * `SidebarInset`; the library treats all of the provider's children as layout items.
 */
function SidebarInsetPanel({
  minWidth,
  besideSidebar = true,
  children,
}: {
  minWidth?: number;
  besideSidebar?: boolean;
  children: React.ReactNode;
}) {
  const [overlayContainer, setOverlayContainer] = React.useState<HTMLElement | null>(null);
  return (
    <ResizablePanel
      className={cn(
        "flex bg-workspace-shell surface-grain md:py-(--workspace-inset) md:pe-[calc(var(--workspace-inset)-var(--desktop-window-right-resize-inset))]",
        besideSidebar
          ? "md:in-data-[sidebar-state=collapsed]:ps-(--workspace-inset)"
          : "md:ps-(--workspace-inset)",
        "[[data-panel-animations=true]_&]:motion-safe:transition-[padding] [[data-panel-animations=true]_&]:motion-safe:duration-(--panel-animation-duration) [[data-panel-animations=true]_&]:motion-safe:ease-drawer",
        "[--inset-topbar-height:calc(var(--workspace-topbar-height)-2*(var(--workspace-inset)+1px))] [--inset-titlebar-content-left:calc(var(--workspace-titlebar-content-left)-var(--workspace-inset)-1px)]",
      )}
      id="sidebar-inset"
      {...(minWidth !== undefined ? { minSize: minWidth } : {})}
    >
      <div
        className={cn(
          "relative flex min-w-0 flex-1 md:overflow-hidden md:rounded-(--workspace-card-radius) md:border md:border-workspace-edge md:shadow-xs",
          "md:[--workspace-topbar-height:var(--inset-topbar-height)] md:[--workspace-titlebar-content-left:var(--inset-titlebar-content-left)]",
          "md:[--window-corner-bottom-radius:calc(var(--workspace-card-radius)-1px)] md:[--window-corner-top-radius:calc(var(--workspace-card-radius)-1px)]",
        )}
        data-slot="sidebar-inset-card"
      >
        <WorkspaceOverlayContext value={overlayContainer}>{children}</WorkspaceOverlayContext>
        <div
          ref={setOverlayContainer}
          className="pointer-events-none absolute inset-0 rounded-b-(--window-corner-bottom-radius) *:pointer-events-auto"
        />
      </div>
    </ResizablePanel>
  );
}

function SidebarInset({ className, ...props }: React.ComponentProps<"main">) {
  return (
    <main
      className={cn(
        "relative flex h-full min-w-0 w-full flex-1 flex-col bg-background surface-grain",
        className,
      )}
      data-slot="sidebar-inset"
      {...props}
    />
  );
}

function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("flex flex-col gap-2 p-2", className)}
      data-sidebar="header"
      data-slot="sidebar-header"
      {...props}
    />
  );
}

function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 px-[var(--sidebar-content-inset)] pt-1 pb-[var(--sidebar-content-inset)]",
        className,
      )}
      data-sidebar="footer"
      data-slot="sidebar-footer"
      {...props}
    />
  );
}

function SidebarContent({
  className,
  fixedHeader,
  ...props
}: React.ComponentProps<"div"> & {
  fixedHeader?: React.ReactNode;
}) {
  return (
    <>
      {fixedHeader ? <div className="w-full shrink-0">{fixedHeader}</div> : null}
      <ScrollArea
        hideScrollbars
        scrollFade
        scrollFadePadding={false}
        // Thread rows provide keyboard access to this scroll region. Keeping
        // Base UI's viewport out of the tab order lets its presentational role
        // flatten in WebKit instead of becoming a VoiceOver interaction group.
        viewportTabIndex={-1}
        render={<TooltipScrollDismissArea />}
        className="h-auto min-h-0 flex-1 [&>[data-slot=scroll-area-viewport]]:[--fade-size:0.75rem]"
      >
        {/* overflow-x-clip: touch hit areas (Button's 44px ::after) at the right edge must not give the list a sideways scroll. */}
        <div
          className={cn(
            "flex w-full min-w-0 flex-col overflow-x-clip [overflow-anchor:none] [&>[data-sidebar=group]+[data-sidebar=group]]:pt-0",
            fixedHeader && "[&>[data-sidebar=group]:first-child]:pt-0",
            className,
          )}
          data-sidebar="content"
          data-slot="sidebar-content"
          {...props}
        />
      </ScrollArea>
    </>
  );
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "relative flex w-full min-w-0 flex-col p-[var(--sidebar-content-inset)]",
        className,
      )}
      data-sidebar="group"
      data-slot="sidebar-group"
      {...props}
    />
  );
}

function SidebarMenu({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"ul"> & { size?: "default" | "compact" | "flush" }) {
  return (
    <ul
      className={cn(
        "flex w-full min-w-0 flex-col",
        { default: "gap-1", compact: "gap-0.75", flush: "gap-0" }[size],
        className,
      )}
      data-sidebar="menu"
      data-slot="sidebar-menu"
      {...props}
    />
  );
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      className={cn("group/menu-item relative", className)}
      data-sidebar="menu-item"
      data-slot="sidebar-menu-item"
      {...props}
    />
  );
}

const sidebarMenuButtonVariants = cva(
  "peer/menu-button flex w-full cursor-pointer items-center gap-[var(--sidebar-control-gap)] overflow-hidden text-left focus-visible:outline-hidden ring-ring transition-[width,height,padding] hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset active:bg-sidebar-row-active active:text-sidebar-foreground disabled:pointer-events-none disabled:opacity-64 aria-disabled:pointer-events-none aria-disabled:opacity-64 data-[active=true]:bg-sidebar-row-selected data-[active=true]:font-medium data-[active=true]:text-sidebar-foreground data-[state=open]:hover:bg-sidebar-row-hover data-[state=open]:hover:text-sidebar-foreground [&>span:last-of-type]:truncate [&>svg:not([class*='size-'])]:size-4 [&>svg]:shrink-0 [&>svg]:text-[var(--sidebar-icon-color)] hover:[&>svg]:text-sidebar-foreground active:[&>svg]:text-sidebar-foreground data-[active=true]:[&>svg]:text-sidebar-foreground forced-colors:data-[active=true]:bg-[Highlight] forced-colors:data-[active=true]:text-[HighlightText] forced-colors:data-[active=true]:forced-color-adjust-none forced-colors:data-[active=true]:[&_*]:text-[HighlightText] forced-colors:data-[active=true]:[&>svg]:text-[HighlightText]",
  {
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      size: {
        comfortable:
          "min-h-11 rounded-[var(--control-radius)] px-[var(--sidebar-row-content-inset)] py-2 text-sm",
        compact:
          "h-7 rounded-[var(--control-radius)] px-[calc(var(--sidebar-row-content-inset)-0.25rem)] py-1 text-sm",
        default:
          "h-8 rounded-[var(--control-radius)] px-[var(--sidebar-row-content-inset)] py-1.5 text-sm",
        icon: "size-8 justify-center rounded-[var(--control-radius)] p-0",
        sm: "h-7 rounded-[var(--control-radius)] px-[var(--sidebar-row-content-inset)] py-2 text-xs",
      },
      variant: {
        default: "font-medium text-sidebar-muted-foreground/80",
        navigation:
          "font-normal text-sidebar-foreground data-[active=true]:font-normal [&>svg]:text-sidebar-muted-foreground",
      },
    },
  },
);

function SidebarMenuButton({
  isActive = false,
  variant = "default",
  size = "default",
  tooltip,
  className,
  render,
  ...props
}: useRender.ComponentProps<"button"> & {
  isActive?: boolean;
  tooltip?: string | React.ComponentProps<typeof TooltipPopup>;
} & VariantProps<typeof sidebarMenuButtonVariants>) {
  const { isMobile, state } = useSidebar();

  const defaultProps = {
    className: cn(sidebarMenuButtonVariants({ size, variant }), className),
    "data-active": isActive,
    "data-sidebar": "menu-button",
    "data-size": size,
    "data-slot": "sidebar-menu-button",
  };

  const buttonElement = useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(defaultProps, props),
    render,
  });

  if (!tooltip) {
    return buttonElement;
  }

  if (typeof tooltip === "string") {
    tooltip = {
      children: tooltip,
    };
  }

  return (
    <Tooltip>
      <TooltipTrigger render={buttonElement as React.ReactElement<Record<string, unknown>>} />
      <TooltipPopup
        align="center"
        hidden={state !== "collapsed" || isMobile}
        side="right"
        {...tooltip}
      />
    </Tooltip>
  );
}

function SidebarMenuSub({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      className={cn(
        "mx-3.5 flex min-w-0 translate-x-px flex-col gap-1 border-sidebar-border border-l px-2.5 py-0.5",
        className,
      )}
      data-sidebar="menu-sub"
      data-slot="sidebar-menu-sub"
      {...props}
    />
  );
}

function SidebarMenuSubItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      className={cn("group/menu-sub-item relative", className)}
      data-sidebar="menu-sub-item"
      data-slot="sidebar-menu-sub-item"
      {...props}
    />
  );
}

function SidebarMenuSubButton({
  size = "md",
  isActive = false,
  className,
  render,
  ...props
}: useRender.ComponentProps<"a"> & {
  size?: "sm" | "md";
  isActive?: boolean;
}) {
  const defaultProps = {
    className: cn(
      "-translate-x-px flex h-7 min-w-0 cursor-pointer items-center gap-2 overflow-hidden rounded-lg px-2 text-sidebar-foreground focus-visible:outline-hidden ring-ring hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset active:bg-sidebar-row-active active:text-sidebar-foreground disabled:pointer-events-none disabled:opacity-64 aria-disabled:pointer-events-none aria-disabled:opacity-64 [&>span:last-child]:truncate [&>svg:not([class*='size-'])]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-muted-foreground",
      "data-[active=true]:bg-sidebar-row-selected data-[active=true]:text-sidebar-foreground",
      size === "sm" && "text-xs",
      size === "md" && "text-sm",
      className,
    ),
    "data-active": isActive,
    "data-sidebar": "menu-sub-button",
    "data-size": size,
    "data-slot": "sidebar-menu-sub-button",
  };

  return useRender({
    defaultTagName: "a",
    props: mergeProps<"a">(defaultProps, props),
    render,
  });
}

export {
  SidebarInput,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarInsetPanel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarTrigger,
  useCloseMobileSidebarOnOpen,
  useMobileSidebarSheetMounted,
  useSidebar,
  useSidebarMobile,
  useSidebarVisibility,
  useWorkspaceOverlayContainer,
};
