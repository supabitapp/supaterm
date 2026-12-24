import { part, plural, useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import type { NativeSyntheticEvent } from "react-native";
import { useNavigation } from "@react-navigation/native";
import * as Arr from "effect/Array";
import * as Function from "effect/Function";
import * as Result from "effect/Result";

import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appendReviewCommentToDraft } from "../../state/use-thread-composer-state";
import {
  buildReviewCommentTarget,
  clearReviewCommentTarget,
  completeReviewCommentRange,
  formatReviewSelectedRangeLabel,
  getSelectedReviewCommentLines,
  nextReviewSheetId,
  reviewCommentComposerDraft,
  reviewCommentRangeText,
  reviewCommentSelectionScope,
  selectReviewCommentAnchor,
  setReviewCommentTarget,
  startReviewCommentRange,
  useReviewCommentSelection,
} from "./reviewCommentSelection";
import type { ReviewSectionItem } from "./reviewModel";
import type {
  NativeReviewDiffCommentTarget,
  NativeReviewDiffData,
} from "./nativeReviewDiffAdapter";

export type ReviewSelectionActionState =
  | { readonly kind: "pending"; readonly title: string }
  | {
      readonly kind: "selected";
      readonly title: string;
      readonly subtitle: string;
      readonly onOpenComment: () => void;
      readonly onQuote: () => void;
    };

type ReviewSelectionInput = {
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
} & (
  | {
      readonly selectionMode: "file";
      readonly selectedSection: {
        readonly id: string;
        readonly title: string;
        readonly diff: string;
        readonly getCommentTarget: (rowId: string) => NativeReviewDiffCommentTarget | undefined;
      } | null;
    }
  | {
      readonly selectionMode: "diff";
      readonly selectedSection: ReviewSectionItem | null;
      readonly nativeReviewDiffData: NativeReviewDiffData;
    }
);

export function useReviewCommentSelectionController(input: ReviewSelectionInput) {
  const { environmentId, selectedSection, selectionMode, threadId } = input;
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const [sheetId] = useState(nextReviewSheetId);
  const [quotedToastCount, setQuotedToastCount] = useState(0);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- auto-dismisses the quote confirmation toast after a short delay
  useEffect(() => {
    if (quotedToastCount === 0) return;
    const timer = setTimeout(() => setQuotedToastCount(0), 2200);
    return () => clearTimeout(timer);
  }, [quotedToastCount]);
  // Scoping the selection to this sheet, thread, section and diff drops it when the sheet
  // reopens, either changes, or a section comes back with different lines.
  const scope = reviewCommentSelectionScope(
    sheetId,
    environmentId && threadId ? scopedThreadKey(environmentId, threadId) : null,
    selectedSection === null
      ? null
      : {
          id: selectedSection.id,
          content:
            selectionMode === "file"
              ? selectedSection.diff
              : (selectedSection.source?.diffHash ?? selectedSection.diff),
        },
  );
  const { target: activeCommentTarget, pending: pendingRange } = useReviewCommentSelection(scope);
  const hasActiveTarget =
    activeCommentTarget !== null &&
    (selectionMode === "file" || activeCommentTarget.startIndex !== activeCommentTarget.endIndex);

  const openReviewCommentSheet = () => {
    if (!environmentId || !threadId) {
      return;
    }

    navigation.navigate("ThreadReviewComment", {
      environmentId,
      threadId,
    });
  };

  const quoteActiveTarget = () => {
    if (!activeCommentTarget || !environmentId || !threadId) {
      return;
    }

    if (
      !appendReviewCommentToDraft(
        {
          environmentId,
          threadId,
          draft: reviewCommentComposerDraft(activeCommentTarget, ""),
        },
        messages,
      )
    ) {
      return;
    }
    clearReviewCommentTarget();
    setQuotedToastCount((count) => count + 1);
  };

  const selectedRowIds = hasActiveTarget
    ? Function.pipe(
        getSelectedReviewCommentLines(activeCommentTarget),
        Arr.filterMap((line) => {
          const rowId =
            input.selectionMode === "file"
              ? line.id
              : input.nativeReviewDiffData.rowIdByCommentLineId.get(line.id);
          return rowId ? Result.succeed(rowId) : Result.failVoid;
        }),
      )
    : pendingRange
      ? [pendingRange.rowId]
      : [];

  const selectionAction: ReviewSelectionActionState | null = hasActiveTarget
    ? (() => {
        const rangeText = reviewCommentRangeText(
          formatReviewSelectedRangeLabel(activeCommentTarget),
          messages,
        );
        const lineCount = activeCommentTarget.endIndex - activeCommentTarget.startIndex + 1;
        return {
          kind: "selected",
          title: rangeText,
          subtitle:
            selectionMode === "file" && lineCount === 1
              ? gt`Tap another line to select a range`
              : gt`${plural(
                  { count: lineCount },
                  {
                    one: part`${{ count: lineCount }} line`,
                    other: part`${{ count: lineCount }} lines`,
                  },
                )}`,
          onOpenComment: openReviewCommentSheet,
          onQuote: quoteActiveTarget,
        };
      })()
    : pendingRange
      ? {
          kind: "pending",
          title: gt`Select range end`,
        }
      : null;

  const pressLine = (rowId: string | undefined, gesture: "tap" | "longPress" | undefined) => {
    if (!selectedSection || scope === null || !rowId) {
      return;
    }

    const target =
      input.selectionMode === "file"
        ? input.selectedSection?.getCommentTarget(rowId)
        : input.nativeReviewDiffData.commentTargetsByRowId.get(rowId);
    if (!target) {
      return;
    }

    if (gesture !== "longPress" && pendingRange?.filePath === target.filePath) {
      if (
        selectionMode === "file" &&
        activeCommentTarget?.startIndex === target.lineIndex &&
        activeCommentTarget.endIndex === target.lineIndex
      ) {
        clearReviewCommentTarget();
        return;
      }
      completeReviewCommentRange(
        scope,
        buildReviewCommentTarget(pendingRange, pendingRange.lineIndex, target.lineIndex),
      );
      return;
    }

    const anchor = {
      ...target,
      sectionId: selectedSection.id,
      sectionTitle: selectedSection.title,
      rowId,
    };
    if (selectionMode === "diff" && gesture === "longPress") {
      startReviewCommentRange(scope, anchor);
      return;
    }
    const singleLine = buildReviewCommentTarget(anchor, target.lineIndex, target.lineIndex);
    if (selectionMode === "file") {
      selectReviewCommentAnchor(scope, anchor, singleLine);
      return;
    }
    setReviewCommentTarget(scope, singleLine);
    openReviewCommentSheet();
  };

  const onPressLine = (
    event: NativeSyntheticEvent<{
      readonly rowId?: string;
      readonly gesture?: "tap" | "longPress";
    }>,
  ) => {
    pressLine(event.nativeEvent.rowId, event.nativeEvent.gesture);
  };

  return {
    selectedRowIds,
    showQuoteConfirmation: quotedToastCount > 0,
    selectionAction,
    pressLine,
    onPressLine,
    clearSelection: clearReviewCommentTarget,
  };
}
