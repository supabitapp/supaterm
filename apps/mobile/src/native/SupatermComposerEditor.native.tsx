import { PASTED_TEXT_ATTACHMENT_THRESHOLD_BYTES } from "@supaterm/client-runtime/text-paste";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@supaterm/contracts/chatAttachment";
import { collectComposerInlineTokens } from "@supaterm/shared/composerInlineTokens";
import { composerSkillLabels } from "../lib/composerContext";
import { composerEditorChips } from "../lib/composerEditorChips";
import { DEFAULT_COMPOSER_ENTER_BEHAVIOR } from "../lib/composerEnterBehavior";
import { requireNativeView } from "expo";
import { TextInputWrapper } from "expo-paste-input";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";
import { Platform, StyleSheet } from "react-native";

import { MOBILE_TYPOGRAPHY } from "../lib/typography";
import { useNativePaste } from "../lib/useNativePaste";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useUniwindTheme } from "../lib/useUniwindTheme";
import { createNativeComposerTheme } from "../lib/nativeComposerTheme";
import {
  acknowledgeComposerNativeEvent,
  assumeComposerControlledState,
  isComposerNativeEcho,
  pruneAcknowledgedComposerNativeEvents,
  resolveComposerControlledEventCount,
  type ComposerNativeEventSnapshot,
} from "./composerEditorRevision";
import type { ComposerEditorProps, ComposerEditorSelection } from "./SupatermComposerEditor.types";
import { useMessages } from "gt-react-native";

const NATIVE_MODULE_NAME = "SupatermComposerEditor";
const EMPTY_SKILLS: NonNullable<ComposerEditorProps["skills"]> = [];

type NativeEditorEvent = NativeSyntheticEvent<{
  readonly dictationId?: number;
  readonly value: string;
  readonly selection: ComposerEditorSelection;
  readonly eventCount: number;
}>;

type NativePasteImagesEvent = NativeSyntheticEvent<{
  readonly uris: ReadonlyArray<string>;
}>;

type NativePasteTextEvent = NativeSyntheticEvent<
  NativeEditorEvent["nativeEvent"] & { readonly text: string }
>;

interface NativeComposerEditorRef {
  readState?: () => Promise<
    NativeEditorEvent["nativeEvent"] & { readonly pasteEventCount: number }
  >;
  focus: () => Promise<void>;
  blur: () => Promise<void>;
  setSelection: (start: number, end: number) => Promise<void>;
}

interface NativeComposerEditorProps extends ViewProps {
  readonly ref?: Ref<NativeComposerEditorRef>;
  readonly controlledDocumentJson: string;
  readonly clipboardFragment: string;
  readonly themeJson: string;
  readonly placeholder: string;
  readonly placeholderHint: string;
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly contentInsetVertical: number;
  readonly singleLineCentered: boolean;
  readonly editable: boolean;
  readonly readOnly: boolean;
  readonly scrollEnabled: boolean;
  readonly autoFocus: boolean;
  readonly autoCorrect: boolean;
  readonly spellCheck: boolean;
  readonly enterBehavior: string;
  readonly submitEnabled: boolean;
  readonly onComposerChange: (event: NativeEditorEvent) => void;
  readonly onComposerSelectionChange?: (event: NativeEditorEvent) => void;
  readonly onComposerPasteImages?: (event: NativePasteImagesEvent) => void;
  readonly onComposerContextPress?: (
    event: NativeSyntheticEvent<{ source: string; start: number; end: number }>,
  ) => void;
  readonly onComposerPasteContext?: (
    event: NativePasteTextEvent & NativeSyntheticEvent<{ fragment: string; html: string }>,
  ) => void;
  readonly textPasteThresholdBytes: number;
  readonly maxInputChars: number;
  readonly onComposerPasteText?: (event: NativePasteTextEvent) => void;
  readonly onComposerFocus?: () => void;
  readonly onComposerBlur?: () => void;
  readonly onComposerContentSizeChange?: (
    event: NativeSyntheticEvent<{ readonly width: number; readonly height: number }>,
  ) => void;
  readonly onComposerSubmit?: (event: NativeSyntheticEvent<{ alternate: boolean }>) => void;
}

const NativeView = requireNativeView<NativeComposerEditorProps>(NATIVE_MODULE_NAME);

// A view command rejects with "Unable to find the view" when the composer's native view is
// unmounted, which can happen while an open question hides the composer slot. There is nothing
// to act on then.
function settleViewCommand(command: Promise<void> | undefined): void {
  command?.catch(() => undefined);
}

export function ComposerEditor({
  ref,
  skills = EMPTY_SKILLS,
  selection,
  style,
  textStyle,
  onChangeText,
  onSelectionChange,
  onPasteImages,
  onPasteText,
  onFocus,
  onBlur,
  onContentSizeChange,
  onSubmit,
  contentInsetVertical = 0,
  ...props
}: ComposerEditorProps) {
  const messages = useMessages();
  const locale = useFormattingLocale();
  const nativeRef = useRef<NativeComposerEditorRef>(null);
  const mostRecentEventCountRef = useRef(0);
  const [mostRecentEventCount, setMostRecentEventCount] = useState(0);
  const [, forceNativeEventRender] = useState(0);
  // The native editor mounts empty, so the snapshot history starts empty: the
  // first controlled payload must be a non-echo so a restored draft (or a
  // recycled native view) is applied rather than skipped.
  const nativeEventSnapshotsRef = useRef<ComposerNativeEventSnapshot[]>([]);
  const [confirmedTokens, setConfirmedTokens] = useState(() => ({
    value: props.value,
    tokens: collectComposerInlineTokens(props.value),
  }));
  const inlineTokens =
    confirmedTokens.value === props.value
      ? confirmedTokens.tokens
      : collectComposerInlineTokens(props.value, {
          preserveTrailingFrom: confirmedTokens.tokens,
        });
  if (inlineTokens !== confirmedTokens.tokens) {
    setConfirmedTokens({ value: props.value, tokens: inlineTokens });
  }
  const theme = useUniwindTheme();
  const handlePaste = useNativePaste((uris) => onPasteImages?.(uris));

  const skillLabels = useMemo(() => composerSkillLabels(skills), [skills]);
  const chipTextColor = createNativeComposerTheme(theme).text;
  const tokensJson = useMemo(() => {
    return JSON.stringify(
      composerEditorChips({
        text: props.value,
        tokens: inlineTokens,
        skillLabels,
        context: props.context,
        theme,
        textColor: chipTextColor,
        resolve: messages,
        locale,
      }),
    );
  }, [
    inlineTokens,
    props.value,
    props.context,
    skillLabels,
    theme,
    chipTextColor,
    messages,
    locale,
  ]);
  // Every render resolves against the snapshot history, so a render whose
  // (value, selection) lags the acknowledged native state is stamped behind
  // the native revision and rejected by the editor instead of re-applying a
  // stale caret or stale text mid-typing.
  /* oxlint-disable react/refs -- Native controlled edits must reconcile against the last acknowledged native event before sending the next payload. */
  // A rebase can produce the same text as a previously rejected update, at a newer caret revision.
  const dictationId = props.dictationEdit?.idFor(props.value);
  const controlledEventCount =
    dictationId !== undefined
      ? mostRecentEventCount
      : resolveComposerControlledEventCount(
          props.value,
          selection ?? null,
          mostRecentEventCount,
          nativeEventSnapshotsRef.current,
        );
  const acknowledgesLatestNativeEvent = isComposerNativeEcho(
    props.value,
    selection ?? null,
    mostRecentEventCount,
    // oxlint-disable-next-line react/refs -- echo detection compares against the native events seen so far, read during render on purpose
    nativeEventSnapshotsRef.current,
  );
  const isNativeEcho =
    dictationId === undefined &&
    controlledEventCount === mostRecentEventCount &&
    acknowledgesLatestNativeEvent;
  const controlledDocumentJson = JSON.stringify({
    value: props.value,
    selection: isNativeEcho ? null : (selection ?? null),
    tokensJson,
    mostRecentEventCount: controlledEventCount,
    dictationId,
    isNativeEcho,
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- prunes native editor event snapshots once a committed payload acknowledges them
  useEffect(() => {
    if (!acknowledgesLatestNativeEvent) return;
    nativeEventSnapshotsRef.current = pruneAcknowledgedComposerNativeEvents(
      nativeEventSnapshotsRef.current,
      mostRecentEventCount,
    );
  }, [acknowledgesLatestNativeEvent, mostRecentEventCount, nativeEventSnapshotsRef]);
  const assumedValue = props.value;
  const assumedControlledDocumentRef = useRef<string | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- records the committed controlled payload as the native editor's assumed state
  useEffect(() => {
    if (assumedControlledDocumentRef.current === controlledDocumentJson) return;
    assumedControlledDocumentRef.current = controlledDocumentJson;
    // A native event that arrived after this render was committed moves the
    // acknowledged revision forward; the editor rejects this payload, so the
    // snapshot history must not assume it applied.
    if (isNativeEcho || controlledEventCount !== mostRecentEventCountRef.current) return;
    nativeEventSnapshotsRef.current = assumeComposerControlledState(
      nativeEventSnapshotsRef.current,
      controlledEventCount,
      assumedValue,
    );
  }, [
    assumedValue,
    controlledEventCount,
    isNativeEcho,
    controlledDocumentJson,
    nativeEventSnapshotsRef,
  ]);
  const applyNativeChange = <T extends NativeEditorEvent["nativeEvent"]>(
    event: T,
    selectionOnly = false,
  ) => {
    const acknowledgedEventCount = acknowledgeComposerNativeEvent(
      mostRecentEventCountRef.current,
      event.eventCount,
    );
    if (acknowledgedEventCount === null) return;
    mostRecentEventCountRef.current = acknowledgedEventCount;
    // The revision describes what native actually showed, before adding any pending transcript.
    nativeEventSnapshotsRef.current.push({
      eventCount: acknowledgedEventCount,
      value: event.value,
      selection: event.selection,
    });
    const rebased = props.dictationEdit?.rebase(event);
    const edit = rebased ? { ...event, ...rebased } : event;
    // Selection and paste events can carry a keystroke JS has not received yet.
    if (!selectionOnly || edit.value !== props.value) onChangeText(edit.value);
    onSelectionChange?.(edit.selection);
    setMostRecentEventCount(acknowledgedEventCount);
    forceNativeEventRender((sequence) => sequence + 1);
    return edit;
  };
  useImperativeHandle(ref, () => ({
    focus: () => settleViewCommand(nativeRef.current?.focus()),
    blur: () => settleViewCommand(nativeRef.current?.blur()),
    setSelection: (nextSelection) =>
      settleViewCommand(nativeRef.current?.setSelection(nextSelection.start, nextSelection.end)),
    flushPendingInput: async () => {
      const view = nativeRef.current;
      if (!view) return false;
      // Android clients built before readState rely on the normal change events.
      if (!view.readState) return true;
      const state = await Promise.resolve()
        .then(() => view.readState?.())
        .catch(() => undefined);
      if (
        !state ||
        view !== nativeRef.current ||
        state.pasteEventCount > mostRecentEventCountRef.current
      )
        return false;
      applyNativeChange(state);
      return true;
    },
  }));
  const { systemColorsActive, fontFamilies } = useAppearancePreferences();
  const themeJson = JSON.stringify({
    ...createNativeComposerTheme(theme),
    selection: Platform.OS === "android" || systemColorsActive ? theme["--color-focus"] : null,
  });
  const resolvedTextStyle = StyleSheet.flatten(textStyle) ?? {};
  const regularFontFamily = fontFamilies.regular;
  return (
    <TextInputWrapper onPaste={handlePaste} style={[{ minHeight: 0 }, style]}>
      <NativeView
        ref={nativeRef}
        controlledDocumentJson={controlledDocumentJson}
        clipboardFragment={props.clipboardFragment ?? ""}
        themeJson={themeJson}
        placeholder={props.placeholder ?? ""}
        placeholderHint={props.placeholderHint ?? ""}
        fontFamily={
          typeof resolvedTextStyle.fontFamily === "string"
            ? resolvedTextStyle.fontFamily
            : regularFontFamily
        }
        fontSize={
          typeof resolvedTextStyle.fontSize === "number"
            ? resolvedTextStyle.fontSize
            : MOBILE_TYPOGRAPHY.body.fontSize
        }
        lineHeight={
          typeof resolvedTextStyle.lineHeight === "number"
            ? resolvedTextStyle.lineHeight
            : MOBILE_TYPOGRAPHY.body.lineHeight
        }
        contentInsetVertical={contentInsetVertical}
        singleLineCentered={props.singleLineCentered ?? false}
        editable={props.editable ?? true}
        readOnly={props.readOnly ?? false}
        scrollEnabled={props.scrollEnabled ?? true}
        autoFocus={props.autoFocus ?? false}
        autoCorrect={props.autoCorrect ?? true}
        spellCheck={props.spellCheck ?? true}
        enterBehavior={props.enterBehavior ?? DEFAULT_COMPOSER_ENTER_BEHAVIOR}
        submitEnabled={onSubmit !== undefined}
        textPasteThresholdBytes={onPasteText ? PASTED_TEXT_ATTACHMENT_THRESHOLD_BYTES : 0}
        maxInputChars={PROVIDER_SEND_TURN_MAX_INPUT_CHARS}
        style={{ flex: 1, minHeight: 0 }}
        onComposerChange={(event) => {
          applyNativeChange(event.nativeEvent);
        }}
        onComposerSelectionChange={(event) => {
          applyNativeChange(event.nativeEvent, true);
        }}
        onComposerPasteImages={(event) => onPasteImages?.(event.nativeEvent.uris)}
        onComposerContextPress={(event) => props.onContextPress?.(event.nativeEvent)}
        onComposerPasteContext={(event) => {
          const paste = applyNativeChange(event.nativeEvent);
          if (paste) props.onPasteContext?.(paste);
        }}
        onComposerPasteText={(event) => {
          const paste = applyNativeChange(event.nativeEvent);
          if (paste) onPasteText?.(paste);
        }}
        onComposerFocus={onFocus}
        onComposerBlur={onBlur}
        onComposerContentSizeChange={
          onContentSizeChange === undefined
            ? undefined
            : (event) => onContentSizeChange(event.nativeEvent)
        }
        onComposerSubmit={
          onSubmit === undefined
            ? undefined
            : (event) => onSubmit(event.nativeEvent.alternate === true)
        }
      />
    </TextInputWrapper>
  );
}

export type {
  ComposerEditorHandle,
  ComposerEditorProps,
  ComposerEditorSelection,
  ComposerTextPaste,
} from "./SupatermComposerEditor.types";
