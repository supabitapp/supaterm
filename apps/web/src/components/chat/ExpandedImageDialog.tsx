import { memo, useLayoutEffect, useRef, useState, type ReactNode, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ImageIcon,
  PlayIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  XIcon,
} from "@supaterm/icons";

import { useStableCallback } from "~/hooks/useStableCallback";
import { observeIntersection } from "~/lib/observeIntersection";
import { AttachmentImage } from "../media/AttachmentImage";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { useCloseOnBack } from "../ui/open-popups";
import type { ExpandedImageItem, ExpandedImagePreview } from "./ExpandedImagePreview";
import { resolveExternalWebLinkHost } from "./externalLinkContextMenu";
import { useAssetUrlRefresh, useAssetUrlState } from "../../assets/assetUrls";
import { OpenMediaLink } from "../media/OpenMediaLink";
import { MediaActions, type MediaActionSource, useMediaActions } from "../media/MediaActions";
import type { AttachPreviewFile } from "../media/mediaContent";
import { MediaVideoPlayer } from "../media/MediaVideoPlayer";
import { isContextMenuOpen } from "../../contextMenuFallback";
import { ZoomableImage, type ZoomableImageHandle } from "./ZoomableImage";
import {
  type EditedImage,
  ImageAnnotationOverlay,
  type ImageAnnotationStatus,
} from "./ImageAnnotationOverlay";
import { composerFloatingLayerProps } from "./composerEventScope";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { expandedImageKey, renewExpandedImageSrc } from "./ExpandedImagePreview";
import { registerChatOverlay } from "./threadOverlayRetention";
import { mediaReferenceFileName } from "@supaterm/client-runtime/media-reference";
import { withOccurrenceKeys } from "@supaterm/shared/occurrenceKeys";
import { mediaMimeType, mediaMimeTypeFromExtension } from "@supaterm/shared/mediaPreview";
import { useGT } from "gt-react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ExpandedImageDialogProps {
  preview: ExpandedImagePreview;
  onClose: () => void;
  onAttachFile?: AttachPreviewFile | undefined;
}

function AttachPreviewFileButton(props: {
  readonly source: MediaActionSource;
  readonly disabled: boolean;
  readonly onAttach: AttachPreviewFile;
  readonly itemKey: number;
}) {
  const gt = useGT();
  const { readAttachmentFile, canReadMedia } = useMediaActions(props.source);
  const [attachingKeys, setAttachingKeys] = useState<ReadonlySet<number>>(() => new Set());
  const attaching = attachingKeys.has(props.itemKey);
  const disabled = props.disabled || !canReadMedia || attaching;
  const label = gt`Add to chat`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          aria-label={label}
          aria-disabled={disabled}
          onClick={() => {
            if (disabled) return;
            setAttachingKeys((current) => new Set(current).add(props.itemKey));
            void props.onAttach(readAttachmentFile).finally(() => {
              setAttachingKeys((current) => {
                const next = new Set(current);
                next.delete(props.itemKey);
                return next;
              });
            });
          }}
          size="icon"
          variant="media-action"
        />
      }
      label={label}
    >
      <MessageSquarePlusIcon aria-hidden="true" />
    </SharedTooltipTrigger>
  );
}

const EXPANDED_MEDIA_STATE_CLASS_NAME =
  "flex aspect-auto h-48 min-h-0 w-[min(var(--media-width),32rem)] flex-col items-center justify-center gap-3 rounded-lg border border-border/70 bg-black p-6 text-center text-sm text-white shadow-2xl";

function ExpandedMediaFailure({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className={EXPANDED_MEDIA_STATE_CLASS_NAME}>
      {children}
    </div>
  );
}

function itemMimeType(item: ExpandedImageItem): string | undefined {
  if (item.mimeType) return item.mimeType;
  const reference = item.actionsSource?.reference;
  const fileName = reference && mediaReferenceFileName(reference);
  if (fileName) {
    return mediaMimeTypeFromExtension(fileName.slice(fileName.lastIndexOf("."))) ?? undefined;
  }
  return mediaMimeType(item.src ?? "") ?? undefined;
}

function ExpandedVideo({ item }: { readonly item: ExpandedImageItem }) {
  const asset = item.actionsSource?.asset;
  const assetUrl = useAssetUrlState(asset?.environmentId ?? null, asset?.resource ?? null);
  const refreshAssetUrl = useAssetUrlRefresh(asset?.environmentId ?? null, asset?.resource ?? null);
  const src = asset
    ? assetUrl._tag === "Success"
      ? assetUrl.url + (item.srcFragment ?? "")
      : null
    : item.src;
  return (
    <MediaVideoPlayer
      src={src}
      label={item.name}
      sourceFailed={assetUrl._tag === "Failure"}
      originalUrl={item.originalUrl}
      preload="metadata"
      autoPlay={item.autoPlay ?? true}
      className="block max-h-[var(--media-height)] max-w-[var(--media-width)] text-center"
      videoClassName="aspect-auto max-h-[var(--media-height)] w-auto max-w-[var(--media-width)] rounded-lg border border-border/70 shadow-2xl"
      stateClassName={EXPANDED_MEDIA_STATE_CLASS_NAME}
      onRetry={asset ? refreshAssetUrl : undefined}
    />
  );
}

function GalleryThumbnail({
  item,
  selected,
  position,
  onSelect,
  onVisible,
}: {
  item: ExpandedImageItem;
  selected: boolean;
  position: string;
  onSelect: () => void;
  onVisible: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- keep the selected button in view when the portal mounts and the user changes pages
  useLayoutEffect(() => {
    const node = button.current;
    if (!selected || !node) return;
    if (node.parentElement?.contains(node.ownerDocument.activeElement))
      node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "nearest", inline: "center", behavior: "instant" });
  }, [selected]);
  const load = useStableCallback(onVisible);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- resolve only links whose thumbnail is visible in the scrolling strip
  useLayoutEffect(() => {
    if (!item.load || !button.current) return;
    return observeIntersection(button.current, (entry) => {
      if (entry.isIntersecting) load();
    });
  }, [item.load, load]);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return (
    <button
      type="button"
      aria-label={`${item.name} (${position})`}
      aria-current={selected ? "true" : undefined}
      tabIndex={selected ? 0 : -1}
      onClick={onSelect}
      ref={button}
      className={cn(
        "flex size-12 shrink-0 cursor-pointer touch-manipulation items-center justify-center overflow-hidden rounded-lg border-2 bg-black/80 text-white -outline-offset-4 focus-visible:outline-2 focus-visible:outline-white",
        selected
          ? "border-white"
          : "border-transparent opacity-70 hover:opacity-100 focus-visible:opacity-100",
      )}
    >
      {item.type === "video" ? (
        <PlayIcon aria-hidden="true" className="size-4" />
      ) : item.src && failedSrc !== item.src ? (
        <AttachmentImage
          name={item.name}
          mimeType={itemMimeType(item)}
          alt=""
          src={item.src}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="size-full object-contain"
          onError={() => setFailedSrc(item.src)}
        />
      ) : (
        <ImageIcon aria-hidden="true" className="size-4" />
      )}
    </button>
  );
}

export const ExpandedImageDialog = memo(function ExpandedImageDialog({
  preview,
  onClose,
  onAttachFile,
}: ExpandedImageDialogProps) {
  const gt = useGT();
  const [imageOffset, setImageOffset] = useState(0);
  const [loaded, setLoaded] = useState<ReadonlyMap<ExpandedImageItem, ExpandedImageItem>>(
    () => new Map(),
  );
  const loading = useRef(new Set<ExpandedImageItem>());
  const [failedImageSrc, setFailedImageSrc] = useState<string | null>(null);
  const zoomableImageRef = useRef<ZoomableImageHandle>(null);
  const [editing, setEditing] = useState(false);
  const [editStatus, setEditStatus] = useState<ImageAnnotationStatus>({
    dirty: false,
    saving: false,
  });
  const [editedImages, setEditedImages] = useState<Readonly<Record<number, EditedImage>>>({});
  const [renewedSrcs, setRenewedSrcs] = useState<Readonly<Record<number, string>>>({});
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const view = useOwnerWindow();
  const [returnFocus] = useState(() => {
    const target = view.document.activeElement as HTMLElement | null;
    return { target, focusVisible: target?.matches(":focus-visible") ?? false };
  });
  // The host unmounts the dialog outright, so Base UI never runs finalFocus. Without
  // this, focus stays on the removed dialog, and the composer that owned the opener
  // reads that as a blur and rests. Preserve mouse focus when Escape closes it.
  const close = () => {
    flushSync(onClose);
    const { target, focusVisible } = returnFocus;
    if (target?.isConnected) target.focus({ preventScroll: true, focusVisible });
  };
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const emptyAreaPressRef = useRef(false);
  const imageCount = preview.images.length;
  const index =
    imageCount > 0 ? (((preview.index + imageOffset) % imageCount) + imageCount) % imageCount : 0;
  const page = preview.images[index];
  const originalItem = page && (loaded.get(page) ?? page);
  const renewedSrc = renewedSrcs[index];
  const previewItem =
    originalItem && renewedSrc ? { ...originalItem, src: renewedSrc } : originalItem;
  const asset = previewItem?.actionsSource?.asset;
  const refreshAssetUrl = useAssetUrlRefresh(asset?.environmentId ?? null, asset?.resource ?? null);
  const editedImage = editedImages[index];
  const item =
    previewItem && editedImage
      ? {
          ...previewItem,
          src: editedImage.src,
          name: editedImage.file.name,
          mimeType: editedImage.file.type,
          ...(previewItem.edit
            ? {
                edit: {
                  ...previewItem.edit,
                  file: editedImage.file,
                  name: editedImage.file.name,
                  mimeType: editedImage.file.type,
                },
              }
            : {}),
        }
      : previewItem;
  const source: MediaActionSource = item?.actionsSource ?? {
    kind: item?.type === "video" ? "video" : "image",
    name: item?.name ?? gt`Media`,
    src: item?.src ?? null,
  };
  const openFile = source.onOpenFile;
  const actionsSource: MediaActionSource = openFile
    ? {
        ...source,
        onOpenFile: () => {
          openFile();
          close();
        },
      }
    : source;

  const onImageError = async (failedSrc: string) => {
    setEditing(false);
    setEditStatus({ dirty: false, saving: false });
    // A signed URL can expire while the gallery stays open.
    if (originalItem && !editedImage && !renewedSrc) {
      const src = await renewExpandedImageSrc(originalItem, refreshAssetUrl);
      if (src) {
        setRenewedSrcs((current) => ({ ...current, [index]: src }));
        return;
      }
    }
    setFailedImageSrc(failedSrc);
  };

  const exitEdit = () => {
    // Commit the exit before focusing so the hidden header and its draw button show again.
    flushSync(() => {
      setEditing(false);
      setEditStatus({ dirty: false, saving: false });
    });
    editButtonRef.current?.focus({ preventScroll: true });
  };
  const cancelEdit = () => {
    if (!editStatus.saving) exitEdit();
  };
  // Drawing is a layer of its own: Back leaves it first, then closes the preview.
  useCloseOnBack(editing && !editStatus.saving, exitEdit);
  // A save cannot be cancelled. Its own watcher takes that Back, so drawing watches again if it fails.
  useCloseOnBack(editStatus.saving, () => {});

  const loadImage = (next: ExpandedImageItem) => {
    if (!next.load || loaded.get(next)?.src || loading.current.has(next)) return;
    if (loaded.has(next)) setLoaded((current) => new Map(current).set(next, next));
    loading.current.add(next);
    void next
      .load()
      .catch(() => null)
      .then((resolved) => {
        loading.current.delete(next);
        setLoaded((current) =>
          new Map(current).set(next, resolved ?? { name: next.name, src: null }),
        );
      });
  };

  const selectImage = (nextIndex: number) => {
    if (editing) {
      if (editStatus.dirty) return;
      exitEdit();
    }
    setImageOffset(nextIndex - preview.index);
    const next = preview.images[nextIndex];
    if (next) loadImage(next);
  };
  const navigateImage = (direction: -1 | 1) =>
    selectImage((index + direction + imageCount) % imageCount);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || isContextMenuOpen() || event.target instanceof HTMLVideoElement)
      return;
    if (!editing && zoomableImageRef.current?.pan(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (imageCount <= 1) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      navigateImage(-1);
      return;
    }
    if (event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    navigateImage(1);
  };

  if (!item) return null;
  const isVideo = item.type === "video";
  const editTarget = editing && !isVideo ? item.edit : undefined;
  const imageSrc = item.src;
  const imageUnavailable = imageSrc === null || failedImageSrc === imageSrc;
  const openOriginalLink =
    item.originalUrl && resolveExternalWebLinkHost(item.originalUrl) !== null ? (
      <OpenMediaLink originalUrl={item.originalUrl} />
    ) : null;
  return (
    <Dialog
      open
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // Escape belongs to an open context menu first.
        if (eventDetails.reason === "escape-key" && isContextMenuOpen()) {
          eventDetails.cancel();
          return;
        }
        if (editing) {
          eventDetails.cancel();
          if (eventDetails.reason === "escape-key") {
            // Base UI skips preventDefault on a cancelled close. Chromium would also fire the preview's CloseWatcher.
            eventDetails.event.preventDefault();
            cancelEdit();
          }
          return;
        }
        close();
      }}
    >
      <DialogPopup
        {...composerFloatingLayerProps}
        variant="media"
        mediaControlsPlacement="inside"
        showCloseButton={false}
        bottomStickOnMobile={false}
        className={cn(
          "row-start-1 h-full w-[92vw] max-w-[92vw] items-center justify-center overflow-visible [--media-width:92vw] [--media-height:min(calc((100vh-var(--native-titlebar-height,0px))*0.86),calc(100vh-var(--native-titlebar-height,0px)-160px))] sm:[--media-width:calc(92vw-96px)]",
          imageCount > 1 && "max-h-full",
        )}
        onKeyDown={onKeyDown}
        initialFocus={closeButtonRef}
        finalFocus={() => returnFocus.target}
        onPointerDown={(event) => {
          emptyAreaPressRef.current = event.target === event.currentTarget;
        }}
        onPointerUp={(event) => {
          if (event.target !== event.currentTarget) emptyAreaPressRef.current = false;
        }}
        onClick={(event) => {
          if (emptyAreaPressRef.current && event.target === event.currentTarget && !editing)
            close();
          emptyAreaPressRef.current = false;
        }}
      >
        <DialogTitle className="sr-only">
          {isVideo ? gt`Expanded video preview` : gt`Expanded image preview`}
        </DialogTitle>
        {editing && (
          <div className="absolute end-0 top-0 z-20">
            <Button
              type="button"
              size="icon"
              variant="media-action"
              onClick={cancelEdit}
              aria-label={gt`Cancel drawing`}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </div>
        )}
        {imageCount > 1 && (
          <Button
            type="button"
            size="icon"
            variant="media-navigation"
            className="left-0 top-auto bottom-0 translate-y-0 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2"
            aria-label={gt`Previous media`}
            disabled={editing && editStatus.dirty}
            onClick={() => navigateImage(-1)}
          >
            <ChevronLeftIcon className="size-5" />
          </Button>
        )}
        <MediaActions source={actionsSource} showTooltip={false}>
          <div
            className={cn(
              "relative isolate z-10 flex max-h-full max-w-[var(--media-width)] flex-col items-center",
              imageCount > 1 && !editing && "mb-14",
            )}
          >
            <div
              className={cn(
                "mb-2 flex w-full min-w-[min(14rem,var(--media-width))] items-center gap-2 contain-inline-size",
                editing && "invisible",
              )}
            >
              <span
                dir="auto"
                className="mr-auto truncate text-sm font-medium text-white/90"
                aria-live="polite"
                aria-atomic="true"
              >
                {item.name}
                {imageCount > 1 ? ` (${index + 1}/${imageCount})` : ""}
              </span>
              {onAttachFile ? (
                <AttachPreviewFileButton
                  source={actionsSource}
                  itemKey={index}
                  disabled={
                    (item.src === null && actionsSource.asset === undefined) ||
                    (!isVideo && failedImageSrc === item.src)
                  }
                  onAttach={onAttachFile}
                />
              ) : null}
              {item.edit && !isVideo ? (
                <SharedTooltipTrigger
                  render={
                    <Button
                      ref={editButtonRef}
                      aria-label={gt`Draw on image`}
                      disabled={imageUnavailable}
                      onClick={() => {
                        zoomableImageRef.current?.rememberPan();
                        setEditing(true);
                      }}
                      size="icon"
                      variant="media-action"
                    />
                  }
                  label={gt`Draw on image`}
                >
                  <PencilIcon aria-hidden="true" />
                </SharedTooltipTrigger>
              ) : null}
              <Button
                type="button"
                ref={closeButtonRef}
                size="icon"
                variant="media-action"
                onClick={close}
                aria-label={isVideo ? gt`Close video preview` : gt`Close image preview`}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </div>
            {item.type === "video" ? (
              <ExpandedVideo key={index} item={item} />
            ) : item.load ? (
              <div className={EXPANDED_MEDIA_STATE_CLASS_NAME}>
                <Spinner size="lg" />
              </div>
            ) : imageUnavailable ? (
              <ExpandedMediaFailure>
                <p>
                  {openOriginalLink
                    ? gt`This image could not be loaded.`
                    : gt`Image unavailable. The file may have been moved or deleted.`}
                </p>
                {openOriginalLink}
              </ExpandedMediaFailure>
            ) : (
              <ZoomableImage
                ref={zoomableImageRef}
                onSwipe={imageCount > 1 && !editing ? navigateImage : undefined}
                key={`${index}:${imageSrc}`}
                src={imageSrc}
                name={item.name}
                mimeType={itemMimeType(item)}
                onError={() => {
                  if (item.src !== null) void onImageError(item.src);
                }}
                overlay={
                  editTarget ? (
                    <ImageAnnotationOverlay
                      target={editTarget}
                      onStatusChange={setEditStatus}
                      onSaved={(edited) => {
                        setEditedImages((current) => ({ ...current, [index]: edited }));
                        exitEdit();
                      }}
                      onExit={exitEdit}
                    />
                  ) : undefined
                }
              />
            )}
          </div>
        </MediaActions>
        {imageCount > 1 && !editing && (
          <div className="absolute bottom-0 left-1/2 z-20 flex w-max max-w-[calc(100%-6rem)] -translate-x-1/2 gap-1.5 overflow-x-auto overscroll-x-contain p-1 [scrollbar-width:none] sm:max-w-full">
            {withOccurrenceKeys(preview.images, (image) => image.name).map(
              ({ item: image, key }, i) => {
                const resolved = loaded.get(image) ?? image;
                const edited = editedImages[i];
                return (
                  <GalleryThumbnail
                    key={key}
                    item={edited ? { ...resolved, src: edited.src } : resolved}
                    selected={i === index}
                    position={`${i + 1}/${imageCount}`}
                    onSelect={() => selectImage(i)}
                    onVisible={() => loadImage(image)}
                  />
                );
              },
            )}
          </div>
        )}
        {imageCount > 1 && (
          <Button
            type="button"
            size="icon"
            variant="media-navigation"
            className="right-0 top-auto bottom-0 translate-y-0 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2"
            aria-label={gt`Next media`}
            disabled={editing && editStatus.dirty}
            onClick={() => navigateImage(1)}
          >
            <ChevronRightIcon className="size-5" />
          </Button>
        )}
      </DialogPopup>
    </Dialog>
  );
});

// Keep preview state outside ChatView to isolate dialog renders.
type ExpandedImagePreviewState = {
  readonly threadKey: string;
  readonly preview: ExpandedImagePreview;
  readonly fromTimeline: boolean;
} | null;

const expandedImagePreviewAtom = Atom.make<ExpandedImagePreviewState>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("chat:expanded-image-preview"),
);

function ownedSrc(state: ExpandedImagePreviewState): string | null {
  const item = state?.preview.images[state.preview.index];
  return item?.ownsSrc === true ? item.src : null;
}

// The preview owns a blob URL made for it, so whatever replaces it releases that URL.
function setExpandedImagePreview(next: ExpandedImagePreviewState): void {
  const previous = ownedSrc(appAtomRegistry.get(expandedImagePreviewAtom));
  appAtomRegistry.set(expandedImagePreviewAtom, next);
  if (previous !== null && previous !== ownedSrc(next)) URL.revokeObjectURL(previous);
}

export function openExpandedImagePreview(
  threadKey: string,
  preview: ExpandedImagePreview,
  fromTimeline = false,
): void {
  setExpandedImagePreview({ threadKey, preview, fromTimeline });
}

function closeExpandedImagePreview(): void {
  setExpandedImagePreview(null);
}

// A thread no route or pane shows drops its preview.
registerChatOverlay((shownThreadKeys) => {
  const current = appAtomRegistry.get(expandedImagePreviewAtom);
  if (current !== null && !shownThreadKeys.has(current.threadKey)) closeExpandedImagePreview();
});

export function ExpandedImageDialogHost({
  threadKey,
  onAttachFile,
}: {
  readonly threadKey: string;
  readonly onAttachFile?: AttachPreviewFile | undefined;
}) {
  const state = useAtomValue(expandedImagePreviewAtom);
  if (state?.threadKey !== threadKey) return null;
  const { preview, fromTimeline } = state;
  return (
    <ExpandedImageDialog
      key={expandedImageKey(preview)}
      preview={preview}
      onClose={closeExpandedImagePreview}
      onAttachFile={fromTimeline ? onAttachFile : undefined}
    />
  );
}
