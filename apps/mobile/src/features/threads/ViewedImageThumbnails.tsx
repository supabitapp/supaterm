import {
  resolveViewedImageAsset,
  workGroupImageKey,
  type WorkGroupImage,
} from "@supaterm/client-runtime/work-log/presentation";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { viewedImageMarkdownSource } from "@supaterm/shared/markdownLinks";
import { useRef } from "react";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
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

export function workGroupImageSources(
  images: readonly WorkGroupImage[],
  context: ImageContext,
  name: string,
) {
  return images.flatMap((image, index) => {
    const source =
      typeof image === "string"
        ? viewedImageSource(image, context)
        : {
            kind: "image" as const,
            environmentId: context.environmentId,
            resource: image,
            name: `${name} ${index + 1}`,
          };
    return source ? [{ ...source, key: workGroupImageKey(image) }] : [];
  });
}

const thumbnailWidth = viewedImageThumbnailStyle.width + 6;

export function ViewedImageThumbnails(
  props: ImageContext & {
    images: readonly WorkGroupImage[];
    pendingPaths?: readonly string[] | undefined;
    animate: boolean;
    onPressPreview: (source: FilePreviewSource) => void;
  },
) {
  const gt = useGT();
  const scroll = useRef<LegendListRef>(null);
  const images = workGroupImageSources(props.images, props, gt`Image`);
  const items = [...images, ...(props.pendingPaths ?? [])];
  if (!items.length) return null;
  return (
    <FilePreviewGallery value={images}>
      {/* oxlint-disable-next-line supaterm/require-registered-list-scroll -- This horizontal strip scrolls independently inside a thread row. */}
      <LegendList
        horizontal
        recycleItems={false}
        ref={scroll}
        data={items}
        extraData={{ animate: props.animate, onPressPreview: props.onPressPreview }}
        style={{
          maxWidth: "50%",
          flexGrow: 0,
          width: items.length * thumbnailWidth,
          height: viewedImageThumbnailStyle.height,
        }}
        initialScrollIndex={{ index: items.length - 1, viewPosition: 1 }}
        drawDistance={thumbnailWidth * 2}
        getFixedItemSize={() => thumbnailWidth}
        keyExtractor={(item) => (typeof item === "string" ? item : item.key)}
        showsHorizontalScrollIndicator={false}
        onContentSizeChange={() => void scroll.current?.scrollToEnd({ animated: false })}
        renderItem={({ item }) => (
          <View style={{ width: thumbnailWidth, alignItems: "center" }}>
            {typeof item === "string" ? (
              <View
                accessible
                accessibilityLabel={gt`Loading image…`}
                className="bg-md-code-bg"
                style={viewedImageThumbnailStyle}
              />
            ) : (
              <ThreadMarkdownImage
                environmentId={item.environmentId}
                resource={item.resource}
                {...("srcFragment" in item && {
                  srcFragment: item.srcFragment,
                  actionsSource: item.actionsSource,
                })}
                alt={item.name}
                thumbnail={props.animate ? "live" : "static"}
                showCaption={false}
                onPressPreview={props.onPressPreview}
              />
            )}
          </View>
        )}
      />
    </FilePreviewGallery>
  );
}
