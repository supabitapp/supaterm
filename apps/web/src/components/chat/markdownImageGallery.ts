import { workGroupImageKey } from "@supaterm/client-runtime/work-log/presentation";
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

/**
 * Widens the single-image preview of an image in an expanded tool row to the images its group
 * viewed. Built from the group's entries: its thumbnail strip can be virtualized out of the DOM.
 */
export function workGroupImageGallery(
  viewedImages: ReadonlyArray<{ readonly key: string; readonly item: ExpandedImageItem }>,
  clickedPath: string | null,
  preview: ExpandedImagePreview,
): ExpandedImagePreview {
  const selected = preview.images[preview.index];
  if (preview.images.length !== 1 || !selected) return preview;
  const resource = selected.actionsSource?.asset?.resource;
  const clickedKey =
    resource?._tag === "tool-output-image" ? workGroupImageKey(resource) : clickedPath;
  const images: ExpandedImageItem[] = [];
  let index = -1;
  for (const viewed of viewedImages) {
    if (viewed.key === clickedKey) {
      index = images.length;
      images.push(selected);
    } else {
      images.push(viewed.item);
    }
  }
  return index < 0 ? preview : { images, index };
}
