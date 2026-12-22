import { useAtomValue } from "@effect/atom-react";
import { hasMcpFailuresAtom } from "../../state/presentation";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChartColumnIcon,
  CircleHelpIcon,
  ClockIcon,
  GlobeIcon,
  KeyboardIcon,
  MessageSquareTextIcon,
  SearchIcon,
  SettingsIcon,
  XLogoIcon,
} from "@supaterm/icons";
import type { ComponentProps, ReactNode } from "react";
import { memo } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { parseKeybindingShortcut } from "@supaterm/shared/keybindings";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";

import { SOURCE_CODE_URL, WEBSITE_URL, X_FOLLOW_URL } from "../../branding";
import { openCommandPalette } from "../../commandPaletteBus";
import { isElectron } from "../../env";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { useStartTriage, useTriageEnvironmentId } from "../../hooks/useStartTriage";
import { useShortcutHint, useShortcutLabel } from "../../hooks/useShortcutLabel";
import { formatShortcutLabel } from "../../keybindings";
import { cn } from "../../lib/utils";
import { macosDesktopBridge } from "../../lib/windowControlsOverlay";
import { readLocalApi } from "../../localApi";
import {
  navigateHistory,
  useCanNavigateHistory,
  type HistoryDirection,
} from "../../navigationHistory";
import { useIssuesSupported, usePullRequestsSupported } from "../../state/environments";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebarMobile,
} from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { IssueGlyph } from "../issue/issuePresentation";
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { SidebarHeaderShortcutHint } from "./SidebarHeaderActions";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarHostPressureWarning } from "./SidebarHostPressureWarning";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarUpdateArchitectureWarning, SidebarUpdatePill } from "./SidebarUpdatePill";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { sourceControlIcon } from "~/sourceControlPresentation";
import { observeResize } from "~/lib/observeResize";
import { getMessages, msg, T, useGT, useMessages } from "gt-react";

const GitHubIcon = sourceControlIcon(sourceControlClients.get("github"));

/** At its narrowest, the macOS top bar has no room for these beside the window controls. */
const historyButtonsClassName =
  macosDesktopBridge() === null ? "hidden md:flex" : "hidden @min-[16.875rem]:flex";

export function SidebarChromeHeader({
  isElectron,
  children,
}: {
  isElectron: boolean;
  /** The thread list's own buttons, after Search. */
  children: ReactNode;
}) {
  const gt = useGT();
  return (
    <div
      className={cn(
        "@container flex h-[calc((var(--workspace-topbar-height)+var(--workspace-titlebar-control-size))/2)] shrink-0 flex-row items-end pr-3",
        isElectron && "drag-region",
      )}
    >
      {/* From md up, the window-corner toggle sits where the in-flow trigger would be. */}
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] ml-[calc(var(--workspace-controls-left)-env(safe-area-inset-left))] flex min-w-0 flex-1 items-center md:ml-[calc(var(--workspace-controls-left)+var(--workspace-titlebar-control-size))]">
        <SidebarTrigger className="md:hidden" aria-label={gt`Toggle main sidebar`} />
        {isElectron ? (
          <div className={historyButtonsClassName}>
            <HistoryNavigationButton direction="back" />
            <HistoryNavigationButton direction="forward" />
          </div>
        ) : null}
        <div className="ml-auto flex items-center">
          <SidebarSearchButton />
          {children}
        </div>
      </div>
    </div>
  );
}

export function SidebarHeaderWidthProbe({
  onWidthChange,
}: {
  onWidthChange: (width: number) => void;
}) {
  const observeWidth = (probe: HTMLDivElement) => {
    return observeResize(probe, ([entry]) => {
      if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
    });
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidth}
    >
      {/* The sidebar toggle, Search, list options and New thread. */}
      <div className="ml-[var(--workspace-controls-left)] w-[calc(4*var(--workspace-titlebar-control-size))]" />
    </div>
  );
}

export function MainSidebarToggle({ className }: { className?: string }) {
  const gt = useGT();
  const usagePageOpen = useLocation({ select: (location) => location.pathname === "/usage" });
  const shortcut = useShortcutLabel("sidebar.toggle", { context: { usagePageOpen } });
  return (
    <Tooltip>
      <TooltipTrigger
        render={<SidebarTrigger className={className} aria-label={gt`Toggle main sidebar`} />}
      />
      <TooltipPopup side="bottom" shortcut={shortcut}>
        {gt`Toggle main sidebar`}
      </TooltipPopup>
    </Tooltip>
  );
}

function SidebarSearchButton() {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const shortcut = useShortcutLabel("commandPalette.toggle");
  const hint = useShortcutHint("commandPalette.toggle");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={gt`Search`}
            onClick={() => {
              // The palette is a dialog over the whole app, so the sidebar sheet closes first.
              if (isMobile) setOpenMobile(false);
              openCommandPalette();
            }}
            size="icon-sm"
            variant="ghost"
          />
        }
      >
        <SearchIcon />
        {hint ? <SidebarHeaderShortcutHint hint={hint} /> : null}
      </TooltipTrigger>
      <TooltipPopup side="bottom" shortcut={shortcut}>
        <T>Search</T>
      </TooltipPopup>
    </Tooltip>
  );
}

const HISTORY_BUTTONS = {
  back: { label: msg("Go back"), command: "navigation.back", Icon: ArrowLeftIcon },
  forward: { label: msg("Go forward"), command: "navigation.forward", Icon: ArrowRightIcon },
} as const;

function HistoryNavigationButton({ direction }: { direction: HistoryDirection }) {
  const messages = useMessages();
  const { command, Icon } = HISTORY_BUTTONS[direction];
  const label = messages(HISTORY_BUTTONS[direction].label);
  const enabled = useCanNavigateHistory(direction);
  const shortcut = useShortcutLabel(command);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={label}
            disabled={!enabled}
            onClick={() => navigateHistory(direction)}
            size="icon-sm"
            variant="ghost"
          />
        }
      >
        <Icon />
      </TooltipTrigger>
      <TooltipPopup side="bottom" shortcut={shortcut}>
        {label}
      </TooltipPopup>
    </Tooltip>
  );
}

// The desktop app's Settings menu item owns Mod+, so it is not in the keybinding registry.
const DESKTOP_SETTINGS_SHORTCUT = parseKeybindingShortcut("mod+,")!;

function SidebarUtilityItem({
  icon,
  label,
  shortcut = null,
  ...props
}: {
  icon: ReactNode;
  label: string;
  shortcut?: string | null;
} & Pick<ComponentProps<typeof SidebarMenuButton>, "onClick" | "render" | "isActive">) {
  return (
    <SidebarMenuItem className="flex min-w-0">
      <Tooltip>
        <TooltipTrigger
          render={
            <SidebarMenuButton aria-label={label} size="icon" {...props}>
              {icon}
            </SidebarMenuButton>
          }
        />
        <TooltipPopup side="top" shortcut={shortcut}>
          {label}
        </TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
}

function openExternalLink(url: string) {
  void readLocalApi()
    ?.shell.openExternal(url)
    .catch(async () => {
      const m = await getMessages();
      toastManager.add({ type: "error", title: m(msg("Unable to open the link")) });
    });
}

function SidebarHelpItem({ closeMobileSidebar }: { closeMobileSidebar: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const startTriage = useStartTriage();
  const triageEnvironmentId = useTriageEnvironmentId();

  return (
    <SidebarMenuItem className="flex min-w-0">
      <Menu>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger render={<SidebarMenuButton aria-label={gt`Help`} size="icon" />} />
            }
          >
            <CircleHelpIcon />
          </TooltipTrigger>
          <TooltipPopup side="top">
            <T>Help</T>
          </TooltipPopup>
        </Tooltip>
        <MenuPopup side="top" align="end">
          <MenuItem
            onClick={() => {
              closeMobileSidebar();
              void navigate({ to: "/settings/keybindings" });
            }}
          >
            <KeyboardIcon />
            <T>Keyboard shortcuts</T>
          </MenuItem>
          <MenuItem
            disabled={triageEnvironmentId === null}
            onClick={() => {
              if (triageEnvironmentId === null) return;
              closeMobileSidebar();
              void startTriage(triageEnvironmentId);
            }}
          >
            <MessageSquareTextIcon />
            <T>Send feedback</T>
          </MenuItem>
          <MenuItem onClick={() => openExternalLink(WEBSITE_URL)}>
            <GlobeIcon />
            supaterm.com
          </MenuItem>
          <MenuItem onClick={() => openExternalLink(SOURCE_CODE_URL)}>
            <GitHubIcon />
            <T>View source on GitHub</T>
          </MenuItem>
          <MenuItem onClick={() => openExternalLink(X_FOLLOW_URL)}>
            <XLogoIcon />
            <T>Follow me on X</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </SidebarMenuItem>
  );
}

const SidebarUtilityMenu = memo(function SidebarUtilityMenu() {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const hasMcpFailures = useAtomValue(hasMcpFailuresAtom);
  const pullRequestsSupported = usePullRequestsSupported();
  const issuesSupported = useIssuesSupported();
  const [hiddenEntries] = useHiddenNavigationEntries();
  const automationsActive = useLocation({
    select: (location) => location.pathname === "/automations",
  });
  const automationsShortcut = useShortcutLabel("automations.open");
  const usageShortcut = useShortcutLabel("usage.open");
  const settingsShortcut = isElectron ? formatShortcutLabel(DESKTOP_SETTINGS_SHORTCUT) : null;
  const closeMobileSidebar = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };
  const handlePullRequestsClick = () => {
    closeMobileSidebar();
    void navigate({
      to: "/pull-requests",
      search: readPullRequestListPreferences(),
    });
  };
  const handleIssuesClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/issues", search: readIssueListPreferences() });
  };
  const handleSettingsClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/settings" });
  };

  const handleUsageClick = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to: "/usage" });
  };

  const handleBackClick = () => {
    closeMobileSidebar();
    void navigateToMainApp();
  };

  return (
    // Keep room for undo and updates at the minimum sidebar width.
    <SidebarMenu
      size={isMobile ? "default" : "flush"}
      className="flex-row items-center @max-[14.5rem]:has-[[data-host-pressure]]:[&_[data-size=icon]]:max-w-6"
    >
      {isOnUtilityPage ? (
        <SidebarMenuItem className="min-w-0 flex-1">
          <SidebarMenuButton onClick={handleBackClick}>
            <ArrowLeftIcon />
            <span>
              <T>Back</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : (
        <>
          <SidebarUtilityItem
            icon={
              <>
                <SettingsIcon />
                {hasMcpFailures ? (
                  <span
                    aria-hidden
                    className="absolute right-1 top-1 size-2 rounded-full bg-warning ring-2 ring-sidebar"
                  />
                ) : null}
              </>
            }
            label={gt`Settings`}
            shortcut={settingsShortcut}
            onClick={handleSettingsClick}
          />
          {pullRequestsSupported && !hiddenEntries.includes("pullRequests") ? (
            <SidebarUtilityItem
              icon={<PullRequestGlyph.pullRequest />}
              label={gt`Pull requests`}
              onClick={handlePullRequestsClick}
            />
          ) : null}
          {issuesSupported && !hiddenEntries.includes("issues") ? (
            <SidebarUtilityItem
              icon={<IssueGlyph.issue />}
              label={gt({ context: "sidebar link to the list of issues" })`Issues`}
              onClick={handleIssuesClick}
            />
          ) : null}
          {!hiddenEntries.includes("usage") ? (
            <SidebarUtilityItem
              icon={<ChartColumnIcon />}
              label={gt`Usage`}
              shortcut={usageShortcut}
              onClick={handleUsageClick}
            />
          ) : null}
        </>
      )}
      {!hiddenEntries.includes("automations") ? (
        <SidebarUtilityItem
          icon={<ClockIcon />}
          label={gt`Automations`}
          shortcut={automationsShortcut}
          isActive={automationsActive}
          render={<Link to="/automations" onClick={closeMobileSidebar} />}
        />
      ) : null}
      <SidebarThreadUndoNotice />
      <SidebarHostPressureWarning />
      <SidebarUpdatePill />
      <SidebarHelpItem closeMobileSidebar={closeMobileSidebar} />
    </SidebarMenu>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter({
  isElectron,
}: {
  isElectron: boolean;
}) {
  return (
    <SidebarFooter className="@container">
      {/* Half the footer's gap: the icon buttons below already have space above their icons. */}
      <div className="-mb-1 flex flex-col gap-2 empty:hidden">
        <SidebarProviderUpdatePill />
        <SidebarUpdateArchitectureWarning />
      </div>
      <div className={cn(isElectron && "drag-region")}>
        <SidebarUtilityMenu />
      </div>
    </SidebarFooter>
  );
});
