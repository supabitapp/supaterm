import { resolveViewedImageAsset } from "@supaterm/client-runtime/work-log/presentation";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { viewedImageMarkdownSource } from "@supaterm/shared/markdownLinks";
import { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";

interface ImageContext {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot?: string | null | undefined;
}

export function viewedImageSource(path: string, context: ImageContext) {
  const image = resolveViewedImageAsset(path, context);
  if (!image) return null;
  const { environmentId, threadId, workspaceRoot } = context;
  const media = resolveMarkdownMediaPreview(viewedImageMarkdownSource(path), {
    environmentId,
    threadId,
    workspaceRoot,
    imageEmbed: true,
  });
  const actions = media?.source.actionsSource;
  return {
    environmentId,
    resource: image.resource,
    alt: image.alt,
    srcFragment: image.srcFragment,
    actionsSource:
      actions && "resource" in actions ? { ...actions, resource: image.resource } : undefined,
  };
}
