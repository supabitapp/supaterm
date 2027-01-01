import {
  type AttachmentAddition,
  beginAttachmentAddition,
  endAttachmentAddition,
  insertInAddedOrder,
} from "@supaterm/client-runtime/state/attachments";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { TextInputWrapper } from "expo-paste-input";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import Animated, { FadeOut } from "react-native-reanimated";
import * as Dialog from "../../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { KeyboardSheetBody } from "../../components/ui/KeyboardSheetBody";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { ControlPill } from "../../components/ui/ControlPill";
import { ComposerAttachmentButton } from "../threads/ComposerAttachmentButton";
import type { ComposerMediaSource, DraftComposerImageAttachment } from "../../lib/composerImages";
import { convertPastedImagesToAttachments, pickComposerImages } from "../../lib/composerImages";
import { loadResizeImageAttachments } from "../../state/preferences";
import { useNativePaste } from "../../lib/useNativePaste";
import { scheduleUnusedComposerAttachmentCleanup } from "../../state/use-composer-drafts";
import { setPendingConnectionError } from "../../state/use-remote-environment-registry";
import { appendReviewCommentToDraft } from "../../state/use-thread-composer-state";
import {
  clearReviewCommentTarget,
  finishReviewCommentTarget,
  formatReviewSelectedRangeLabel,
  reviewCommentComposerDraft,
  reviewCommentRangeText,
  getReviewUnifiedLineNumber,
  getSelectedReviewCommentLines,
  useReviewCommentTarget,
} from "./reviewCommentSelection";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { basename, parentDirectory } from "../files/filePath";
import { ReviewSnippet } from "./ReviewSnippet";
import { highlightReviewSelectedLines } from "./highlightReviewSelectedLines";
import type { ReviewRenderableLineRow } from "./reviewModel";
import { T, useGT, useMessages } from "gt-react-native";

/** The half line shows that the rest scrolls. */
const SNIPPET_MAX_LINES = 4.5;
const NO_LINES: ReadonlyArray<ReviewRenderableLineRow> = [];
const NO_HIGHLIGHTS: ReturnType<typeof highlightReviewSelectedLines> = {};

type ReviewCommentComposerSheetProps = StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}>;

export function ReviewCommentComposerSheet(props: ReviewCommentComposerSheetProps) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { themeAppearance: selectedTheme } = useAppearancePreferences();
  const target = useReviewCommentTarget();
  const { codeSurface } = useAppearanceCodeSurface();
  const { environmentId, threadId } = props.route.params;
  const [commentText, setCommentText] = useState("");
  const [pickingImages, setPickingImages] = useState(false);
  const [attachments, setAttachments] = useState<ReadonlyArray<DraftComposerImageAttachment>>([]);
  const attachmentsRef = useRef(attachments);
  const isMountedRef = useRef(true);
  // Store file references before React commits, so closing the sheet can release them.
  const replaceAttachments = (next: ReadonlyArray<DraftComposerImageAttachment>) => {
    attachmentsRef.current = next;
    setAttachments(next);
  };
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- releases owned image files when the sheet unmounts
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      scheduleUnusedComposerAttachmentCleanup(attachmentsRef.current);
    };
  }, []);

  function appendImages(
    images: ReadonlyArray<DraftComposerImageAttachment>,
    addition: AttachmentAddition,
  ): void {
    if (!isMountedRef.current) {
      scheduleUnusedComposerAttachmentCleanup(images);
      return;
    }
    if (images.length > 0) {
      replaceAttachments(insertInAddedOrder(attachmentsRef.current, images, addition));
    }
  }
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);

  const { selectedLines, highlightedLinesById } = useMemo(() => {
    if (!target) return { selectedLines: NO_LINES, highlightedLinesById: NO_HIGHLIGHTS };
    const lines = getSelectedReviewCommentLines(target);
    return {
      selectedLines: lines,
      highlightedLinesById: highlightReviewSelectedLines({
        filePath: target.filePath,
        lines,
        theme: selectedTheme,
      }),
    };
  }, [selectedTheme, target]);
  const canQuote = !pickingImages && target !== null && !!environmentId && !!threadId;
  const hasComment = commentText.trim().length > 0;
  const selectionLabel = target
    ? reviewCommentRangeText(formatReviewSelectedRangeLabel(target), m)
    : "";
  const dismissComposer = () => {
    clearReviewCommentTarget();
    navigation.goBack();
  };
  const handleNativePaste = useNativePaste((uris) => {
    const addition = beginAttachmentAddition();
    void (async () => {
      const result = await convertPastedImagesToAttachments({
        uris,
        existingCount: attachmentsRef.current.length,
        resizeImages: await loadResizeImageAttachments(),
      }).catch((error: unknown) => {
        console.error("[review comment] error converting pasted images", error);
        return null;
      });
      if (result === null) return;
      appendImages(result.attachments, addition);
      if (result.error && isMountedRef.current) {
        Dialog.alert(gt`Could not paste image`, result.error);
      }
    })().finally(() => endAttachmentAddition(addition));
  });

  function handlePickImages(source: ComposerMediaSource): Promise<void> {
    setPickingImages(true);
    const addition = beginAttachmentAddition();
    return loadResizeImageAttachments()
      .then((resizeImages) =>
        pickComposerImages({
          source,
          existingCount: attachmentsRef.current.length,
          resizeImages,
        }),
      )
      .then((result) => {
        appendImages(result.images, addition);
        if (result.error && isMountedRef.current) {
          setPendingConnectionError(result.error);
        }
      })
      .finally(() => {
        endAttachmentAddition(addition);
        setPickingImages(false);
      });
  }

  const addToDraft = () => {
    if (!canQuote) {
      return;
    }

    if (
      !appendReviewCommentToDraft(
        {
          environmentId,
          threadId,
          draft: reviewCommentComposerDraft(target, commentText),
          attachments: attachmentsRef.current,
        },
        m,
      )
    ) {
      return;
    }
    scheduleUnusedComposerAttachmentCleanup(attachmentsRef.current);
    replaceAttachments([]);
    finishReviewCommentTarget(hasComment ? "comment" : "quote");
    navigation.goBack();
  };

  const directory = target ? parentDirectory(target.filePath) : "";

  return (
    <View className="flex-1 bg-sheet">
      <SheetHeader
        title={target ? basename(target.filePath) : gt`Add Comment`}
        {...(target
          ? { subtitle: directory ? `${selectionLabel} · ${directory}` : selectionLabel }
          : {})}
        onClose={dismissComposer}
      />
      <KeyboardSheetBody
        toolbar={
          target ? (
            <>
              <ComposerAttachmentButton disabled={pickingImages} onPickMedia={handlePickImages}>
                <ControlPill
                  disabled={pickingImages}
                  accessibilityLabel={gt`Add image`}
                  icon="plus"
                />
              </ComposerAttachmentButton>
              <View className="flex-1" />
              <ControlPill
                label={
                  hasComment
                    ? gt({ context: "verb, submit button" })`Comment`
                    : gt({ context: "verb, quotes selected code into the prompt" })`Quote`
                }
                variant={hasComment ? "primary" : "pill"}
                disabled={!canQuote}
                onPress={addToDraft}
              />
            </>
          ) : undefined
        }
      >
        {!target ? (
          <View className="rounded-[22px] border border-border bg-card px-4 py-5">
            <Text className="text-base font-supaterm-bold text-foreground">
              <T>No selection</T>
            </Text>
            <Text className="mt-1 text-sm leading-normal text-foreground-muted">
              <T>Select a diff line or range first.</T>
            </Text>
          </View>
        ) : (
          <View className="min-h-0 flex-1 gap-4">
            <ScrollView
              bounces={false}
              keyboardShouldPersistTaps="always"
              className="shrink grow-0 rounded-xl border-continuous bg-subtle"
              style={{ maxHeight: codeSurface.rowHeight * SNIPPET_MAX_LINES + 8 }}
            >
              <ReviewSnippet
                lines={selectedLines.map((line) => ({
                  id: line.id,
                  lineNumber: getReviewUnifiedLineNumber(line),
                  change: line.change,
                  content: line.content,
                  tokens: highlightedLinesById[line.id] ?? null,
                }))}
              />
            </ScrollView>

            <View className="min-h-20 flex-1 px-1">
              <TextInputWrapper onPaste={handleNativePaste} style={{ flex: 1, minHeight: 0 }}>
                <TextInput
                  autoFocus
                  multiline
                  scrollEnabled
                  accessibilityLabel={gt({ context: "noun, field label" })`Comment`}
                  placeholder={gt`Leave a comment`}
                  textAlignVertical="top"
                  value={commentText}
                  onChangeText={setCommentText}
                  className="h-full min-h-0 flex-1 border-0 bg-transparent px-0 py-0 font-sans text-base"
                />
              </TextInputWrapper>
            </View>
            {attachments.length > 0 ? (
              <Animated.View className="px-1 pb-2" exiting={FadeOut.duration(120)}>
                <ComposerAttachmentStrip
                  attachments={attachments}
                  imageBorderRadius={16}
                  imageSize={60}
                  onPressPreview={setPreviewFile}
                  removeButtonPlacement="gutter"
                  onRemove={(imageId) => {
                    const current = attachmentsRef.current;
                    const removed = current.find((image) => image.id === imageId);
                    replaceAttachments(current.filter((image) => image.id !== imageId));
                    if (removed) {
                      scheduleUnusedComposerAttachmentCleanup([removed]);
                    }
                  }}
                />
              </Animated.View>
            ) : null}
          </View>
        )}
      </KeyboardSheetBody>
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
    </View>
  );
}
