import { resolveViewedImageAsset } from "@supaterm/client-runtime/work-log/presentation";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { viewedImageMarkdownSource } from "@supaterm/shared/markdownLinks";
import { useRef } from "react";
import { useGT } from "gt-react-native";
import { ScrollView, type ScrollViewInstance, View } from "react-native";
import { FilePreviewGallery } from "../../components/ui/FilePreviewGallery";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal.types";
import { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import { ThreadMarkdownImage, viewedImageThumbnailStyle } from "./ThreadMarkdownImage";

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
    kind: "image" as const,
    environmentId,
    resource: image.resource,
    name: image.alt,
    srcFragment: image.srcFragment,
    actionsSource:
      actions && "resource" in actions ? { ...actions, resource: image.resource } : undefined,
  };
}

export function ViewedImageThumbnails(
  props: ImageContext & {
    paths: readonly string[];
    pendingPaths?: readonly string[] | undefined;
    animate: boolean;
    onPressPreview: (source: FilePreviewSource) => void;
  },
) {
  const gt = useGT();
  const scroll = useRef<ScrollViewInstance>(null);
  const images = props.paths.flatMap((path) => {
    const image = viewedImageSource(path, props);
    return image ? [image] : [];
  });
  return (
    <FilePreviewGallery value={images}>
      <ScrollView
        horizontal
        ref={scroll}
        style={{ maxWidth: "50%", flexGrow: 0 }}
        contentContainerStyle={{ alignItems: "center", gap: 6 }}
        showsHorizontalScrollIndicator={false}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
      >
        {images.map((image) => (
          <ThreadMarkdownImage
            key={image.resource.path + image.srcFragment}
            {...image}
            alt={image.name}
            thumbnail={props.animate ? "live" : "static"}
            showCaption={false}
            onPressPreview={props.onPressPreview}
          />
        ))}
        {props.pendingPaths?.map((path) => (
          <View
            key={path}
            accessible
            accessibilityLabel={gt`Loading image…`}
            className="bg-md-code-bg"
            style={viewedImageThumbnailStyle}
          />
        ))}
      </ScrollView>
    </FilePreviewGallery>
  );
}
