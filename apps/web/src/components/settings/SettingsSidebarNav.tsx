import { useEffect, useId, useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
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
  PuzzleIcon,
  SearchIcon,
  ServerIcon,
  ChevronRightIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  WrenchIcon,
  XIcon,
} from "@supaterm/icons";
import { resolveEventKeys } from "@supaterm/shared/keybindings";
import { useLocation, useNavigate } from "@tanstack/react-router";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { PickerRowContent } from "../ui/picker-row-content";
import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarInput,
  useSidebar,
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
import { T, useGT, useMessages } from "gt-react";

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
  "/settings/threads": MessagesSquareIcon,
  "/settings/skills": PuzzleIcon,
  "/settings/voice": MicIcon,
  "/settings/browser": GlobeIcon,
  "/settings/devices": SmartphoneIcon,
  "/settings/source-control": GitBranchIcon,
  "/settings/worktrees": FolderTreeIcon,
  "/settings/connections": ServerIcon,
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

const SETTINGS_NAV_SECTIONS_WITHOUT_SECRETS = SETTINGS_NAV_SECTIONS.map((group) => ({
  ...group,
  paths: group.paths.filter((path) => path !== "/settings/secrets"),
}));

function scrollResultIntoView(row: HTMLElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

function SettingsSectionIcon({ to }: { to: SettingsPath }) {
  const Icon = SETTINGS_SECTION_ICONS[to];
  return <Icon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />;
}

export function SettingsSidebarNav({ pathname }: { pathname: string }) {
  const gt = useGT();
  const messages = useMessages();
  const navArea = workspaceAreaProps("settings-nav", 0, gt`Settings sections`);
  const navigate = useNavigate();
  const { isMobile } = useSidebar();
  const navRowSize = isMobile ? "default" : "compact";
  const preloadSection = useSettingsSectionPrefetch();
  const currentHash = useLocation({ select: (location) => location.hash });
  const activePath = SETTINGS_DETAIL_PAGE_PARENTS[pathname] ?? pathname;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const compactSearchButtonRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  // Below md the nav is an icon rail; searching expands it over the page.
  const [compactSearchOpen, setCompactSearchOpen] = useState(false);
  const isNarrow = useMediaQuery("(width < 48rem)");
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const [scrollActiveResult, setScrollActiveResult] = useState(true);
  const searchableItems = useAvailableSettingsSearchItems();
  const navSections = useHasSecretProvidersEnvironment()
    ? SETTINGS_NAV_SECTIONS
    : SETTINGS_NAV_SECTIONS_WITHOUT_SECRETS;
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
      setCompactSearchOpen(true);
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- focuses the search input DOM node after the compact search opens
  useEffect(() => {
    if (compactSearchOpen) searchInputRef.current?.focus();
  }, [compactSearchOpen]);

  const handleSectionClick = (to: SettingsPath) => {
    setCompactSearchOpen(false);
    void navigate({
      to,
      hash: "",
      replace: true,
      hashScrollIntoView: false,
    });
  };

  const clearSearch = () => {
    setQuery("");
    setScrollActiveResult(true);
    setActiveResultIndex(0);
  };
  // The narrow nav collapses to an icon strip with no room for results.
  if (isNarrow && isSearching && !compactSearchOpen) clearSearch();
  const handleSearchResultClick = (item: SettingsSearchItem) => {
    setCompactSearchOpen(false);
    const targetId = item.targetId ?? item.id;
    revealSettingsSearchTarget(targetId);
    if (pathname === item.to && currentHash.replace(/^#/, "") === targetId) {
      scrollToSettingsTarget(targetId);
      return;
    }
    void navigate({
      to: item.to,
      hash: targetId,
      replace: true,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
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
    if (!compactSearchOpen || isSearching || !window.matchMedia("(width < 48rem)").matches) return;
    event.preventDefault();
    event.stopPropagation();
    flushSync(() => setCompactSearchOpen(false));
    if (event.target === searchInputRef.current) compactSearchButtonRef.current?.focus();
  };

  return (
    <nav
      {...navArea}
      role="navigation"
      onKeyDown={handleNavKeyDown}
      onBlur={(event) => {
        if (!isSearching && !event.currentTarget.contains(event.relatedTarget)) {
          setCompactSearchOpen(false);
        }
      }}
      // Safari and macOS Firefox do not focus clicked buttons, so a blur would collapse the
      // overlay before the click lands; keep focus on the search input instead.
      onMouseDown={(event) => {
        if (compactSearchOpen && event.target !== searchInputRef.current) event.preventDefault();
      }}
      onClick={(event) => {
        if (
          !isSearching &&
          event.target instanceof Element &&
          !event.target.closest("button, input")
        ) {
          setCompactSearchOpen(false);
        }
      }}
      className={cn(
        "flex w-56 shrink-0 flex-col border-e bg-sidebar text-sidebar-foreground max-md:w-14",
        compactSearchOpen &&
          "max-md:absolute max-md:inset-y-0 max-md:start-0 max-md:z-10 max-md:w-full",
      )}
    >
      <SidebarContent
        fixedHeader={
          <div className="p-2">
            <div
              className={cn(
                "flex h-8 items-center gap-2 rounded-lg border border-sidebar-border bg-background/80 px-2 text-sm text-sidebar-muted-foreground focus-within:border-ring focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring/20",
                !compactSearchOpen && "max-md:hidden",
              )}
            >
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
                onFocus={() => setCompactSearchOpen(true)}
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
                  size="icon-micro"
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
              ) : (
                <Kbd>/</Kbd>
              )}
            </div>
            {compactSearchOpen ? null : (
              <SidebarMenu className="md:hidden">
                <SidebarMenuItem>
                  <SidebarMenuButton
                    ref={compactSearchButtonRef}
                    aria-label={gt`Search settings`}
                    onClick={() => setCompactSearchOpen(true)}
                  >
                    <SearchIcon />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            )}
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
                    className="h-auto min-h-10"
                    onMouseMove={() => {
                      setScrollActiveResult(false);
                      setActiveResultIndex(index);
                    }}
                    onPointerEnter={() => preloadSection(item.to)}
                    onClick={() => handleSearchResultClick(item)}
                  >
                    <PickerRowContent
                      icon={<SettingsSectionIcon to={item.to} />}
                      title={
                        <span className="truncate text-sm font-medium text-sidebar-foreground">
                          {messages(item.title)}
                        </span>
                      }
                      description={
                        <span className="truncate text-xs text-sidebar-muted-foreground">
                          {messages(SETTINGS_SECTION_LABELS[item.to])}
                        </span>
                      }
                    />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          ) : (
            <div onKeyDown={handleSettingsSectionKeyDown} className="flex flex-col gap-2">
              {navSections.map((group) => (
                <SettingsNavGroup
                  key={group.heading}
                  group={group}
                  activePath={activePath}
                  compact={isNarrow && !compactSearchOpen}
                  rowSize={navRowSize}
                  preloadSection={preloadSection}
                  onNavigate={handleSectionClick}
                />
              ))}
            </div>
          )}
        </SidebarGroup>
      </SidebarContent>
    </nav>
  );
}

function SettingsNavGroup({
  group,
  activePath,
  compact,
  rowSize,
  preloadSection,
  onNavigate,
}: {
  group: (typeof SETTINGS_NAV_GROUPS)[number];
  activePath: string;
  compact: boolean;
  rowSize: "default" | "compact";
  preloadSection: (to: SettingsPath) => void;
  onNavigate: (to: SettingsPath) => void;
}) {
  const messages = useMessages();
  const headingId = useId();
  const current = group.paths.find(
    (path) => activePath === path || activePath.startsWith(`${path}/`),
  );
  const [expanded, setExpanded] = useState(group.defaultExpanded || current !== undefined);
  const [lastSection, setLastSection] = useState(current);
  if (lastSection !== current) {
    setLastSection(current);
    if (current !== undefined) setExpanded(true);
  }
  const foldable = group.defaultExpanded !== undefined && !compact;
  const label = messages(group.heading);
  return (
    <div className="flex flex-col gap-1 max-md:border-t max-md:border-sidebar-border max-md:pt-2 max-md:first:border-t-0 max-md:first:pt-0">
      <h3 id={headingId} className={cn(!foldable && "sr-only")}>
        {foldable ? (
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
              className={cn("size-3 shrink-0", expanded && "rotate-90")}
            />
          </button>
        ) : (
          label
        )}
      </h3>
      {!foldable || expanded ? (
        <div role="group" aria-labelledby={headingId}>
          <SidebarMenu size={rowSize}>
            {group.paths.map((to) => {
              const Icon = SETTINGS_SECTION_ICONS[to];
              const isActive = current === to;
              return (
                <SidebarMenuItem key={to}>
                  <SidebarMenuButton
                    data-settings-section={to}
                    aria-current={isActive ? "page" : undefined}
                    size={rowSize}
                    variant="navigation"
                    isActive={isActive}
                    onPointerEnter={() => preloadSection(to)}
                    onFocus={() => preloadSection(to)}
                    onClick={() => onNavigate(to)}
                  >
                    <Icon />
                    <span className={cn("truncate", compact && "sr-only")}>
                      {messages(SETTINGS_SECTION_LABELS[to])}
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </div>
      ) : null}
    </div>
  );
}
