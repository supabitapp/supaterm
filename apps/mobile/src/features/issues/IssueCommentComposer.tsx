import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  beginIssueCommentPost,
  editIssueCommentDraft,
  finishIssueCommentPost,
  issueCommentDraftAtom,
} from "@supaterm/client-runtime/state/issues";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { IssueCommentAudience } from "@supaterm/contracts/issue";
import { Menu } from "../../components/ui/Menu";
import { useContext, useState } from "react";
import { TextInput, View } from "react-native";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { ComposerActionButton, ComposerInlineControl } from "../../components/ComposerToolbar";
import { AppText as Text } from "../../components/ui/AppText";
import {
  ComposerDictationError,
  ComposerDictationButton,
  ComposerDictationLevelPill,
  DictationLevels,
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
    readDraftMessage: () => {
      const current = registry.get(draftAtom);
      // A posting comment refuses edits, so dictation keeps its recording instead of losing it.
      return current.posting ? null : current.body;
    },
    selection,
    disabled: props.blocked !== null || posting,
    hidden: props.blocked !== null,
    onChangeDraftMessage: changeDraft,
    onChangeSelection: setSelection,
  });
  const presentation = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    messages,
  );
  const coverDraft = voice.levelDisplay === "inline";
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
        title={gt`Comment audience`}
        style={{ flexShrink: 1, minWidth: 0 }}
        actions={[
          {
            id: "internal",
            title: gt`Internal note`,
            state: audience === "internal" ? "on" : "off",
            attributes: { disabled: posting || voice.blocksSubmission },
          },
          {
            id: "public",
            title: gt`Reply to customer`,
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
            label={audience === "internal" ? gt`Internal note` : gt`Reply to customer`}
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
      {props.blocked === null && voice.state.phase === "error" ? (
        <View className="w-full self-center pb-2" style={{ maxWidth: props.contentMaxWidth }}>
          <ComposerDictationError
            floating
            error={voice.state.error}
            code={voice.state.errorCode}
            onRetry={voice.retry}
            onDismiss={voice.cancel}
          />
        </View>
      ) : null}
      <View
        className="w-full gap-2 self-center rounded-[24px] border border-border-subtle bg-card px-3 py-1.5"
        style={{ maxWidth: props.contentMaxWidth }}
      >
        {voice.levelDisplay === "floating" ? (
          <View pointerEvents="none" className="absolute inset-x-0 bottom-full z-10 pb-2">
            <ComposerDictationLevelPill audioLevels={voice.audioLevels} />
          </View>
        ) : null}
        {audienceMenu}
        {props.blocked !== null ? (
          <Text selectable className="px-1 py-2.5 text-sm text-foreground-muted">
            {props.blocked}
          </Text>
        ) : (
          <View className="flex-row items-end">
            <View className="min-w-0 flex-1">
              <TextInput
                accessibilityElementsHidden={coverDraft}
                importantForAccessibility={coverDraft ? "no-hide-descendants" : "auto"}
                style={{ opacity: coverDraft ? 0 : 1 }}
                accessibilityLabel={gt`Add a comment`}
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
                placeholder={gt`Leave a comment`}
                placeholderTextColorClassName="accent-foreground-muted"
                className="max-h-40 min-h-11 py-2.5 font-sans text-base text-foreground"
              />
              {coverDraft ? (
                <View pointerEvents="none" className="absolute inset-0 flex-row items-center">
                  <DictationLevels audioLevels={voice.audioLevels} />
                </View>
              ) : null}
            </View>
            <ComposerDictationButton
              state={voice.state}
              statusLabel={presentation.statusLabel}
              isAvailable={voice.isAvailable}
              disabled={posting || voice.blocksSubmission}
              onStart={voice.start}
              onStop={voice.stop}
              onCancel={voice.cancel}
            />
            <ComposerActionButton
              accessibilityLabel={posting ? gt`Posting comment` : gt`Post comment`}
              icon="arrow.up"
              variant="primary"
              disabled={!canSend}
              onPress={send}
            />
          </View>
        )}
      </View>
    </View>
  );
}
