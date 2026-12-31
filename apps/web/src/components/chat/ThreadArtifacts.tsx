import { useAtomValue } from "@effect/atom-react";
import type {
  ArtifactGroup,
  ArtifactVersion,
} from "@supaterm/client-runtime/state/threadArtifacts";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileTextIcon,
  HistoryIcon,
  LayersIcon,
  LayoutGridIcon,
} from "@supaterm/icons";
import { htmlRenderFileName } from "@supaterm/shared/htmlRender";
import { useGT } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";
import { usePaneThreadNavigation } from "../../chatPanes/paneScope";
import { EASE_DRAWER, prefersReducedMotion } from "../../lib/motion";
import { observeIntersection } from "../../lib/observeIntersection";
import { useRightPanelStore } from "../../rightPanelStore";
import { environmentCatalog } from "../../connection/catalog";
import { useAtomCommand } from "../../state/use-atom-command";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { artifactThumbnailAtom, threadArtifactsAtom } from "../../state/threadArtifacts";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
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
    <LayersIcon className="size-7 text-muted-foreground" />
  );
}

function ArtifactPreview({ latest }: { latest: ArtifactVersion }) {
  const [near, setNear] = useState(false);
  return (
    <span
      className="flex aspect-[3/2] items-center justify-center overflow-hidden rounded-xl border border-border/70 bg-muted/40 group-hover:border-foreground/30"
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
        <FileTextIcon className="size-9 text-muted-foreground" />
      )}
    </span>
  );
}

function ArtifactRow({
  gallery = false,
  group,
  onOpen,
}: {
  gallery?: boolean;
  group: ArtifactGroup;
  onOpen: (version: ArtifactVersion) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { title, latest, versions } = group;
  const open = () => onOpen(latest);
  const hint = latest.kind === "file" ? latest.path : title;
  return (
    <div className="min-w-0">
      <div className={gallery ? "relative" : "flex items-center"}>
        {gallery ? (
          <button
            type="button"
            className="group block w-full cursor-pointer rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={open}
            aria-label={title}
            {...(latest.kind === "file" && { "aria-description": latest.path })}
          >
            <ArtifactPreview latest={latest} />
            <span
              className={
                versions.length > 1
                  ? "block truncate py-1 pr-8 pl-1 text-sm"
                  : "block truncate px-1 py-1 text-sm"
              }
            >
              {title}
            </span>
          </button>
        ) : (
          <ThreadDetailsControl className="min-w-0 flex-1" title={hint} onClick={open}>
            <FileTextIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className="truncate">{title}</span>
          </ThreadDetailsControl>
        )}
        {versions.length > 1 && (
          <ThreadDetailsControl
            part="icon"
            className={gallery ? "absolute right-0 bottom-0" : ""}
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
  const { groups, failures, loaded } = useAtomValue(threadArtifactsAtom(threadRef));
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
  return { groups, errors, open, loaded };
}

export function ThreadArtifactGallery({ threadRef }: { threadRef: ScopedThreadRef }) {
  const { groups, errors, open } = useThreadArtifacts(threadRef);
  const gt = useGT();
  if (!groups.length && !errors.length)
    return <div className="m-auto p-6 text-sm text-muted-foreground">{gt`No artifacts yet`}</div>;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] items-start gap-x-4 gap-y-3">
        {groups.map((group) => (
          <ArtifactRow gallery key={group.key} group={group} onOpen={open} />
        ))}
      </div>
      {errors}
    </div>
  );
}

export function ThreadArtifacts({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const { groups, errors, open, loaded } = useThreadArtifacts(threadRef);
  const [expanded, setExpanded] = useState(true);
  const [more, setMore] = useState(false);
  const visible = more ? groups : groups.slice(0, 5);
  const list = useRef<HTMLDivElement>(null);
  const known = useRef<Set<string> | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Start the entrance on newly committed rows before the browser paints.
  useLayoutEffect(() => {
    const previous = known.current;
    known.current = loaded ? new Set(groups.map((group) => group.key)) : null;
    if (!loaded || !previous || !list.current || prefersReducedMotion()) return;
    for (const [index, group] of visible.entries()) {
      if (!previous.has(group.key)) {
        list.current.children[index]?.animate(
          { opacity: [0, 1], transform: ["translateY(-4px)", "none"] },
          { duration: 180, easing: EASE_DRAWER },
        );
      }
    }
  }, [groups, loaded, visible]);
  if (!groups.length && !errors.length) return null;
  return (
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

      {expanded && (
        <div ref={list}>
          {visible.map((group) => (
            <ArtifactRow key={group.key} group={group} onOpen={open} />
          ))}
          {groups.length > 5 && (
            <ThreadDetailsControl tone="muted" onClick={() => setMore(!more)}>
              {more ? gt`Show less` : gt`Show more`}
            </ThreadDetailsControl>
          )}
          {errors}
        </div>
      )}
    </ThreadDetailsSection>
  );
}
