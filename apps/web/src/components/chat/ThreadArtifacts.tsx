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
import { useState } from "react";
import { usePaneThreadNavigation } from "../../chatPanes/paneScope";
import { observeIntersection } from "../../lib/observeIntersection";
import { useRightPanelStore } from "../../rightPanelStore";
import { environmentCatalog } from "../../connection/catalog";
import { useAtomCommand } from "../../state/use-atom-command";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { artifactThumbnailAtom, threadArtifactsAtom } from "../../state/threadArtifacts";
import { ThreadDetailsControl } from "./ThreadDetailsControl";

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
            <FileTextIcon className="text-muted-foreground" />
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
  const { groups, failures } = useAtomValue(threadArtifactsAtom(threadRef));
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
  return { groups, errors, open };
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
  const { groups, errors, open } = useThreadArtifacts(threadRef);
  const [expanded, setExpanded] = useState(false);
  const [more, setMore] = useState(false);
  if (!groups.length && !errors.length) return null;
  return (
    <>
      <div className="flex items-center">
        <ThreadDetailsControl
          className="min-w-0 flex-1"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <LayersIcon className="text-muted-foreground" />
          <span className="flex-1">{gt`Artifacts`}</span>
          <span className="tabular-nums text-muted-foreground">{groups.length}</span>
          {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </ThreadDetailsControl>
        <ThreadDetailsControl
          part="icon"
          title={gt`Open in side panel`}
          aria-label={gt`Open in side panel`}
          onClick={() => useRightPanelStore.getState().open(threadRef, "artifacts")}
        >
          <LayoutGridIcon />
        </ThreadDetailsControl>
      </div>

      {expanded && (
        <>
          {(more ? groups : groups.slice(0, 5)).map((group) => (
            <ArtifactRow key={group.key} group={group} onOpen={open} />
          ))}
          {groups.length > 5 && (
            <ThreadDetailsControl tone="muted" onClick={() => setMore(!more)}>
              {more ? gt`Show less` : gt`Show more`}
            </ThreadDetailsControl>
          )}
          {errors}
        </>
      )}
    </>
  );
}
