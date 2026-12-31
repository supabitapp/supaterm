import { use } from "react";
import { useGT } from "gt-react";
import {
  resolveViewedImageAsset,
  workGroupImageKey,
  type WorkGroupImage,
} from "@supaterm/client-runtime/work-log/presentation";
import { resolveAssetUrl } from "~/assets/assetUrls";
import { assetEnvironment } from "~/state/assets";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { usePreparedConnection } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { assetMediaActionsSource } from "./ChatMarkdownMedia";
import { TimelineRowCtx } from "./timelineRowContext";

export function useWorkGroupImages(images: readonly WorkGroupImage[]) {
  const { threadRef, workspaceRoot, activeThreadEnvironmentId } = use(TimelineRowCtx);
  const gt = useGT();
  const environmentId = threadRef?.environmentId ?? activeThreadEnvironmentId;
  const connection = usePreparedConnection(environmentId);
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, { reportFailure: false });
  const { canReadFiles } = useFilesystemReadAccess(environmentId);
  const fallbackName = gt({ context: "fallback name of an image without alt text" })`image`;
  if (!threadRef) return [];
  return images.flatMap((image, index) => {
    const asset =
      typeof image === "string"
        ? resolveViewedImageAsset(image, { threadId: threadRef.threadId, workspaceRoot })
        : { resource: image, alt: `${gt`Tool output image`} ${index + 1}`, srcFragment: "" };
    if (!asset) return [];
    const { resource } = asset;
    const name = asset.alt.trim() || fallbackName;
    const load = async () => {
      if (connection._tag === "None" || (resource._tag === "media-file" && !canReadFiles))
        return null;
      const result = await createUrl({ environmentId, input: { resource } });
      if (result._tag === "Failure") return null;
      const url = resolveAssetUrl(connection.value.httpBaseUrl, result.value.relativeUrl);
      if (!url) return null;
      const src = url + asset.srcFragment;
      return {
        src,
        name,
        actionsSource: assetMediaActionsSource({
          environmentId,
          resource,
          kind: "image",
          name,
          src,
          workspaceRoot,
        }),
      };
    };
    return [{ key: workGroupImageKey(image), asset, item: { src: null, name, load } }];
  });
}
