import { ResizableDetails, ThreadDetailsPresence } from "./ThreadDetailsMotion";
import { useAtomValue } from "@effect/atom-react";
import {
  artifactFileExtension,
  filterArtifactGroups,
  type ArtifactGroup,
  type ArtifactVersion,
} from "@supaterm/client-runtime/state/threadArtifacts";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileTextIcon,
  HistoryIcon,
  LayersIcon,
  LayoutGridIcon,
  MenuIcon,
  SearchIcon,
  XIcon,
} from "@supaterm/icons";
import { htmlRenderFileName } from "@supaterm/shared/htmlRender";
import { useGT } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { useTheme } from "../../hooks/useTheme";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { usePaneThreadNavigation } from "../../chatPanes/paneScope";
import { EASE_DRAWER, prefersReducedMotion } from "../../lib/motion";
import { observeIntersection } from "../../lib/observeIntersection";
import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { environmentCatalog } from "../../connection/catalog";
import { useAtomCommand } from "../../state/use-atom-command";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { artifactThumbnailAtom, threadArtifactsAtom } from "../../state/threadArtifacts";
import { ThreadDetailsControl, ThreadDetailsMoreButton } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
} from "./threadDetailsPanelStyles";

function RenderThumbnail({ item }: { item: Extract<ArtifactVersion, { kind: "render" }> }) {
  const image = useAtomValue(artifactThumbnailAtom(item));
  return image ? (
    <img alt="" className="size-full object-cover object-top" src={image} />
  ) : (
    <LayersIcon className="size-7 max-h-full max-w-full text-muted-foreground" />
  );
}

type GalleryView = "grid" | "list";

function ArtifactPreview({
  latest,
  view,
  theme,
}: {
  latest: ArtifactVersion;
  view: GalleryView | "compact";
  theme: "light" | "dark";
}) {
  const [near, setNear] = useState(false);
  return (
    <span
      className={cn(
        "flex shrink-0 flex-col items-center justify-center gap-2 overflow-hidden",
        view === "compact" && "-mx-0.5 h-4 w-4.5 rounded-xs",
        view === "list" && "h-8 w-11 rounded-md bg-muted/50",
        view === "grid" &&
          "aspect-[3/2] rounded-xl border border-border/70 bg-muted/40 transition-colors group-hover:border-foreground/30",
      )}
      ref={(node) => {
        if (!node || latest.kind !== "render") return;
        return observeIntersection(node, (entry) => setNear(entry.isIntersecting), {
          rootMargin: "120px",
        });
      }}
    >
      {latest.kind === "render" ? (
        near && <RenderThumbnail key={latest.attachmentId} item={latest} />
      ) : (
        <>
          <PierreEntryIcon
            kind="file"
            pathValue={latest.path}
            theme={theme}
            className={view === "grid" ? "size-9" : "size-5"}
          />
          {view === "grid" && (
            <span className="font-mono text-2xs tracking-wide text-muted-foreground">
              {artifactFileExtension(latest.path)}
            </span>
          )}
        </>
      )}
    </span>
  );
}

function ArtifactRow({
  view = "compact",
  theme,
  group,
  onOpen,
}: {
  view?: GalleryView | "compact";
  theme: "light" | "dark";
  group: ArtifactGroup;
  onOpen: (version: ArtifactVersion) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { title, latest, versions } = group;
  const open = () => onOpen(latest);
  const hint = latest.kind === "file" ? latest.path : title;
  const grid = view === "grid";
  return (
    <div className="min-w-0">
      <div className={grid ? "relative" : "flex items-center"}>
        {view === "compact" ? (
          <ThreadDetailsControl className="min-w-0 flex-1" title={hint} onClick={open}>
            {latest.kind === "render" ? (
              <ArtifactPreview view={view} latest={latest} theme={theme} />
            ) : (
              <FileTextIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            )}
            <span className="truncate">{title}</span>
          </ThreadDetailsControl>
        ) : (
          <SharedTooltipTrigger
            label={hint}
            render={
              <button
                type="button"
                className={cn(
                  "group flex min-w-0 cursor-pointer text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  grid
                    ? "w-full flex-col gap-1.5 rounded-xl"
                    : "flex-1 items-center gap-3 rounded-lg px-2 py-2 hover:bg-muted/50",
                )}
                onClick={open}
                aria-label={title}
                aria-description={latest.kind === "file" ? latest.path : undefined}
              />
            }
          >
            <ArtifactPreview latest={latest} view={view} theme={theme} />
            <span
              className={cn(
                "min-w-0 text-sm",
                grid ? "px-1 pb-1" : "flex-1",
                grid && versions.length > 1 && "pe-8",
              )}
            >
              <span className={grid ? "line-clamp-2 wrap-anywhere" : "block truncate"}>
                {title}
              </span>
              {!grid && latest.kind === "file" && (
                <span className="block truncate text-xs text-muted-foreground" dir="rtl">
                  <bdi>{latest.path}</bdi>
                </span>
              )}
            </span>
            {!grid && (
              <time
                dateTime={latest.updatedAt}
                className="hidden shrink-0 text-xs tabular-nums text-muted-foreground @sm:block"
              >
                {new Date(latest.updatedAt).toLocaleDateString()}
              </time>
            )}
          </SharedTooltipTrigger>
        )}
        {versions.length > 1 && (
          <ThreadDetailsControl
            part="icon"
            className={grid ? "absolute end-0 bottom-0" : ""}
            aria-label={gt`Versions`}
            title={gt`Versions`}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <HistoryIcon />
          </ThreadDetailsControl>
        )}
      </div>
      {expanded &&
        versions.slice(1).map((v, i) => (
          <ThreadDetailsControl key={v.itemId} tone="muted" onClick={() => onOpen(v)}>
            <span className="pl-6">v{versions.length - i - 1}</span>
            <span className="truncate">{new Date(v.updatedAt).toLocaleString()}</span>
          </ThreadDetailsControl>
        ))}
    </div>
  );
}

function useThreadArtifacts(threadRef: ScopedThreadRef) {
  const { groups, failures, loadedSources } = useAtomValue(threadArtifactsAtom(threadRef));
  const retryEnvironment = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const gt = useGT();
  const navigate = usePaneThreadNavigation();
  const open = (version: ArtifactVersion) => {
    const ref =
      version.environmentId === threadRef.environmentId
        ? threadRef
        : { environmentId: version.environmentId, threadId: version.threadId };
    if (ref !== threadRef) void navigate({ kind: "server", threadRef: ref });
    const panel = useRightPanelStore.getState();
    if (version.kind === "file") panel.openFile(ref, version.path);
    else
      panel.openAttachment(ref, {
        type: "file",
        id: version.attachmentId,
        name: htmlRenderFileName(version.title),
        mimeType: "text/html",
        sizeBytes: 0,
        htmlRender: true,
      });
  };
  const errors = failures.map((f) => (
    <ThreadDetailsControl
      key={f.key}
      disabled={!f.canRetry}
      title={gt`Could not load artifacts`}
      onClick={() =>
        f.atom ? appAtomRegistry.refresh(f.atom) : void retryEnvironment(f.environmentId)
      }
    >
      <span className="truncate">{f.label || gt`Could not load artifacts`}</span>
      {f.canRetry && <span className="ml-auto">{gt`Retry`}</span>}
    </ThreadDetailsControl>
  ));
  return { groups, errors, open, loadedSources };
}

export function ThreadArtifactGallery({ threadRef }: { threadRef: ScopedThreadRef }) {
  const { groups, errors, open } = useThreadArtifacts(threadRef);
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const [view, setView] = useState<GalleryView>("grid");
  const [search, setSearch] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const results = filterArtifactGroups(groups, search);
  if (!groups.length && !errors.length)
    return <div className="m-auto p-6 text-sm text-muted-foreground">{gt`No artifacts yet`}</div>;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 px-4 py-3">
        <InputGroup variant="subtle" className="h-8 min-w-0 max-w-sm flex-1">
          <InputGroupAddon>
            <SearchIcon aria-hidden className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            ref={input}
            role="searchbox"
            size="sm"
            placeholder={gt`Search artifacts`}
            aria-label={gt`Search artifacts`}
            spellCheck={false}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !search || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              setSearch("");
            }}
          />
          {search && (
            <InputGroupAddon align="inline-end">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Clear search`}
                onClick={() => {
                  setSearch("");
                  input.current?.focus();
                }}
              >
                <XIcon />
              </Button>
            </InputGroupAddon>
          )}
        </InputGroup>
        <div className="ms-auto">
          <ToggleGroup
            aria-label={gt`Artifacts`}
            value={[view]}
            onValueChange={([next]) => {
              if (next === "grid" || next === "list") setView(next);
            }}
          >
            <SharedTooltipTrigger
              label={gt`Grid view`}
              render={<Toggle value="grid" aria-label={gt`Grid view`} />}
            >
              <LayoutGridIcon />
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              label={gt`List view`}
              render={<Toggle value="list" aria-label={gt`List view`} />}
            >
              <MenuIcon />
            </SharedTooltipTrigger>
          </ToggleGroup>
        </div>
      </div>
      <div className="@container min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {!results.length && !!groups.length && (
          <div
            role="status"
            className="p-6 text-center text-sm text-muted-foreground"
          >{gt`No results found.`}</div>
        )}
        <div
          className={
            view === "grid"
              ? "grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] items-start gap-4"
              : "divide-y divide-border/60"
          }
        >
          {results.map((group) => (
            <ArtifactRow
              view={view}
              theme={resolvedTheme}
              key={group.key}
              group={group}
              onOpen={open}
            />
          ))}
        </div>
        {errors}
      </div>
    </div>
  );
}

const COMPACT_ROW_LIMIT = 5;

export function ThreadArtifacts({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const { groups, errors, open, loadedSources } = useThreadArtifacts(threadRef);
  const { resolvedTheme } = useTheme();
  const [expanded, setExpanded] = useState(true);
  const [more, setMore] = useState(false);
  const visible = more ? groups : groups.slice(0, COMPACT_ROW_LIMIT);
  const list = useRef<HTMLDivElement>(null);
  const known = useRef<{ sources: ReadonlySet<string>; keys: Set<string> } | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Start the entrance on newly committed rows before the browser paints.
  useLayoutEffect(() => {
    const previous = known.current;
    known.current = { sources: loadedSources, keys: new Set(groups.map((group) => group.key)) };
    if (!previous || !list.current || prefersReducedMotion()) return;
    for (const [index, group] of visible.entries()) {
      if (previous.sources.has(group.latest.sourceKey) && !previous.keys.has(group.key)) {
        list.current.children[index]?.animate(
          { opacity: [0, 1], transform: ["translateY(-4px)", "none"] },
          { duration: 180, easing: EASE_DRAWER },
        );
      }
    }
  }, [groups, loadedSources, visible]);
  if (!groups.length && !errors.length) return <ThreadDetailsPresence />;
  const section = (
    <ThreadDetailsSection
      headingId="thread-details-artifacts-heading"
      title={gt`Artifacts`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="relative flex items-center">
        <ThreadDetailsControl aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <LayersIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className="truncate">{gt`Artifacts`}</span>
          <span className="me-10 tabular-nums text-muted-foreground pointer-coarse:me-20">
            {groups.length}
          </span>
          <span className="absolute -end-px grid w-6 place-items-center pointer-coarse:w-11">
            {expanded ? (
              <ChevronDownIcon className={THREAD_DETAILS_PANEL_CHEVRON_CLASS} />
            ) : (
              <ChevronRightIcon className={THREAD_DETAILS_PANEL_CHEVRON_CLASS} />
            )}
          </span>
        </ThreadDetailsControl>
        <ThreadDetailsControl
          part="icon"
          tone="muted"
          className="absolute end-6 pointer-coarse:end-11"
          title={gt`Open in side panel`}
          aria-label={gt`Open in side panel`}
          onClick={() => useRightPanelStore.getState().open(threadRef, "artifacts")}
        >
          <LayoutGridIcon className="size-3.5" />
        </ThreadDetailsControl>
      </div>

      <ResizableDetails>
        {expanded ? (
          <div ref={list} data-thread-details-artifact-list>
            {visible.map((group) => (
              <ArtifactRow theme={resolvedTheme} key={group.key} group={group} onOpen={open} />
            ))}
            {groups.length > COMPACT_ROW_LIMIT && (
              <ThreadDetailsMoreButton
                expanded={more}
                remaining={groups.length - COMPACT_ROW_LIMIT}
                onToggle={() => setMore(!more)}
              />
            )}
            {errors}
          </div>
        ) : null}
      </ResizableDetails>
    </ThreadDetailsSection>
  );
  return <ThreadDetailsPresence>{section}</ThreadDetailsPresence>;
}
