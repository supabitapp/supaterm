import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  beginIssueCommentPost,
  editIssueCommentDraft,
  finishIssueCommentPost,
  issueCommentDraftAtom,
} from "@supaterm/client-runtime/state/issues";
import type { EnvironmentId, IssueCommentAudience } from "@supaterm/contracts";
import { Menu } from "../../components/ui/Menu";
import { useContext, useState } from "react";
import { TextInput, View } from "react-native";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { ComposerActionButton, ComposerInlineControl } from "../../components/ComposerToolbar";
import { AppText as Text } from "../../components/ui/AppText";
import {
  ComposerDictationCancelAction,
  ComposerDictationError,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
  useDictationAccessibilityFocus,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { useGT, useMessages } from "gt-react-native";

const COMPOSER_BOTTOM_GUTTER = 8;

/**
 * The comment box at the foot of an issue: a field that grows with the draft, dictation, and a
 * round send button. `blocked` replaces the field with the reason.
 */
export function IssueCommentComposer(props: {
  /** Names this draft to dictation, so a recording started here lands here. */
  readonly ownerKey: string;
  readonly label: string;
  readonly blocked: string | null;
  readonly environmentId: EnvironmentId;
  readonly issueUrl: string;
  readonly audiences: boolean;
  readonly bottomInset: number;
  readonly contentMaxWidth?: number;
  /** Resolves true once the comment is posted, which clears the draft. */
  readonly onSubmit: (body: string, audience?: IssueCommentAudience) => Promise<boolean>;
  readonly onHeightChange: (height: number) => void;
  readonly onFocusChange: (focused: boolean) => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const draftAtom = issueCommentDraftAtom(props.environmentId, props.issueUrl);
  const { body: draft, audience, posting } = useAtomValue(draftAtom);
  const changeDraft = (body: string) => editIssueCommentDraft(registry, draftAtom, { body });
  const [selection, setSelection] = useState<ComposerEditorSelection>({ start: 0, end: 0 });
  const voice = useVoiceInputController({
    ownerKey: props.ownerKey,
    label: props.label,
    readDraftMessage: () => registry.get(draftAtom).body,
    selection,
    disabled: props.blocked !== null,
    hidden: props.blocked !== null,
    onChangeDraftMessage: changeDraft,
    onChangeSelection: setSelection,
  });
  const presentation = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    messages,
  );
  const showsDictation = presentation.statusKind === "active";
  const {
    startRef: dictationStartRef,
    finishRef: dictationFinishRef,
    focusStart,
    focusFinish,
  } = useDictationAccessibilityFocus();
  const canSend =
    props.blocked === null && !posting && !voice.blocksSubmission && draft.trim().length > 0;

  const send = async () => {
    if (!canSend) return;
    const pending = beginIssueCommentPost(registry, draftAtom);
    if (pending === null) return;
    const sent = await props
      .onSubmit(pending.body, props.audiences ? pending.audience : undefined)
      .catch((cause: unknown) => {
        finishIssueCommentPost(registry, draftAtom, pending, false);
        throw cause;
      });
    finishIssueCommentPost(registry, draftAtom, pending, sent);
  };

  const audienceMenu =
    props.audiences && props.blocked === null ? (
      <Menu
        title={gt("Comment audience")}
        style={{ flexShrink: 1, minWidth: 0 }}
        actions={[
          {
            id: "internal",
            title: gt("Internal note"),
            state: audience === "internal" ? "on" : "off",
            attributes: { disabled: posting || voice.blocksSubmission },
          },
          {
            id: "public",
            title: gt("Reply to customer"),
            state: audience === "public" ? "on" : "off",
            attributes: { disabled: posting || voice.blocksSubmission },
          },
        ]}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === "internal" || nativeEvent.event === "public") {
            editIssueCommentDraft(registry, draftAtom, { audience: nativeEvent.event });
          }
        }}
      >
        <View pointerEvents="none">
          <ComposerInlineControl
            label={audience === "internal" ? gt("Internal note") : gt("Reply to customer")}
          />
        </View>
      </Menu>
    ) : null;
  return (
    <View
      onLayout={(event) => props.onHeightChange(event.nativeEvent.layout.height)}
      className="px-[12px]"
      style={{ paddingTop: 6, paddingBottom: props.bottomInset + COMPOSER_BOTTOM_GUTTER }}
    >
      <View
        className="w-full gap-2 self-center rounded-[24px] border border-border-subtle bg-card px-3 py-1.5"
        style={
          props.contentMaxWidth === undefined ? undefined : { maxWidth: props.contentMaxWidth }
        }
      >
        {audienceMenu}
        {props.blocked !== null ? (
          <Text selectable className="px-1 py-2.5 text-sm text-foreground-muted">
            {props.blocked}
          </Text>
        ) : (
          <View className="flex-row items-end">
            <TextInput
              accessibilityLabel={gt("Add a comment")}
              value={draft}
              onChangeText={changeDraft}
              selection={selection}
              onSelectionChange={({ nativeEvent }) => setSelection(nativeEvent.selection)}
              onFocus={() => props.onFocusChange(true)}
              onBlur={() => props.onFocusChange(false)}
              readOnly={posting || voice.freezesEditor}
              multiline
              scrollEnabled
              textAlignVertical="top"
              placeholder={gt("Leave a comment")}
              placeholderTextColorClassName="accent-foreground-muted"
              className="max-h-40 min-h-11 min-w-0 flex-1 py-2.5 font-sans text-base text-foreground"
            />
            {voice.isAvailable && !showsDictation ? (
              <ComposerDictationStartAction
                ref={dictationStartRef}
                state={voice.state}
                isAvailable={voice.isAvailable}
                disabled={posting}
                onStart={voice.start}
                onCancel={voice.cancel}
              />
            ) : null}
            <ComposerActionButton
              accessibilityLabel={posting ? gt("Posting comment") : gt("Post comment")}
              icon="arrow.up"
              variant="primary"
              disabled={!canSend}
              onPress={send}
            />
          </View>
        )}
        {props.blocked === null ? (
          <ComposerDictationError
            error={voice.state.phase === "error" ? voice.state.error : null}
            onDismiss={voice.cancel}
          />
        ) : null}
        {showsDictation ? (
          <ComposerDictationToolbar showsDictation onShown={focusFinish} onHidden={focusStart}>
            <View className="h-11 flex-row items-center">
              <ComposerDictationCancelAction presentation={presentation} onCancel={voice.cancel} />
              <ComposerDictationStatus
                audioLevels={voice.audioLevels}
                elapsedSeconds={voice.elapsedSeconds}
                phase={voice.state.phase}
                presentation={presentation}
              />
              <ComposerDictationPrimaryAction
                ref={dictationFinishRef}
                state={voice.state}
                presentation={presentation}
                isAvailable={voice.isAvailable}
                disabled={props.blocked !== null}
                onStart={voice.start}
                onConfirm={voice.stop}
                onCancel={voice.cancel}
              />
            </View>
          </ComposerDictationToolbar>
        ) : null}
      </View>
    </View>
  );
}
