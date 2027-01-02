import { FilePreviewGallery, useFilePreviewGallery } from "./ui/FilePreviewGallery";
import { composerImageGallery } from "../lib/composerImageGallery";
import { SymbolView } from "./ui/AppSymbol";
import { attachmentUploadActivity } from "@supaterm/client-runtime/upload-progress";
import { AttachmentUploadProgress } from "./AttachmentUploadProgress";
import { imageMimeType } from "@supaterm/shared/image";
import { videoMimeType } from "@supaterm/shared/video";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { Paths } from "expo-file-system";
import { Image, Pressable, ScrollView, View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";

import { AppText as Text } from "./ui/AppText";
import { AppActivityIndicator } from "./ui/AppActivityIndicator";
import { MaterializedPreviewKey, materializedPreviewAtom } from "../lib/composerImagePreview";
import { PierreEntryIcon } from "./PierreEntryIcon";
import {
  isFileBackedComposerAttachment,
  type DraftComposerAttachment,
  type DraftComposerFileAttachment,
  type DraftComposerImageAttachment,
} from "../lib/composerImages";
import { resolveOwnedComposerAttachmentFileUri } from "../lib/composerAttachmentFiles";
import { rememberDraftImage } from "../lib/sentImageHandoff";
import { VideoAttachmentTile } from "./VideoAttachmentTile";
import { type MediaActionsSource } from "../lib/mediaActionsSource";
import { PresentationSource } from "./ui/NativePresentation";
import type { FilePreviewSource } from "./ui/FilePreviewModal";
import { isPdfFile } from "../lib/filePreview";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  retryComposerAttachmentUpload,
  useComposerAttachmentUploadState,
} from "../state/composer-attachment-uploads";
import { useGT, useMessages } from "gt-react-native";
import { resolveMarkedText } from "@supaterm/client-runtime/errors";

export interface ComposerAttachmentStripProps {
  readonly environmentId?: EnvironmentId;
  readonly uploadConnected?: boolean;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly onRemove: (imageId: string) => void;
  readonly onPressPreview?: (source: FilePreviewSource) => void;
  readonly onPressVideo?: (
    attachment: DraftComposerFileAttachment,
    sourceIdentifier: string,
  ) => void;
  readonly onPressDocument?: (attachment: DraftComposerFileAttachment) => void;
  readonly imageSize?: number;
  readonly imageBorderRadius?: number;
  readonly removeButtonPlacement?: "overlay" | "gutter";
  /** Pasted images still being prepared, shown as placeholders after the attachments. */
  readonly pendingImageCount?: number;
}

type ComposerAttachmentThumbnailProps = {
  readonly environmentId?: EnvironmentId;
  readonly uploadConnected?: boolean;
  readonly attachment: DraftComposerAttachment;
  readonly size: number;
  readonly borderRadius: number;
  readonly compact?: boolean;
  readonly onPressPreview?: (source: FilePreviewSource) => void;
  readonly onPressVideo?: (
    attachment: DraftComposerFileAttachment,
    sourceIdentifier: string,
  ) => void;
  readonly onPressDocument?: (attachment: DraftComposerFileAttachment) => void;
};

export function ComposerAttachmentThumbnail(props: ComposerAttachmentThumbnailProps) {
  const gt = useGT();
  const m = useMessages();
  const upload = useComposerAttachmentUploadState(props.environmentId, props.attachment.id);
  const activity =
    props.environmentId && props.uploadConnected !== undefined
      ? attachmentUploadActivity({
          environmentId: props.environmentId,
          connected: props.uploadConnected,
          attachments: [props.attachment],
          statusFor: () => upload,
        })
      : null;
  return (
    <View style={{ width: props.size, height: props.size }}>
      <ComposerAttachmentContent
        {...props}
        hasOverlay={activity !== null || upload?.status === "failed"}
      />
      {upload?.status === "failed" ? (
        <>
          <View
            pointerEvents="none"
            className="absolute inset-0 border-2 border-danger-foreground"
            style={{ borderRadius: props.borderRadius }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Retry uploading ${{ name: props.attachment.name }}`}
            accessibilityHint={
              upload.i18nMessage ? resolveMarkedText(upload.i18nMessage, m) : upload.reason
            }
            onPress={() =>
              props.environmentId &&
              retryComposerAttachmentUpload(props.environmentId, props.attachment.id)
            }
            hitSlop={10}
            className="absolute bottom-1 left-1 flex-row items-center gap-1 rounded-full bg-black/75 px-1.5 py-1"
          >
            <SymbolView name="arrow.clockwise" size={12} tintColor="#ffffff" type="monochrome" />
            {!props.compact ? <Text className="text-2xs text-white">{gt`Retry`}</Text> : null}
          </Pressable>
        </>
      ) : activity !== null ? (
        <AttachmentUploadProgress
          activity={activity}
          name={props.attachment.name}
          compact={props.compact}
        />
      ) : null}
    </View>
  );
}

/** Fabric re-parses URLs each layout; large data URLs can stall and abort commits. */
const INLINE_PREVIEW_FALLBACK_MAX_CHARS = 256_000;

const noMaterializedPreview = Atom.make(AsyncResult.initial<string | null>()).pipe(
  Atom.withLabel("composer-image-preview:none"),
);

function useComposerImagePreviewUri(attachment: DraftComposerImageAttachment): string | null {
  const { fileUri, previewUri } = attachment;
  const inlinePreview = fileUri === undefined && previewUri.startsWith("data:");
  const materialized = useAtomValue(
    inlinePreview
      ? materializedPreviewAtom(new MaterializedPreviewKey(attachment))
      : noMaterializedPreview,
  );
  if (fileUri !== undefined) {
    // Reinstalls move the app container, so a stored file URI may point at the old one.
    const owned = resolveOwnedComposerAttachmentFileUri(fileUri, Paths.document.uri);
    if (owned !== null) return owned;
    return previewUri.startsWith("data:") ? fileUri : previewUri;
  }
  if (inlinePreview) {
    if (!AsyncResult.isSuccess(materialized)) return null;
    return (
      materialized.value ??
      (previewUri.length <= INLINE_PREVIEW_FALLBACK_MAX_CHARS ? previewUri : null)
    );
  }
  return previewUri;
}

function ComposerImageAttachment(
  props: ComposerAttachmentThumbnailProps & { readonly attachment: DraftComposerImageAttachment },
) {
  const gt = useGT();
  const { attachment } = props;
  const withGallery = useFilePreviewGallery();
  const style = { width: props.size, height: props.size, borderRadius: props.borderRadius };
  const previewUri = useComposerImagePreviewUri(attachment);
  const sourceIdentifier = `draft-image:${attachment.id}`;
  return (
    <PresentationSource identifier={sourceIdentifier}>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={gt`Open ${{ name: attachment.name }}`}
        disabled={!props.onPressPreview}
        onPress={() =>
          props.onPressPreview?.(
            withGallery(
              isFileBackedComposerAttachment(attachment)
                ? { kind: "image", attachment, name: attachment.name, sourceIdentifier }
                : {
                    kind: "image",
                    uri: attachment.dataUrl ?? attachment.previewUri,
                    name: attachment.name,
                    sourceIdentifier,
                  },
            ),
          )
        }
      >
        <Image
          source={previewUri === null ? undefined : { uri: previewUri }}
          style={style}
          className="bg-subtle"
          resizeMode="cover"
          onLoad={({ nativeEvent: { source } }) => {
            if (previewUri !== null)
              rememberDraftImage(attachment.id, {
                uri: previewUri,
                aspectRatio: source.width / source.height,
              });
          }}
        />
      </Pressable>
    </PresentationSource>
  );
}

function ComposerAttachmentContent(
  props: ComposerAttachmentThumbnailProps & { readonly hasOverlay: boolean },
) {
  const { attachment } = props;
  if (attachment.type === "image") {
    return <ComposerImageAttachment {...props} attachment={attachment} />;
  }
  // The document picker types every pick as a plain file, so a picture arrives here as one.
  if (imageMimeType(attachment) !== null) {
    const { source: _droppedSource, ...rest } = attachment;
    return (
      <ComposerImageAttachment
        {...props}
        attachment={{ ...rest, type: "image", previewUri: attachment.fileUri }}
      />
    );
  }
  const onPressVideo = props.onPressVideo;
  if (onPressVideo && videoMimeType(attachment) !== null) {
    return (
      <ComposerVideoAttachment
        {...props}
        compact={props.compact || props.hasOverlay}
        attachment={attachment}
        onPressVideo={onPressVideo}
      />
    );
  }
  return <ComposerFileAttachment {...props} attachment={attachment} />;
}

function ComposerFileAttachment(
  props: ComposerAttachmentThumbnailProps & {
    readonly attachment: DraftComposerFileAttachment;
    readonly hasOverlay: boolean;
  },
) {
  const gt = useGT();
  const { attachment } = props;
  const style = { width: props.size, height: props.size, borderRadius: props.borderRadius };
  const canPreview = isPdfFile(attachment) && props.onPressPreview !== undefined;
  const sourceIdentifier = `draft-file:${attachment.id}`;
  const onPressDocument = props.onPressDocument;
  return (
    <>
      <PresentationSource identifier={sourceIdentifier}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open ${{ name: attachment.name }}`}
          disabled={!canPreview && onPressDocument === undefined}
          onPress={() =>
            canPreview
              ? props.onPressPreview?.({
                  kind: "pdf",
                  name: attachment.name,
                  attachment,
                  sourceIdentifier,
                })
              : onPressDocument?.(attachment)
          }
          className={
            props.compact
              ? "items-center justify-center bg-subtle"
              : `items-center justify-center gap-1 bg-subtle px-2${props.hasOverlay ? " pb-4" : ""}`
          }
          style={style}
        >
          <PierreEntryIcon path={attachment.name} kind="file" size={props.compact ? 15 : 22} />
          {!props.compact ? (
            <Text
              className="w-full text-center text-2xs text-foreground"
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {attachment.name}
            </Text>
          ) : null}
        </Pressable>
      </PresentationSource>
    </>
  );
}

function ComposerVideoAttachment(props: {
  readonly attachment: DraftComposerFileAttachment;
  readonly size: number;
  readonly borderRadius: number;
  readonly compact?: boolean;
  readonly onPressVideo: (
    attachment: DraftComposerFileAttachment,
    sourceIdentifier: string,
  ) => void;
}) {
  const { attachment } = props;
  const sourceIdentifier = `draft:${attachment.id}`;
  const style = { width: props.size, height: props.size, borderRadius: props.borderRadius };
  const actionsSource: MediaActionsSource = {
    name: attachment.name,
    mimeType: videoMimeType(attachment) ?? attachment.mimeType,
    sourceIdentifier,
    attachment,
  };

  return (
    <VideoAttachmentTile
      name={attachment.name}
      sourceIdentifier={sourceIdentifier}
      thumbnailSource={attachment}
      compact={props.compact}
      preservesKeyboard
      onPress={() => props.onPressVideo(attachment, sourceIdentifier)}
      actionsSource={actionsSource}
      style={style}
    />
  );
}

const IMAGE_STACK_TRANSFORMS = [
  undefined,
  [{ translateX: -8 }, { translateY: -3 }, { rotate: "-15deg" }],
  [{ translateX: 8 }, { translateY: -3 }, { rotate: "15deg" }],
];

export function ComposerImageStack({
  attachments,
  environmentId,
  uploadConnected,
  onPressPreview,
}: Pick<
  ComposerAttachmentStripProps,
  "attachments" | "environmentId" | "uploadConnected" | "onPressPreview"
>) {
  const multiple = attachments.length > 1;
  return (
    <View className="ml-2 h-14 items-center justify-center" style={{ width: multiple ? 64 : 48 }}>
      {attachments.slice(0, IMAGE_STACK_TRANSFORMS.length).map((attachment, index) => (
        <View
          key={attachment.id}
          pointerEvents={index === 0 ? "auto" : "none"}
          accessibilityElementsHidden={index !== 0}
          importantForAccessibility={index === 0 ? "auto" : "no-hide-descendants"}
          className="absolute rounded-xl border-[1.5px] border-screen bg-screen"
          style={{
            zIndex: IMAGE_STACK_TRANSFORMS.length - index,
            transform: IMAGE_STACK_TRANSFORMS[index],
          }}
        >
          <ComposerAttachmentThumbnail
            environmentId={environmentId}
            uploadConnected={uploadConnected}
            attachment={attachment}
            size={44}
            borderRadius={10}
            compact
            onPressPreview={onPressPreview}
          />
        </View>
      ))}
      {multiple ? (
        <View
          pointerEvents="none"
          className="absolute bottom-0 right-0 z-10 h-[22px] min-w-[22px] items-center justify-center rounded-full border-[1.5px] border-screen bg-foreground px-1"
        >
          <Text className="text-2xs font-supaterm-bold text-screen">{attachments.length}</Text>
        </View>
      ) : null}
    </View>
  );
}

export function ComposerAttachmentStrip(props: ComposerAttachmentStripProps) {
  const gt = useGT();
  const gallery = composerImageGallery(props.attachments);
  const size = props.imageSize ?? 72;
  const radius = props.imageBorderRadius ?? 16;
  const removeButtonPlacement = props.removeButtonPlacement ?? "overlay";
  const removeButtonGutter = removeButtonPlacement === "gutter" ? 10 : 0;
  // Retry and Remove share a tile; below this size they only fit in opposite corners.
  const compact = size < 56;
  const removeButtonInset = removeButtonPlacement === "gutter" ? 0 : compact ? 2 : 4;

  const pendingImageCount = props.pendingImageCount ?? 0;
  if (props.attachments.length === 0 && pendingImageCount === 0) {
    return null;
  }

  return (
    <FilePreviewGallery value={gallery}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        className="grow-0"
      >
        <View className="flex-row gap-2.5">
          {props.attachments.map((attachment) => (
            <Animated.View
              key={attachment.id}
              className="relative"
              entering={FadeIn.duration(140)}
              exiting={FadeOut.duration(120)}
              layout={LinearTransition.duration(180)}
              style={{
                paddingTop: removeButtonGutter,
                paddingRight: removeButtonGutter,
              }}
            >
              <ComposerAttachmentThumbnail
                environmentId={props.environmentId}
                uploadConnected={props.uploadConnected}
                attachment={attachment}
                size={size}
                borderRadius={radius}
                compact={compact}
                onPressPreview={props.onPressPreview}
                onPressVideo={props.onPressVideo}
                onPressDocument={props.onPressDocument}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Remove ${{ name: attachment.name }}`}
                className="absolute h-[22px] w-[22px] items-center justify-center rounded-[11px] bg-black/55"
                style={{ top: removeButtonInset, right: removeButtonInset }}
                hitSlop={compact ? { top: 6, right: 6 } : 6}
                onPress={() => props.onRemove(attachment.id)}
              >
                <SymbolView
                  name="xmark"
                  size={9}
                  tintColor="#ffffff"
                  type="monochrome"
                  weight="bold"
                />
              </Pressable>
            </Animated.View>
          ))}
          {Array.from({ length: pendingImageCount }, (_, index) => (
            <View
              key={`pending-${index}`}
              accessibilityLabel={gt`Preparing pasted image`}
              className="items-center justify-center bg-subtle"
              style={{
                width: size,
                height: size,
                borderRadius: radius,
                marginTop: removeButtonGutter,
              }}
            >
              <AppActivityIndicator />
            </View>
          ))}
        </View>
      </ScrollView>
    </FilePreviewGallery>
  );
}
