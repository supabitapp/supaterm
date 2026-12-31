import { useFleetEnabled } from "~/state/fleet";
import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type ComponentType,
  type KeyboardEvent,
} from "react";
import {
  ArchiveIcon,
  BotIcon,
  ControlPadIcon,
  DiffIcon,
  FlaskIcon,
  FolderTreeIcon,
  GitBranchIcon,
  GlobeIcon,
  InfoIcon,
  KeyIcon,
  KeyboardIcon,
  LightbulbIcon,
  MessageSquareTextIcon,
  MessagesSquareIcon,
  MicIcon,
  PaletteIcon,
  PanelsTopLeftIcon,
  PlugIcon,
  PuzzleIcon,
  SearchIcon,
  NetworkIcon,
  ServerIcon,
  ShieldCheckIcon,
  ChevronRightIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  TriangleAlertIcon,
  WrenchIcon,
  XIcon,
} from "@supaterm/icons";
import { resolveEventKeys } from "@supaterm/shared/keybindings";
import { useLocation, useNavigate } from "@tanstack/react-router";

import { retainAccessEnvironment, settingsSearchNavigation } from "./settingsScopeNavigation";
import { cn } from "../../lib/utils";
import { useProject } from "../../state/entities";
import { mcpFailuresByEnvironmentAtom } from "../../state/presentation";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuTrigger,
} from "../ui/menu";
import { Button } from "../ui/button";
import { useSharedTooltip } from "../ui/shared-tooltip";
import { Kbd } from "../ui/kbd";
import { PickerRowContent } from "../ui/picker-row-content";
import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarInput,
} from "../ui/sidebar";
import { scrollToSettingsTarget } from "./settingsLayout";
import { useSettingsSectionPrefetch } from "./useSettingsSectionPrefetch";
import {
  searchSettings,
  isSettingsSectionAvailable,
  SETTINGS_NAV_GROUPS,
  revealSettingsSearchTarget,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
  type SettingsSearchItem,
} from "./settingsSearch";
import {
  useAvailableSettingsSearchItems,
  useHasSecretProvidersEnvironment,
} from "./useAvailableSettingsSearchItems";
import { handleSettingsSectionKeyDown } from "./settingsSectionNavigation";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { isImeComposing } from "~/lib/imeComposition";
import { T, useGT, useMessages, part, plural } from "gt-react";

const SETTINGS_SECTION_ICONS: Readonly<
  Record<SettingsPath, ComponentType<{ className?: string }>>
> = {
  "/settings/general": SlidersHorizontalIcon,
  "/settings/diagnostics": WrenchIcon,
  "/settings/appearance": PaletteIcon,
  "/settings/chat": MessageSquareTextIcon,
  "/settings/diffs": DiffIcon,
  "/settings/projects": PanelsTopLeftIcon,
  "/settings/keybindings": KeyboardIcon,
  "/settings/codex-micro": ControlPadIcon,
  "/settings/sidepulse": LightbulbIcon,
  "/settings/providers": BotIcon,
  "/settings/tools": PlugIcon,
  "/settings/threads": MessagesSquareIcon,
  "/settings/skills": PuzzleIcon,
  "/settings/voice": MicIcon,
  "/settings/browser": GlobeIcon,
  "/settings/devices": SmartphoneIcon,
  "/settings/source-control": GitBranchIcon,
  "/settings/worktrees": FolderTreeIcon,
  "/settings/fleet": NetworkIcon,
  "/settings/connections": ServerIcon,
  "/settings/access": ShieldCheckIcon,
  "/settings/secrets": KeyIcon,
  "/settings/maintenance": WrenchIcon,
  "/settings/labs": FlaskIcon,
  "/settings/about": InfoIcon,
  "/settings/archived": ArchiveIcon,
};

// Detail pages without a nav entry highlight the page that links to them.
const SETTINGS_DETAIL_PAGE_PARENTS: Readonly<Record<string, SettingsPath>> = {
  "/settings/diagnostics": "/settings/maintenance",
  "/settings/open-source-licenses": "/settings/about",
};

const SETTINGS_NAV_SECTIONS = SETTINGS_NAV_GROUPS.map((group) => ({
  ...group,
  paths: group.paths.filter(isSettingsSectionAvailable),
})).filter((group) => group.paths.length > 0);

const withoutPaths = (hidden: ReadonlySet<SettingsPath>) =>
  SETTINGS_NAV_SECTIONS.map((group) => ({
    ...group,
    paths: group.paths.filter((path) => !hidden.has(path)),
  }));
const SETTINGS_NAV_VARIANTS = {
  all: SETTINGS_NAV_SECTIONS,
  withoutSecrets: withoutPaths(new Set(["/settings/secrets"])),
  withoutFleet: withoutPaths(new Set(["/settings/fleet"])),
  withoutSecretsOrFleet: withoutPaths(new Set(["/settings/secrets", "/settings/fleet"])),
};

function scrollResultIntoView(row: HTMLElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

function SettingsSectionIcon({ to }: { to: SettingsPath }) {
  const Icon = SETTINGS_SECTION_ICONS[to];
  return <Icon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />;
}

export function SettingsSidebarNav({
  pathname,
  view,
  onOpenList,
  onShowPage,
  ref,
}: {
  pathname: string;
  view: "list" | "page" | "wide";
  onOpenList: () => void;
  onShowPage: () => void;
  ref: Ref<HTMLElement>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navArea = workspaceAreaProps("settings-nav", 0, gt`Settings sections`);
  const navigate = useNavigate();
  const narrow = view !== "wide";
  const preloadSection = useSettingsSectionPrefetch();
  const currentHash = useLocation({ select: (location) => location.hash });
  const activePath = SETTINGS_DETAIL_PAGE_PARENTS[pathname] ?? pathname;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const [scrollActiveResult, setScrollActiveResult] = useState(true);
  const searchableItems = useAvailableSettingsSearchItems();
  const hasTools = searchableItems.some((item) => item.to === "/settings/tools");
  const hasSecrets = useHasSecretProvidersEnvironment();
  const fleetEnabled = useFleetEnabled();
  const navSections = hasSecrets
    ? fleetEnabled
      ? SETTINGS_NAV_VARIANTS.all
      : SETTINGS_NAV_VARIANTS.withoutFleet
    : fleetEnabled
      ? SETTINGS_NAV_VARIANTS.withoutSecrets
      : SETTINGS_NAV_VARIANTS.withoutSecretsOrFleet;
  const results = searchSettings(query, searchableItems, messages);
  const isSearching = query.trim().length > 0;
  const hasResults = results.length > 0;
  const maxResultIndex = Math.max(results.length - 1, 0);
  // Persist the clamp so a shrink-then-recover of results keeps the clamped highlight.
  if (activeResultIndex > maxResultIndex) {
    setScrollActiveResult(true);
    setActiveResultIndex(maxResultIndex);
  }

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- window keydown listener for the find and slash search shortcuts
  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const eventKeys = resolveEventKeys(event);
      const isFindShortcut =
        eventKeys.has("f") && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      // Shift is allowed only when the layout types "/" with it (German Shift+7); Shift on
      // the physical Slash key types "?" or "," instead.
      const isSlashShortcut =
        eventKeys.has("/") &&
        (event.key === "/" || !event.shiftKey) &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey;
      if (!isFindShortcut && !isSlashShortcut) return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        ((isSlashShortcut &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)) ||
          target.closest(
            '[role="dialog"]:not([data-app-modal]), [aria-modal="true"]:not([data-app-modal]), [data-slot$="popup"]:not([data-app-modal]), [data-context-menu="true"], [data-keybinding-capture]',
          ) !== null)
      ) {
        return;
      }

      event.preventDefault();
      if (view === "page") onOpenList();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [view, onOpenList]);

  const handleSectionClick = async (to: SettingsPath, mcpMachine?: EnvironmentId) => {
    await navigate({
      to,
      ...(mcpMachine ? { search: { machine: mcpMachine } } : {}),
      state: to === pathname ? retainAccessEnvironment : {},
      hash: mcpMachine ? "mcp-failures" : "",
      replace: true,
      hashScrollIntoView: false,
    });
    if (narrow) onShowPage();
  };

  const clearSearch = () => {
    setQuery("");
    setScrollActiveResult(true);
    setActiveResultIndex(0);
  };
  if (view === "page" && query) clearSearch();
  const handleSearchResultClick = (item: SettingsSearchItem) => {
    if (narrow && pathname === item.to) onShowPage();
    const targetId = item.targetId ?? item.id;
    revealSettingsSearchTarget(targetId);
    if (pathname === item.to && currentHash.replace(/^#/, "") === targetId) {
      scrollToSettingsTarget(targetId);
      return;
    }
    void navigate({
      ...settingsSearchNavigation(item),
      replace: true,
    });
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(event)) return;
    if (event.key === "Escape" && (query || event.repeat)) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      return;
    }
    if (results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (activeResultIndex + 1) % results.length;
      setScrollActiveResult(true);
      setActiveResultIndex(next);
      const result = results[next];
      if (result) preloadSection(result.to);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const next = (activeResultIndex - 1 + results.length) % results.length;
      setScrollActiveResult(true);
      setActiveResultIndex(next);
      const result = results[next];
      if (result) preloadSection(result.to);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const result = results[activeResultIndex];
      if (result) handleSearchResultClick(result);
    }
  };

  const handleNavKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (isSearching && event.target instanceof Node && event.currentTarget.contains(event.target)) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      searchInputRef.current?.focus();
      return;
    }
    if (view !== "list") return;
    event.preventDefault();
    event.stopPropagation();
    onShowPage();
  };

  return (
    <nav
      {...navArea}
      ref={ref}
      hidden={view === "page"}
      role="navigation"
      onKeyDown={handleNavKeyDown}
      className="flex min-h-0 min-w-0 flex-col bg-sidebar text-sidebar-foreground md:row-span-2 md:w-56 md:border-e"
    >
      <SidebarContent
        fixedHeader={
          <div className="p-2">
            <div className="flex h-11 items-center gap-2 rounded-lg border border-sidebar-border bg-background/80 px-2 text-sm text-sidebar-muted-foreground focus-within:border-ring focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring/20 md:h-8 pointer-coarse:min-h-11">
              <SearchIcon className="size-4 shrink-0 text-sidebar-muted-foreground" />
              {/* Native search inputs clear on Escape even during IME composition. */}
              <SidebarInput
                ref={searchInputRef}
                nativeInput
                type="text"
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                  setScrollActiveResult(true);
                  setActiveResultIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={gt`Search`}
                aria-label={gt`Search settings`}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={isSearching && hasResults}
                aria-controls={isSearching && hasResults ? "settings-search-results" : undefined}
                aria-activedescendant={
                  isSearching && results[activeResultIndex]
                    ? `settings-search-result-${results[activeResultIndex].id}`
                    : undefined
                }
                className="min-w-0 flex-1"
              />
              {isSearching ? (
                <Button
                  type="button"
                  size={narrow ? "icon-xl" : "icon-micro"}
                  variant="ghost-muted"
                  className="shrink-0"
                  aria-label={gt`Clear settings search`}
                  onClick={() => {
                    clearSearch();
                    searchInputRef.current?.focus();
                  }}
                >
                  <XIcon className="size-3" />
                </Button>
              ) : narrow ? null : (
                <Kbd>/</Kbd>
              )}
            </div>
          </div>
        }
      >
        <SidebarGroup>
          {isSearching && results.length === 0 ? (
            <p
              role="status"
              className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground"
            >
              <T>No settings found</T>
            </p>
          ) : null}
          {isSearching ? (
            <SidebarMenu
              id={hasResults ? "settings-search-results" : undefined}
              role={hasResults ? "listbox" : undefined}
              aria-label={hasResults ? gt`Settings search results` : undefined}
            >
              {results.map((item, index) => (
                <SidebarMenuItem
                  key={item.id}
                  role="presentation"
                  ref={
                    scrollActiveResult && index === activeResultIndex
                      ? scrollResultIntoView
                      : undefined
                  }
                >
                  <SidebarMenuButton
                    id={`settings-search-result-${item.id}`}
                    role="option"
                    aria-selected={index === activeResultIndex}
                    tabIndex={-1}
                    size="sm"
                    isActive={index === activeResultIndex}
                    className="h-auto min-h-10 max-md:min-h-11 pointer-coarse:min-h-11"
                    onMouseMove={() => {
                      setScrollActiveResult(false);
                      setActiveResultIndex(index);
                    }}
                    onPointerEnter={() => preloadSection(item.to)}
                    onClick={() => handleSearchResultClick(item)}
                  >
                    <PickerRowContent
                      className="items-start"
                      icon={<SettingsSectionIcon to={item.to} />}
                      title={
                        <span className="line-clamp-2 text-sm font-medium whitespace-normal text-sidebar-foreground max-md:text-base max-md:text-foreground">
                          {messages(item.title)}
                        </span>
                      }
                      description={
                        <span className="truncate text-xs text-sidebar-muted-foreground max-md:text-sm">
                          {messages(SETTINGS_SECTION_LABELS[item.to])}
                        </span>
                      }
                    />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          ) : null}
          <div
            hidden={isSearching}
            onKeyDown={handleSettingsSectionKeyDown}
            className="flex flex-col gap-2"
          >
            {navSections.map((group) => (
              <SettingsNavGroup
                key={group.heading}
                group={
                  hasTools
                    ? group
                    : { ...group, paths: group.paths.filter((path) => path !== "/settings/tools") }
                }
                activePath={activePath}
                narrow={narrow}
                preloadSection={preloadSection}
                onNavigate={handleSectionClick}
              />
            ))}
          </div>
          <div
            aria-hidden
            className="h-[max(1rem,env(safe-area-inset-bottom))] shrink-0 md:hidden"
          />
        </SidebarGroup>
      </SidebarContent>
    </nav>
  );
}

function SettingsNavGroup({
  group,
  activePath,
  narrow,
  preloadSection,
  onNavigate,
}: {
  group: (typeof SETTINGS_NAV_GROUPS)[number];
  activePath: string;
  narrow: boolean;
  preloadSection: (to: SettingsPath) => void;
  onNavigate: (to: SettingsPath, mcpMachine?: EnvironmentId) => void;
}) {
  const messages = useMessages();
  const headingId = useId();
  const current = group.paths.find(
    (path) => activePath === path || activePath.startsWith(`${path}/`),
  );
  const [expanded, setExpanded] = useState(true);
  const [lastSection, setLastSection] = useState(current);
  if (lastSection !== current) {
    setLastSection(current);
    if (current !== undefined) setExpanded(true);
  }
  const foldable = group.foldable === true;
  const open = narrow || expanded;
  const label = messages(group.heading);
  return (
    <div className="flex flex-col gap-1 max-md:border-t max-md:border-sidebar-border max-md:pt-2 max-md:first:border-t-0 max-md:first:pt-0">
      <h3
        id={headingId}
        className={cn(
          !foldable && "sr-only",
          foldable &&
            narrow &&
            "flex min-h-8 items-end px-2.5 pt-2 text-sm font-medium text-sidebar-muted-foreground",
        )}
      >
        {foldable && !narrow ? (
          <button
            type="button"
            aria-expanded={expanded}
            data-settings-section=""
            className="flex min-h-7 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 text-xs font-medium text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11"
            onClick={() => setExpanded(!expanded)}
          >
            {label}
            <ChevronRightIcon
              aria-hidden
              className={cn("size-3 shrink-0", expanded ? "rotate-90" : "rtl:rotate-180")}
            />
          </button>
        ) : (
          label
        )}
      </h3>
      {open ? (
        <div role="group" aria-labelledby={headingId}>
          <SidebarMenu size={narrow ? "flush" : "compact"}>
            {group.paths.map((to) => {
              const Icon = SETTINGS_SECTION_ICONS[to];
              const isActive = current === to;
              const renderButton = (description?: string) => (
                <SidebarMenuButton
                  aria-description={description}
                  data-settings-section={to}
                  aria-current={isActive ? "page" : undefined}
                  size={narrow ? "comfortable" : "compact"}
                  variant="navigation"
                  isActive={isActive}
                  onPointerEnter={() => preloadSection(to)}
                  onFocus={() => preloadSection(to)}
                  onClick={() => onNavigate(to)}
                >
                  <Icon />
                  <span
                    className={cn(
                      "truncate",
                      narrow
                        ? "text-base text-foreground group-has-[[data-mcp-warning]]/menu-item:me-11"
                        : "group-has-[[data-mcp-warning]]/menu-item:me-7",
                    )}
                  >
                    {messages(SETTINGS_SECTION_LABELS[to])}
                  </span>
                  {narrow ? (
                    <ChevronRightIcon aria-hidden className="ms-auto size-3.5 rtl:rotate-180" />
                  ) : null}
                </SidebarMenuButton>
              );
              return to === "/settings/tools" ? (
                <McpSettingsMenuItem key={to} narrow={narrow} onSelect={(id) => onNavigate(to, id)}>
                  {renderButton}
                </McpSettingsMenuItem>
              ) : (
                <SidebarMenuItem key={to}>{renderButton()}</SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </div>
      ) : null}
    </div>
  );
}

function McpSettingsMenuItem({
  children,
  narrow,
  onSelect,
}: {
  narrow: boolean;
  children: (description?: string) => ReactNode;
  onSelect: (id: EnvironmentId) => void;
}) {
  const gt = useGT();
  const issues = useAtomValue(mcpFailuresByEnvironmentAtom);

  const machines = issues.map(({ environmentId, label, failures }) => ({
    environmentId,
    label,
    count: new Set(
      failures.map(({ definedBy, projectId, name }) =>
        JSON.stringify([definedBy, projectId, name]),
      ),
    ).size,
  }));
  const count = machines.reduce((sum, machine) => sum + machine.count, 0);
  const message = gt`${plural(
    { count },
    {
      one: part`${{ count }} MCP server needs attention`,
      other: part`${{ count }} MCP servers need attention`,
    },
  )}`;
  const single = issues.length === 1 ? issues[0] : undefined;
  const server = count === 1 ? single?.failures[0] : undefined;
  const project = useProject(
    single && server?.projectId ? scopeProjectRef(single.environmentId, server.projectId) : null,
  );
  const heading = server ? `MCP · ${server.name}` : message;
  const reasons =
    single && server
      ? new Set(
          single.failures.map(({ provider, signIn }) =>
            signIn ? gt`${{ provider }} needs a sign-in` : gt`Failed to start in ${{ provider }}`,
          ),
        )
      : [];
  const location = single
    ? [single.label, project?.title ?? server?.projectId].filter(Boolean).join(" · ")
    : machines.map(({ label, count }) => `${label} (${count})`).join(" · ");
  const summary = [heading, ...reasons, location].join("\n");
  const tooltip = useSharedTooltip(
    {
      delay: 500,
      side: "right",
      className: "max-md:pointer-events-none",
      contentKey: summary,
      render: () => (
        <div className="grid gap-0.5 py-0.5 wrap-anywhere">
          <div className="flex items-center gap-1.5 font-medium">
            <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0 text-warning" />
            {heading}
          </div>
          <div className="text-muted-foreground">
            {[...reasons].map((reason) => (
              <div key={reason}>{reason}</div>
            ))}
            <div>{location}</div>
          </div>
        </div>
      ),
    },
    issues.length > 0,
  );
  if (!issues.length) return <SidebarMenuItem>{children()}</SidebarMenuItem>;
  const trigger = (
    <Button
      type="button"
      variant="ghost"
      size={narrow ? "icon-xl" : "icon-sm"}
      aria-label={message}
      aria-description={server ? summary : location}
      onClick={single ? () => onSelect(single.environmentId) : undefined}
    >
      <span aria-hidden className="size-2 rounded-full bg-warning" />
    </Button>
  );
  return (
    <SidebarMenuItem {...tooltip}>
      {children(summary)}
      <div
        data-mcp-warning=""
        className={cn("absolute inset-y-0 flex items-center", narrow ? "end-7" : "end-0")}
      >
        {single ? (
          trigger
        ) : (
          <Menu>
            <MenuTrigger render={trigger} />
            <MenuPopup align="end">
              <MenuGroup>
                <MenuGroupLabel>{message}</MenuGroupLabel>
                {machines.map(({ environmentId, label, count }) => (
                  <MenuItem
                    key={environmentId}
                    density={narrow ? "touch" : "default"}
                    onClick={() => onSelect(environmentId)}
                  >
                    <MenuItemLabel>{label}</MenuItemLabel>
                    <span className="ms-auto text-xs tabular-nums text-muted-foreground">
                      {count}
                    </span>
                  </MenuItem>
                ))}
              </MenuGroup>
            </MenuPopup>
          </Menu>
        )}
      </div>
    </SidebarMenuItem>
  );
}
