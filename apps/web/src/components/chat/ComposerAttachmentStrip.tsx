import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ChatAttachment, ChatFileAttachment } from "@supaterm/contracts/chatAttachment";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { addedOrderIndex, formatAttachmentSize } from "@supaterm/client-runtime/state/attachments";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { T, useGT, useMessages, plural, part } from "gt-react";
import {
  CircleAlertIcon,
  FileIcon,
  FolderIcon,
  ImageIcon,
  KeyRoundIcon,
  PaperclipIcon,
  PlayIcon,
  XIcon,
} from "@supaterm/icons";
import type { Ref } from "react";

import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type DraftId,
  composerFileNeedsReattach,
} from "../../composerDraftStore";
import { retryAttachmentUpload, useAttachmentUploadStore } from "../../lib/attachmentUploadQueue";
import {
  attachmentUploadFailureText,
  type AttachmentUploadState,
} from "../../lib/attachmentUploadState";
import { useAttachmentUploadProgress } from "../../hooks/useAttachmentUploadProgress";
import { isHeicImageFile } from "../../lib/imageCompression";
import { cn } from "~/lib/utils";
import { getRestingComposerImagePreviewCounts } from "../composerFooterLayout";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import { passFindToCode } from "../files/FilePreviewDialog";
import { AttachmentImage } from "../media/AttachmentImage";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import {
  COMPOSER_ATTACHMENT_PRESENCE_CLASS,
  type AttachmentExits,
} from "./composerAttachmentMotion";
import { ComposerImageThumbnail } from "./ComposerImageThumbnail";
import { fileFitsUploadLimit } from "./composerAttachmentFiles";
import { composerFloatingLayerProps } from "./composerEventScope";
import type { PreparingComposerImage } from "./preparingComposerImages";
import {
  attachVideoThumbnail,
  buildAttachmentVideoAsset,
  buildExpandedImagePreview,
  type ExpandedImagePreview,
} from "./ExpandedImagePreview";
import type { EditedImage } from "./ImageAnnotationOverlay";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { prepareVideoFirstFrame } from "../../lib/videoFirstFrame";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useAssetUrlState } from "../../assets/assetUrls";
import { COMPOSER_FILE_PREVIEW_DIALOG_ID } from "../../lib/previewFocus";
import { primaryServerKeybindingsAtom } from "~/state/server";

function ComposerAttachmentUploadProgress({
  id,
  upload,
  fallback,
}: {
  id: string;
  upload: AttachmentUploadState | undefined;
  fallback?: string;
}) {
  return useAttachmentUploadProgress(id, upload) ?? fallback ?? null;
}

function ComposerImageFallback() {
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Image attachment`}
      className="flex size-full items-center justify-center p-3 text-secondary-label"
    >
      <ImageIcon aria-hidden="true" className="size-4" />
    </span>
  );
}

function ComposerVideoThumbnail({ file }: { file: File }) {
  const setVideo = (video: HTMLVideoElement | null) => {
    if (!video) return;
    return attachVideoThumbnail(video, file);
  };

  return <ComposerVideoFrame ref={setVideo} />;
}

/** A draft restored after reload has no local bytes, only its uploaded copy. */
function ComposerUploadedVideoThumbnail({
  environmentId,
  attachmentId,
  name,
  mimeType,
}: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
}) {
  const { resource } = buildAttachmentVideoAsset(environmentId, {
    id: attachmentId,
    name,
    mimeType,
  });
  const assetUrl = useAssetUrlState(environmentId, resource);
  return <ComposerVideoFrame src={assetUrl._tag === "Success" ? assetUrl.url : undefined} />;
}

function ComposerVideoFrame({
  ref,
  src,
}: {
  readonly ref?: Ref<HTMLVideoElement>;
  readonly src?: string | undefined;
}) {
  return (
    <video
      ref={ref}
      src={src}
      muted
      playsInline
      preload="metadata"
      aria-hidden="true"
      onLoadedMetadata={(event) => prepareVideoFirstFrame(event.currentTarget)}
      className="pointer-events-none absolute inset-0 size-full object-cover"
    />
  );
}

/** Image and video tiles above the composer editor. */
export function ComposerAttachmentMediaRow({
  images,
  imageExits,
  preparingImages,
  videoExits,
  nonPersistedImageIds,
  supportsAttachmentUploads,
  maxFileAttachmentBytes,
  environmentId,
  attachmentDraftTarget,
  canOperateThread,
  onExpandImage,
  onSaveImageEdit,
  onFileOpen,
  onRemoveImage,
  onRemoveFile,
}: {
  readonly images: ReadonlyArray<ComposerImageAttachment>;
  readonly imageExits: AttachmentExits<ComposerImageAttachment>;
  readonly preparingImages: ReadonlyArray<PreparingComposerImage>;
  readonly videoExits: AttachmentExits<ComposerFileAttachment>;
  readonly nonPersistedImageIds: ReadonlyArray<string>;
  readonly supportsAttachmentUploads: boolean;
  readonly maxFileAttachmentBytes: number | null;
  readonly environmentId: EnvironmentId;
  readonly attachmentDraftTarget: ScopedThreadRef | DraftId;
  readonly canOperateThread: boolean;
  readonly onSaveImageEdit: (imageId: string, file: File) => Promise<EditedImage | null>;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  readonly onFileOpen: (attachment: ChatFileAttachment) => void;
  readonly onRemoveImage: (imageId: string) => void;
  readonly onRemoveFile: (fileId: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const uploadsByImageId = useAttachmentUploadStore((state) => state.uploadsByImageId);
  const nonPersistedImageIdSet = new Set(nonPersistedImageIds);
  const tiles: {
    id: string;
    image: ComposerImageAttachment | PreparingComposerImage;
    ready: ComposerImageAttachment | null;
  }[] = imageExits.items.map((image) => ({ id: image.id, image, ready: image }));
  // A preparing image's tile sits where the image will join the draft, ahead of ones added later.
  for (const image of preparingImages) {
    tiles.splice(addedOrderIndex(tiles, image.addition), 0, { id: image.id, image, ready: null });
  }
  return (
    <div className="mb-3 flex max-w-full flex-wrap gap-2">
      {/* A preparing image renders through the same tile, keyed by the id its compressed image
          takes, so the thumbnail element survives the swap. */}
      {tiles.map(({ image, ready }) => {
        const upload = ready && supportsAttachmentUploads ? uploadsByImageId[image.id] : undefined;
        return (
          <div
            key={image.id}
            data-chat-composer-expanded-image="true"
            {...imageExits.presence(image.id)}
            className={cn(
              "relative h-16 w-16 shrink-0 snap-start overflow-hidden rounded-lg border border-border/80 bg-background",
              COMPOSER_ATTACHMENT_PRESENCE_CLASS,
            )}
          >
            {!ready || ready.previewUrl ? (
              <button
                type="button"
                className={cn("h-full w-full", ready && "cursor-zoom-in")}
                aria-label={gt`Preview ${{ name: image.name }}`}
                disabled={!ready}
                onClick={() => {
                  const preview = buildExpandedImagePreview(images, image.id, onSaveImageEdit);
                  if (!preview) return;
                  onExpandImage(preview);
                }}
              >
                <ComposerImageThumbnail
                  file={image.file}
                  alt={image.name}
                  className="h-full w-full"
                  fallback={
                    ready && isHeicImageFile({ name: ready.name, type: ready.mimeType }) ? (
                      <AttachmentImage
                        name={ready.name}
                        mimeType={ready.mimeType}
                        src={ready.previewUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <ComposerImageFallback />
                    )
                  }
                />
              </button>
            ) : (
              <ComposerImageFallback />
            )}
            {nonPersistedImageIdSet.has(image.id) && (
              <SharedTooltipTrigger
                render={
                  <span
                    role="img"
                    aria-label={gt`Draft attachment may not persist`}
                    className="absolute left-1 top-1 inline-flex items-center justify-center rounded bg-background/85 p-0.5 text-warning-foreground"
                  >
                    <CircleAlertIcon className="size-3" />
                  </span>
                }
                label={
                  <>
                    <T>
                      Draft attachment could not be saved locally and may be lost on navigation.
                    </T>
                  </>
                }
              />
            )}
            {(!ready || upload?.status === "uploading") && (
              <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 px-1 text-center text-3xs text-foreground">
                {upload?.status === "uploading" ? (
                  <ComposerAttachmentUploadProgress id={image.id} upload={upload} />
                ) : (
                  gt({
                    context: "attachment status while an image is being processed",
                  })`Preparing`
                )}
              </span>
            )}
            {ready && upload?.status === "failed" && (
              <SharedTooltipTrigger
                render={
                  <Button
                    variant="overlay"
                    size="icon-xs"
                    className="absolute bottom-1 left-1"
                    onClick={() =>
                      retryAttachmentUpload({
                        environmentId,
                        image: ready,
                        draftTarget: attachmentDraftTarget,
                      })
                    }
                    disabled={!canOperateThread}
                    aria-label={gt`Retry upload for ${{ name: image.name }}`}
                  />
                }
                label={attachmentUploadFailureText(upload, messages)}
              >
                <RefreshIcon />
              </SharedTooltipTrigger>
            )}
            <span className="absolute right-1 top-1 flex">
              <Button
                variant="media-close"
                size="icon-xs"
                className="pointer-events-auto pointer-coarse:after:hidden"
                onClick={() => onRemoveImage(image.id)}
                aria-label={gt`Remove ${{ name: image.name }}`}
              >
                <XIcon />
              </Button>
            </span>
          </div>
        );
      })}
      {videoExits.items.map((file) => {
        const fileCanUpload =
          supportsAttachmentUploads &&
          fileFitsUploadLimit(file, maxFileAttachmentBytes, environmentId);
        const upload = fileCanUpload ? uploadsByImageId[file.id] : undefined;
        const thumbnail = file.file ? (
          <ComposerVideoThumbnail file={file.file} />
        ) : file.uploadedAttachmentId && file.uploadEnvironmentId ? (
          <ComposerUploadedVideoThumbnail
            environmentId={file.uploadEnvironmentId}
            attachmentId={file.uploadedAttachmentId}
            name={file.name}
            mimeType={file.mimeType}
          />
        ) : null;
        return (
          <div
            key={file.id}
            {...videoExits.presence(file.id)}
            className={cn(
              "relative h-16 w-16 shrink-0 snap-start overflow-hidden rounded-lg border border-border/80 bg-black",
              COMPOSER_ATTACHMENT_PRESENCE_CLASS,
            )}
          >
            <button
              type="button"
              className="flex h-full w-full cursor-zoom-in flex-col items-center justify-center gap-1 px-1 text-white"
              aria-label={gt`Play ${{ name: file.name }}`}
              onClick={() => {
                if (file.file !== null) {
                  const preview = buildExpandedImagePreview([file], file.id);
                  if (preview) onExpandImage(preview);
                  return;
                }
                if (!file.uploadedAttachmentId) return;
                onFileOpen({ ...file, id: file.uploadedAttachmentId });
              }}
            >
              {thumbnail && (
                <>
                  {thumbnail}
                  <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-black/10" />
                </>
              )}
              <PlayIcon weight="fill" className="relative z-10 size-4 drop-shadow-md" />
            </button>
            {upload?.status === "uploading" && (
              <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 px-1 text-center text-3xs text-foreground">
                <ComposerAttachmentUploadProgress id={file.id} upload={upload} />
              </span>
            )}
            {upload?.status === "failed" && (
              <SharedTooltipTrigger
                render={
                  <Button
                    variant="overlay"
                    size="icon-xs"
                    className="absolute bottom-1 left-1"
                    onClick={() =>
                      retryAttachmentUpload({
                        environmentId,
                        image: file,
                        draftTarget: attachmentDraftTarget,
                      })
                    }
                    disabled={!canOperateThread}
                    aria-label={gt`Retry upload for ${{ name: file.name }}`}
                  />
                }
                label={attachmentUploadFailureText(upload, messages)}
              >
                <RefreshIcon />
              </SharedTooltipTrigger>
            )}
            <Button
              variant="media-close"
              size="icon-xs"
              className="absolute right-1 top-1 pointer-coarse:after:hidden"
              onClick={() => videoExits.exit(file.id, () => onRemoveFile(file.id))}
              aria-label={gt`Remove ${{ name: file.name }}`}
            >
              <XIcon />
            </Button>
          </div>
        );
      })}
    </div>
  );
}

/** Non-media file attachments, listed under the media row. */
export function ComposerAttachmentFileList({
  fileExits,
  resolvedTheme,
  supportsAttachmentUploads,
  maxFileAttachmentBytes,
  fileStagingLimit,
  environmentId,
  attachmentDraftTarget,
  canOperateThread,
  onPreviewFile,
  onRemoveFile,
}: {
  readonly fileExits: AttachmentExits<ComposerFileAttachment>;
  readonly resolvedTheme: "light" | "dark";
  readonly supportsAttachmentUploads: boolean;
  readonly maxFileAttachmentBytes: number | null;
  readonly fileStagingLimit: number | null;
  readonly environmentId: EnvironmentId;
  readonly attachmentDraftTarget: ScopedThreadRef | DraftId;
  readonly canOperateThread: boolean;
  readonly onPreviewFile: (fileId: string) => void;
  readonly onRemoveFile: (fileId: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const uploadsByImageId = useAttachmentUploadStore((state) => state.uploadsByImageId);
  return (
    <div className="mb-3 flex flex-col gap-1">
      {fileExits.items.map((file) => {
        const fileCanUpload =
          supportsAttachmentUploads &&
          fileFitsUploadLimit(file, maxFileAttachmentBytes, environmentId);
        const upload = fileCanUpload ? uploadsByImageId[file.id] : undefined;
        const needsReattach = composerFileNeedsReattach(file);
        const canReattachFile = fileStagingLimit !== null && file.sizeBytes <= fileStagingLimit;
        return (
          <div
            key={file.id}
            {...fileExits.presence(file.id)}
            className={cn(
              "flex min-w-0 origin-left items-center gap-2 py-1 text-sm text-foreground",
              COMPOSER_ATTACHMENT_PRESENCE_CLASS,
            )}
          >
            <PierreEntryIcon pathValue={file.name} kind="file" theme={resolvedTheme} />
            <button
              type="button"
              disabled={needsReattach}
              className="flex min-w-0 flex-1 text-left hover:underline focus-visible:outline-2"
              onClick={() => onPreviewFile(file.id)}
            >
              <MiddleTruncate value={file.name} />
            </button>
            <span className="shrink-0 text-xs text-secondary-label">
              {needsReattach ? (
                canReattachFile ? (
                  gt`Attach again`
                ) : (
                  gt`Remove to send`
                )
              ) : upload?.status === "uploading" ? (
                <ComposerAttachmentUploadProgress
                  id={file.id}
                  upload={upload}
                  fallback={formatAttachmentSize(file.sizeBytes, messages, locale)}
                />
              ) : (
                formatAttachmentSize(file.sizeBytes, messages, locale)
              )}
            </span>
            {!needsReattach && upload?.status === "failed" ? (
              <SharedTooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() =>
                      retryAttachmentUpload({
                        environmentId,
                        image: file,
                        draftTarget: attachmentDraftTarget,
                      })
                    }
                    disabled={!canOperateThread}
                    aria-label={gt`Retry upload for ${{ name: file.name }}`}
                  />
                }
                label={attachmentUploadFailureText(upload, messages)}
              >
                <RefreshIcon />
              </SharedTooltipTrigger>
            ) : null}
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => fileExits.exit(file.id, () => onRemoveFile(file.id))}
              aria-label={gt`Remove ${{ name: file.name }}`}
            >
              <XIcon />
            </Button>
          </div>
        );
      })}
    </div>
  );
}

export function ComposerFilePreviewDialog({
  file,
  onRemove,
  onPreviewFileIdChange,
}: {
  readonly file: ComposerFileAttachment;
  readonly onRemove: (fileId: string) => void;
  readonly onPreviewFileIdChange: (fileId: string | null) => void;
}) {
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const onClose = () => onPreviewFileIdChange(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup
        id={COMPOSER_FILE_PREVIEW_DIALOG_ID}
        onKeyDown={(event) => passFindToCode(event, keybindings)}
        {...composerFloatingLayerProps}
        className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{file.name}</DialogTitle>
        <AttachmentFilePreview
          key={file.id}
          name={file.name}
          mimeType={file.mimeType}
          sizeBytes={file.sizeBytes}
          file={file.file}
          origin={gt({ context: "where an attachment comes from: the unsent message" })`Draft`}
          {...(file.uploadedAttachmentId && file.uploadEnvironmentId
            ? {
                asset: {
                  environmentId: file.uploadEnvironmentId,
                  attachmentId: file.uploadedAttachmentId,
                },
              }
            : {})}
          onRemove={() => {
            onRemove(file.id);
            onClose();
          }}
          onClose={onClose}
        />
      </DialogPopup>
    </Dialog>
  );
}

/** Thumbnails beside the single-line prompt while the composer rests. */
export function ComposerRestingImagePreviews({
  images,
  allImages,
  resolvedTheme,
  onExpandImage,
  onSaveImageEdit,
  onShowMore,
}: {
  readonly images: ReadonlyArray<ComposerImageAttachment>;
  readonly allImages: ReadonlyArray<ComposerImageAttachment>;
  readonly resolvedTheme: "light" | "dark";
  readonly onSaveImageEdit: (imageId: string, file: File) => Promise<EditedImage | null>;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  readonly onShowMore: () => void;
}) {
  const gt = useGT();
  const counts = getRestingComposerImagePreviewCounts(images.length);
  const visibleImages = images.slice(0, counts.visibleCount);
  return (
    <div data-chat-composer-resting-images="true" className="flex shrink-0 items-center gap-1 ps-1">
      {visibleImages.map((image) => (
        <button
          key={image.id}
          type="button"
          className="relative size-7 shrink-0 cursor-zoom-in overflow-hidden rounded-md border border-border/70 bg-muted/60"
          aria-label={gt`Preview ${{ name: image.name }}`}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            const preview = buildExpandedImagePreview(allImages, image.id, onSaveImageEdit);
            if (preview) onExpandImage(preview);
          }}
        >
          {image.previewUrl ? (
            <ComposerImageThumbnail
              file={image.file}
              alt=""
              className="size-full object-cover"
              fallback={
                isHeicImageFile({ name: image.name, type: image.mimeType }) ? (
                  <AttachmentImage
                    name={image.name}
                    mimeType={image.mimeType}
                    src={image.previewUrl}
                    alt=""
                    className="size-full object-cover"
                  />
                ) : (
                  <PierreEntryIcon
                    pathValue={image.name}
                    kind="file"
                    theme={resolvedTheme}
                    className="m-auto size-3.5"
                  />
                )
              }
            />
          ) : (
            <PierreEntryIcon
              pathValue={image.name}
              kind="file"
              theme={resolvedTheme}
              className="m-auto size-3.5"
            />
          )}
        </button>
      ))}
      {counts.overflowCount > 0 ? (
        <button
          type="button"
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border/70 bg-muted/60 font-medium text-secondary-label text-xs tabular-nums outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
          aria-label={gt`${plural({ count: counts.overflowCount }, { one: part`Show ${{ count: counts.overflowCount }} more image attachment`, other: part`Show ${{ count: counts.overflowCount }} more image attachments` })}`}
          onPointerDown={(event) => event.preventDefault()}
          onClick={onShowMore}
        >
          +{counts.overflowCount}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Attachments of the queued message being edited; they are already uploaded. Serves both
 * server-queued runs and outbox messages, which share the `{attachment, url}` shape.
 */
export function ComposerQueuedAttachmentRow({
  attachmentExits,
  onRemove,
}: {
  readonly attachmentExits: AttachmentExits<{
    readonly attachment: ChatAttachment;
    readonly url: string | null;
  }>;
  readonly onRemove: (attachmentId: string) => void;
}) {
  const gt = useGT();
  return (
    <div className="mb-3 flex flex-wrap gap-2">
      {attachmentExits.items.map(({ attachment, url }) => (
        <div
          key={attachment.id}
          {...attachmentExits.presence(attachment.id)}
          className={cn(
            "relative h-16 w-16 overflow-hidden rounded-lg border border-border/80 bg-background",
            COMPOSER_ATTACHMENT_PRESENCE_CLASS,
          )}
        >
          {attachment.type === "image" && url ? (
            <img src={url} alt={attachment.name} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center px-1 text-center text-3xs text-secondary-label">
              {attachment.name}
            </div>
          )}
          <Button
            variant="media-close"
            size="icon-xs"
            className="absolute right-1 top-1 pointer-coarse:after:hidden"
            onClick={() => attachmentExits.exit(attachment.id, () => onRemove(attachment.id))}
            aria-label={gt`Remove ${{ name: attachment.name }}`}
          >
            <XIcon />
          </Button>
        </div>
      ))}
    </div>
  );
}

// Kept outside the composer footer: on mobile the picker blurs the editor and the
// footer unmounts, and a detached input never delivers its change event.
export function ComposerAttachInput({
  ref,
  onPickFiles,
}: {
  readonly ref: Ref<HTMLInputElement>;
  readonly onPickFiles: (files: File[]) => void;
}) {
  return (
    <input
      ref={ref}
      type="file"
      multiple
      className="hidden"
      onChange={(event) => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        onPickFiles(files);
      }}
    />
  );
}

export function ComposerAttachButton({
  onOpenPicker,
  onPickFolder,
  onAddSecret,
}: {
  readonly onOpenPicker: () => void;
  /** Present when a folder can be attached; the button then opens a menu. */
  readonly onPickFolder?: (() => void) | undefined;
  /** Present when the environment can keep a key out of chat; the button then opens a menu. */
  readonly onAddSecret?: (() => void) | undefined;
}) {
  const gt = useGT();
  const icon = <PaperclipIcon />;
  if (onPickFolder === undefined && onAddSecret === undefined) {
    return (
      <SharedTooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onPointerDown={(event) => event.preventDefault()}
            onClick={onOpenPicker}
            aria-label={gt`Attach files`}
          />
        }
        label={
          <>
            <T>Attach files</T>
          </>
        }
      >
        {icon}
      </SharedTooltipTrigger>
    );
  }
  const label =
    onAddSecret === undefined
      ? gt`Attach files or a folder`
      : onPickFolder === undefined
        ? gt`Attach files or a secret`
        : gt`Attach`;
  return (
    <Menu>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={<Button type="button" variant="ghost" size="icon-sm" aria-label={label} />}
          />
        }
        label={label}
      >
        {icon}
      </SharedTooltipTrigger>
      <MenuPopup align="end" {...composerFloatingLayerProps}>
        <MenuItem onClick={onOpenPicker}>
          <FileIcon />
          <T context="attach menu item, opens a file picker">Files…</T>
        </MenuItem>
        {onPickFolder ? (
          <MenuItem onClick={onPickFolder}>
            <FolderIcon />
            <T context="attach menu item, opens a folder picker">Folder…</T>
          </MenuItem>
        ) : null}
        {onAddSecret ? (
          <MenuItem onClick={onAddSecret}>
            <KeyRoundIcon />
            <T context="attach menu item, opens a dialog to add an API key or password to the message">
              Secret…
            </T>
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
