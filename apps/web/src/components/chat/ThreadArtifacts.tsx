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
} from "@supaterm/icons";
import { htmlRenderFileName } from "@supaterm/shared/htmlRender";
import { useGT } from "gt-react";
import { useState } from "react";
import { usePaneThreadNavigation } from "../../chatPanes/paneScope";
import { useRightPanelStore } from "../../rightPanelStore";
import { environmentCatalog } from "../../connection/catalog";
import { useAtomCommand } from "../../state/use-atom-command";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { threadArtifactsAtom } from "../../state/threadArtifacts";
import { ThreadDetailsControl } from "./ThreadDetailsControl";

function ArtifactRow({
  group,
  onOpen,
}: {
  group: ArtifactGroup;
  onOpen: (version: ArtifactVersion) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { title, latest, versions } = group;
  return (
    <>
      <div className="flex items-center">
        <ThreadDetailsControl
          className="min-w-0 flex-1"
          title={latest.kind === "file" ? latest.path : title}
          onClick={() => onOpen(latest)}
        >
          <FileTextIcon className="text-muted-foreground" />
          <span className="truncate">{title}</span>
        </ThreadDetailsControl>
        {versions.length > 1 && (
          <ThreadDetailsControl
            part="icon"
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
    </>
  );
}

export function ThreadArtifacts({ threadRef }: { threadRef: ScopedThreadRef }) {
  const { groups, failures } = useAtomValue(threadArtifactsAtom(threadRef));
  const retryEnvironment = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [more, setMore] = useState(false);
  if (!groups.length && !failures.length) return null;
  return (
    <>
      <ThreadDetailsControl aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <LayersIcon className="text-muted-foreground" />
        <span className="flex-1">{gt`Artifacts`}</span>
        <span className="tabular-nums text-muted-foreground">{groups.length}</span>
        {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
      </ThreadDetailsControl>
      {expanded && (
        <ArtifactRows threadRef={threadRef} groups={more ? groups : groups.slice(0, 5)} />
      )}
      {expanded && groups.length > 5 && (
        <ThreadDetailsControl tone="muted" onClick={() => setMore(!more)}>
          {more ? gt`Show less` : gt`Show more`}
        </ThreadDetailsControl>
      )}
      {expanded &&
        failures.map((f) => (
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
        ))}
    </>
  );
}

function ArtifactRows({
  threadRef,
  groups,
}: {
  threadRef: ScopedThreadRef;
  groups: ReadonlyArray<ArtifactGroup>;
}) {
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
  return groups.map((group) => <ArtifactRow key={group.key} group={group} onOpen={open} />);
}
