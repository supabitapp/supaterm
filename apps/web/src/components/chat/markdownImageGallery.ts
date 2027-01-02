import { mediaKindFromPath } from "@supaterm/shared/mediaPreview";
import {
  mediaReferenceFileName,
  mediaUrlReference,
} from "@supaterm/client-runtime/media-reference";
import { pullRequestMediaResource } from "@supaterm/client-runtime/pull-request-markdown";
import {
  resolveMarkdownMediaPreview,
  type ExpandedImageItem,
  type ExpandedImagePreview,
} from "./ExpandedImagePreview";
import { resolveExternalWebLinkHost } from "./externalLinkContextMenu";
import { resolveProtocolRelativeMediaUrl } from "../media/mediaContent";

export const markdownImageItems = new WeakMap<Element, ExpandedImageItem>();

/** Images only this environment can read get their signed URL when they come into view. */
export function resolveMarkdownImageGallery(
  gallery: ExpandedImagePreview,
  input: Omit<Parameters<typeof resolveMarkdownMediaPreview>[0], "source">,
): ExpandedImagePreview {
  const images = gallery.images.map((item): ExpandedImageItem => {
    const source = item.originalUrl;
    if (item.actionsSource?.asset || !source || !input.sourceControlMedia || !input.cwd)
      return item;
    if (
      !pullRequestMediaResource(
        source,
        input.cwd,
        input.sourceControlMediaRepository,
        input.sourceControlMediaHost,
      )
    )
      return item;
    return {
      ...item,
      src: null,
      load: () =>
        resolveMarkdownMediaPreview({ ...input, source }).then(
          (resolved) => resolved ?? item,
          () => item,
        ),
    };
  });
  return { ...gallery, images };
}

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
 * viewed. Built from the group's entries: only expanded rows have their image in the DOM.
 */
export function workGroupImageGallery(
  viewedImages: ReadonlyArray<{ readonly path: string; readonly item: ExpandedImageItem | null }>,
  clickedPath: string | null,
  preview: ExpandedImagePreview,
): ExpandedImagePreview {
  const selected = preview.images[preview.index];
  if (preview.images.length !== 1 || !selected) return preview;
  const images: ExpandedImageItem[] = [];
  let index = -1;
  for (const viewed of viewedImages) {
    if (viewed.path === clickedPath) {
      index = images.length;
      images.push(selected);
    } else if (viewed.item) {
      images.push(viewed.item);
    }
  }
  return index < 0 ? preview : { images, index };
}
