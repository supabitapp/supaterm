import { mediaKindFromPath } from "@supaterm/shared/mediaPreview";
import {
  mediaReferenceFileName,
  mediaUrlReference,
} from "@supaterm/client-runtime/media-reference";
import type { ExpandedImageItem, ExpandedImagePreview } from "./ExpandedImagePreview";
import { resolveExternalWebLinkHost } from "./externalLinkContextMenu";
import { resolveProtocolRelativeMediaUrl } from "../media/mediaContent";

export const markdownImageItems = new WeakMap<Element, ExpandedImageItem>();

export function markdownImageGallery(
  element: Element,
  selected: ExpandedImageItem,
): ExpandedImagePreview {
  const scope = element.closest("[data-image-gallery]") ?? element.closest(".chat-markdown");
  const images: ExpandedImageItem[] = [];
  let index = -1;
  for (const node of scope?.querySelectorAll("img, a[href]") ?? []) {
    let item = markdownImageItems.get(node);
    if (node.matches("img") && node.closest("a")) continue;
    if (!item) {
      const href = node.getAttribute("href") ?? "";
      if (mediaKindFromPath(href) !== "image" || resolveExternalWebLinkHost(href) === null)
        continue;
      const src = resolveProtocolRelativeMediaUrl(href);
      const reference = mediaUrlReference(href);
      const name = (reference && mediaReferenceFileName(reference)) || href;
      item = {
        src,
        name,
        originalUrl: href,
        actionsSource: { kind: "image", name, src, ...(reference ? { reference } : {}) },
      };
    }
    if (node === element) {
      index = images.length;
      images.push(selected);
    } else {
      images.push(item);
    }
  }
  return index < 0 ? { images: [selected], index: 0 } : { images, index };
}

export function viewedImageGallery(
  paths: Iterable<string>,
  clickedPath: string,
  preview: ExpandedImagePreview,
  resolve: (path: string) => ExpandedImageItem | null,
): ExpandedImagePreview {
  const selected = preview.images[preview.index];
  if (!selected) return preview;
  const images: ExpandedImageItem[] = [];
  let index = -1;
  for (const path of paths) {
    if (path === clickedPath) {
      index = images.length;
      images.push(selected);
    } else {
      const item = resolve(path);
      if (item) images.push(item);
    }
  }
  return index < 0 ? preview : { images, index };
}
