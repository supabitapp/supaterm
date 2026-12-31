import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ThreadArtifact } from "@supaterm/contracts/orchestrationV2";

export type ArtifactVersion = Exclude<ThreadArtifact, { kind: "remote" }> & {
  readonly environmentId: EnvironmentId;
  readonly sourceKey: string;
};
export interface ArtifactGroup {
  readonly key: string;
  readonly title: string;
  readonly latest: ArtifactVersion;
  readonly versions: ReadonlyArray<ArtifactVersion>;
}

export function artifactFileExtension(path: string) {
  return path.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase();
}

export function filterArtifactGroups(groups: ArtifactGroup[], search: string) {
  const query = search.trim().toLowerCase();
  if (!query) return groups;
  return groups.filter(
    ({ title, latest }) =>
      title.toLowerCase().includes(query) ||
      (latest.kind === "file" && latest.path.toLowerCase().includes(query)),
  );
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

export function groupThreadArtifacts(
  items: ArtifactVersion[],
  ownerTitle: (item: ArtifactVersion) => string | undefined = () => undefined,
): ArtifactGroup[] {
  const groups = new Map<string, ArtifactVersion[]>();
  const titles = new Map<string, number>();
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
    else {
      groups.set(key, [item]);
      if (item.kind === "render") {
        const name = item.title.trim().toLowerCase();
        titles.set(name, (titles.get(name) ?? 0) + 1);
      }
    }
  }
  return Array.from(groups, ([key, versions]) => {
    const latest = versions[0]!;
    const title =
      latest.kind === "render"
        ? latest.title.trim()
        : latest.path.split(/[\\/]/).at(-1) || latest.path;
    if (latest.kind === "render" && (titles.get(title.toLowerCase()) ?? 0) > 1) {
      const owner = ownerTitle(latest) || latest.threadId.slice(-8);
      return { key, title: `${title} · ${owner}`, latest, versions };
    }
    return { key, title, latest, versions };
  });
}
