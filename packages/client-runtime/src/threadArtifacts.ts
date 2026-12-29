import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ThreadArtifact } from "@supaterm/contracts/orchestrationV2";

export type ArtifactVersion = Exclude<ThreadArtifact, { kind: "remote" }> & {
  readonly environmentId: EnvironmentId;
};
export interface ArtifactGroup {
  readonly key: string;
  readonly title: string;
  readonly latest: ArtifactVersion;
  readonly versions: ReadonlyArray<ArtifactVersion>;
}

function newestFirst(a: ArtifactVersion, b: ArtifactVersion) {
  return (
    b.updatedAt.localeCompare(a.updatedAt) ||
    b.itemId.localeCompare(a.itemId) ||
    (a.kind === "file" ? a.path : a.attachmentId).localeCompare(
      b.kind === "file" ? b.path : b.attachmentId,
    )
  );
}

export function groupThreadArtifacts(items: ArtifactVersion[]): ArtifactGroup[] {
  const groups = new Map<string, ArtifactVersion[]>();
  const seen = new Set<string>();
  for (const item of items.sort(newestFirst)) {
    const { environmentId, threadId } = item;
    const key =
      item.kind === "file"
        ? JSON.stringify([environmentId, item.path])
        : JSON.stringify([environmentId, threadId, item.title.trim().toLowerCase()]);
    const version =
      item.kind === "file" ? key : JSON.stringify([environmentId, threadId, item.attachmentId]);
    if (seen.has(version)) continue;
    seen.add(version);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return Array.from(groups, ([key, versions]) => {
    const latest = versions[0]!;
    const title =
      latest.kind === "render"
        ? latest.title.trim()
        : latest.path.split(/[\\/]/).at(-1) || latest.path;
    return { key, title, latest, versions };
  });
}
