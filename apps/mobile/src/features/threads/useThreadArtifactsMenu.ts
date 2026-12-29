import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { ArtifactVersion } from "@supaterm/client-runtime/state/threadArtifacts";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { htmlRenderFileName } from "@supaterm/shared/htmlRender";
import { useGT } from "gt-react-native";
import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadArtifactsAtom } from "../../state/threadArtifacts";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { fileRoutePathSegments } from "../files/filePath";

export function useOpenArtifact(ref: ScopedThreadRef | null) {
  const navigation = useNavigation();
  return (version: ArtifactVersion) => {
    if (!ref) return;
    const target = {
      environmentId: String(version.environmentId),
      threadId: String(
        version.environmentId === ref.environmentId ? ref.threadId : version.threadId,
      ),
    };
    if (version.kind === "file")
      navigation.navigate("ThreadFile", { ...target, path: fileRoutePathSegments(version.path) });
    else
      navigation.navigate("ThreadAttachment", {
        ...target,
        attachmentId: version.attachmentId,
        name: htmlRenderFileName(version.title),
        mimeType: "text/html",
        sizeBytes: "0",
        htmlRender: "1",
      });
  };
}

export function useThreadArtifactsMenu(ref: ScopedThreadRef | null): AppBarMenu | null {
  const gt = useGT();
  const navigation = useNavigation();
  const open = useOpenArtifact(ref);
  const retryEnvironment = useRetryEnvironment();
  const { groups, failures } = useAtomValue(threadArtifactsAtom(ref));
  if (!ref || (!groups.length && !failures.length)) return null;
  const items = groups.slice(0, 5).map(({ key, title, latest, versions }): AppBarMenuItem =>
    versions.length === 1
      ? {
          id: key,
          title,
          ...(latest.kind === "file" ? { subtitle: latest.path } : {}),
          onPress: () => open(latest),
        }
      : {
          id: key,
          title,
          items: versions.map((v, i) => ({
            id: v.itemId,
            title: i === 0 ? title : `v${versions.length - i}`,
            subtitle: new Date(v.updatedAt).toLocaleString(),
            onPress: () => open(v),
          })),
        },
  );
  items.push({
    id: "artifact-gallery",
    title: gt`Show all`,
    icon: "square.grid.2x2",
    onPress: () =>
      navigation.navigate("ThreadArtifacts", {
        environmentId: ref.environmentId,
        threadId: ref.threadId,
      }),
  });
  for (const f of failures)
    items.push({
      id: f.key,
      disabled: !f.canRetry,
      title: f.canRetry ? gt`Retry` : gt`Could not load artifacts`,
      ...(f.label || f.canRetry ? { subtitle: f.label || gt`Could not load artifacts` } : {}),
      onPress: () =>
        f.atom ? appAtomRegistry.refresh(f.atom) : void retryEnvironment(f.environmentId),
    });
  return { title: `${gt`Artifacts`} (${groups.length})`, icon: "doc.on.doc", items };
}
