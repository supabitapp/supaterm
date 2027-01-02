import { resolveComposerChipRange } from "@supaterm/shared/composerInlineTokens";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { providerSkillHasFile } from "@supaterm/client-runtime/providerSkills";
import {
  pastedSecretReferenceFiles,
  PASTED_SECRET_PRIVACY_NOTE,
} from "@supaterm/client-runtime/secret-request";
import * as Dialog from "./ui/Dialog";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { ComposerContextId } from "@supaterm/contracts/composerContext";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { settlePromise, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import { useEffect, useState } from "react";
import { encodeComposerContextFragment } from "@supaterm/shared/composerContextClipboard";
import { collectComposerContextReferences } from "@supaterm/shared/composerContextReferences";
import { ComposerEditor as NativeComposerEditor } from "../native/SupatermComposerEditor";
import type { ComposerEditorProps as NativeComposerEditorProps } from "../native/SupatermComposerEditor";
import {
  appendComposerDraftAttachments,
  composerContextImportsAtom,
  createComposerDraftContextHistory,
  cutComposerDraftImageIds,
  getComposerDraftAfterSelection,
  getComposerDraftSnapshot,
  insertComposerDraftContext,
  insertComposerDraftText,
  rememberComposerDraftSelection,
  setComposerDraftContext,
  setComposerContextImporting,
  useComposerDraft,
  useComposerDraftResetGeneration,
} from "../state/use-composer-drafts";
import { importComposerContextClipboard } from "../lib/composerContextClipboard";
import { startComposerDraftOperation } from "../state/composerDraftOperations";
import { appAtomRegistry } from "../state/atom-registry";
import { queuedEditAttachmentIds } from "../state/queued-run-edit";
import { mobilePreferencesAtom } from "../state/preferences";
import { useOpenThreadLink } from "../features/threads/useOpenThreadLink";
import { useLinkedEnvironments } from "../state/peerLinks";
import { ComposerContextSheet } from "./ComposerContextSheet";
import { openAssistantAnnotation } from "../features/threads/annotateAssistantText";
import { assistantCitationFromToken } from "../lib/assistantAnnotation";
import { AppText as Text } from "./ui/AppText";
import {
  composerDocumentAttachment,
  composerMentionPath,
  type ComposerDocumentAttachment,
} from "../lib/composerContext";
import { T, useGT, plural, part, useMessages } from "gt-react-native";

export type ComposerEditorProps = NativeComposerEditorProps & {
  readonly onContextPasteStart?: () => (success: boolean) => void;
  readonly draftKey?: string | null;
  readonly hidden?: boolean;
  readonly environmentId?: EnvironmentId;
  /** The thread the draft is for; unset for a new one. */
  readonly threadRef?: ScopedThreadRef | null;
  readonly onOpenMention?: (path: string, line?: number) => void;
  readonly onOpenAttachment?: (attachment: ComposerDocumentAttachment) => void;
  readonly chipsInert?: boolean;
  readonly onInertChipPress?: () => void;
};

export function ComposerEditor({
  onContextPasteStart,
  draftKey,
  hidden,
  environmentId,
  threadRef = null,
  onOpenMention,
  onOpenAttachment,
  chipsInert,
  onInertChipPress,
  ...props
}: ComposerEditorProps) {
  const m = useMessages();
  const gt = useGT();
  const draft = useComposerDraft(draftKey ?? null);
  const readResetGeneration = useComposerDraftResetGeneration(draftKey ?? null);
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const preferredEnterBehavior = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value.composerEnterBehavior
    : undefined;
  const [contextHistoryEntry, setContextHistoryEntry] = useState(() => ({
    draftKey,
    history: createComposerDraftContextHistory(),
  }));
  if (contextHistoryEntry.draftKey !== draftKey) {
    setContextHistoryEntry({
      draftKey,
      history: createComposerDraftContextHistory(),
    });
  }
  const contextHistory = contextHistoryEntry.history;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- releases the attachment file leases held for native text undo when the history is replaced or unmounts
  useEffect(() => () => contextHistory.dispose(), [contextHistory]);
  const changeText = (text: string) => {
    const restored = contextHistory.restore(
      text,
      draftKey ? getComposerDraftSnapshot(draftKey) : draft,
    );
    props.onChangeText(text);
    if (draftKey) {
      setComposerDraftContext(draftKey, restored.context);
      appendComposerDraftAttachments(draftKey, restored.attachments, { restore: true });
    }
  };
  const [selected, setSelected] = useState<{
    source: string;
    start: number;
    end: number;
    generation: number;
    original: string;
  } | null>(null);
  const linkedEnvironments = useLinkedEnvironments(environmentId ?? null);
  const contextImports = useAtomValue(composerContextImportsAtom);
  const importing = draftKey ? contextImports[draftKey] === true : false;
  const pasteContext = async (
    clipboard: Parameters<NonNullable<NativeComposerEditorProps["onPasteContext"]>>[0],
  ) => {
    if (
      !draftKey ||
      appAtomRegistry.get(composerContextImportsAtom)[draftKey] ||
      props.readOnly ||
      props.editable === false
    )
      return;
    const insertion = { text: clipboard.value, ...clipboard.selection };
    const operation = startComposerDraftOperation(draftKey);
    const { signal } = operation;
    setComposerContextImporting(draftKey, true);
    const finishPaste = onContextPasteStart?.();
    const settled = await settlePromise(async () => {
      const retained = getComposerDraftAfterSelection(draftKey, insertion);
      const cutImageIds = cutComposerDraftImageIds(retained, environmentId);
      const result = await importComposerContextClipboard(
        clipboard,
        retained.attachments.length,
        signal,
        retained.context?.records.length ?? 0,
        environmentId,
        linkedEnvironments,
        new Set([...queuedEditAttachmentIds(draftKey), ...cutImageIds.keys()]),
      );
      if (signal.aborted) return false;
      if (!result) {
        insertComposerDraftText(draftKey, clipboard.text, insertion);
        return true;
      }
      const records = result.context.records.map((record) => {
        const reused = "attachmentId" in record ? cutImageIds.get(record.attachmentId) : undefined;
        return reused ? { ...record, attachmentId: reused } : record;
      });
      if (
        !insertComposerDraftContext(
          draftKey,
          { ...result, context: { ...result.context, records } },
          insertion,
          operation.addition,
        )
      ) {
        Dialog.alert(
          gt`Could not paste context`,
          gt`Remove some attachments or context items from the draft, then paste again.`,
        );
        return false;
      }
      const warnings: string[] = [];
      if (result.failures.length > 0)
        warnings.push(
          gt`Some attachments could not be copied. Reconnect to the source environment and copy them again.`,
        );
      if (result.skippedThreads.length > 0)
        warnings.push(
          gt`${plural(
            { count: result.skippedThreads.length },
            {
              one: part`${{ titles: result.skippedThreads.map((title) => `"${title}"`).join(", ") }} is on another machine.`,
              other: part`${{ titles: result.skippedThreads.map((title) => `"${title}"`).join(", ") }} are on another machine.`,
            },
          )}`,
        );
      if (warnings.length > 0)
        Dialog.alert(
          gt`Some context is unavailable`,
          [...warnings, gt`Those references are marked unavailable.`].join("\n\n"),
        );
      return warnings.length === 0;
    });
    finishPaste?.(!signal.aborted && AsyncResult.isSuccess(settled) && settled.value);
    operation.finish();
    setComposerContextImporting(draftKey, false);
    if (AsyncResult.isFailure(settled) && !signal.aborted) {
      const error = squashAtomCommandFailure(settled);
      Dialog.alert(
        gt`Could not paste context`,
        error instanceof Error
          ? (errorDisplayMessage(error, m) ?? error.message)
          : gt`Try copying again.`,
      );
    }
  };
  const clipboardFragment =
    environmentId && draft.context
      ? encodeComposerContextFragment({
          version: 1,
          source: { environmentId },
          records: draft.context.records.map((record) => {
            if (!("attachmentId" in record)) return record;
            const attachment = draft.attachments.find((entry) => entry.id === record.attachmentId);
            return {
              ...record,
              attachmentId:
                attachment?.uploadEnvironmentId === environmentId
                  ? (attachment.uploadedAttachmentId ?? record.attachmentId)
                  : record.attachmentId,
            };
          }),
        })
      : "";
  const openThreadLink = useOpenThreadLink(environmentId ?? null);
  const selectedReference = selected
    ? collectComposerContextReferences(selected.source)[0]
    : undefined;
  const selectedSkillName = selected?.source.match(/^\p{Sc}(.+)$/u)?.[1];
  const selectedSkill = selectedSkillName
    ? props.skills?.find((skill) => skill.name === selectedSkillName)
    : undefined;
  const selectedSkillPath =
    selectedSkill?.path && providerSkillHasFile({ path: selectedSkill.path })
      ? selectedSkill.path
      : undefined;
  const record = draft.context?.records.find(
    (entry) => entry.contextId === selectedReference?.contextId,
  );
  return (
    <>
      {/* Reset revision history with the recreated iOS view without aborting context imports. */}
      <NativeComposerEditor
        key={hidden ? "hidden" : "visible"}
        {...props}
        placeholder={
          draft.triagePrompt
            ? gt`Please describe your problem with Supaterm here.\nThe agent will help you file a GitHub issue.`
            : props.placeholder
        }
        enterBehavior={props.enterBehavior ?? preferredEnterBehavior}
        onChangeText={changeText}
        readResetGeneration={readResetGeneration}
        readOnly={props.readOnly || importing}
        onSubmit={importing ? undefined : props.onSubmit}
        clipboardFragment={clipboardFragment ?? undefined}
        onPasteContext={(clipboard) => void pasteContext(clipboard)}
        context={draft.context}
        onContextPress={(selection) => {
          if (chipsInert) {
            onInertChipPress?.();
            return;
          }
          const path = composerMentionPath(selection.source, draft.context);
          if (path && onOpenMention) {
            onOpenMention(path);
            return;
          }
          const document = composerDocumentAttachment(selection.source, draft.context);
          if (document && onOpenAttachment) {
            onOpenAttachment(document);
            return;
          }
          const citation = assistantCitationFromToken(selection.source);
          if (citation) {
            if (!draftKey || props.readOnly || props.editable === false) return;
            openAssistantAnnotation({
              kind: "edit",
              draftKey,
              citation,
              token: { source: selection.source, start: selection.start, end: selection.end },
              threadRef,
            });
            return;
          }
          const [secret] = pastedSecretReferenceFiles(selection.source);
          if (secret) {
            Dialog.alert(secret.name, m(PASTED_SECRET_PRIVACY_NOTE));
            return;
          }
          setSelected({ ...selection, generation: readResetGeneration(), original: props.value });
        }}
        onSelectionChange={(selection) => {
          if (draftKey)
            rememberComposerDraftSelection(
              draftKey,
              getComposerDraftSnapshot(draftKey).text,
              selection,
            );
          props.onSelectionChange?.(selection);
        }}
      />
      {importing ? (
        <Text className="py-2 text-xs text-foreground-muted">
          <T>Copying context…</T>
        </Text>
      ) : null}
      {selected && (selectedReference || selectedSkill) ? (
        <ComposerContextSheet
          label={
            selectedReference?.label ??
            selectedSkill?.displayName ??
            selectedSkill?.name ??
            gt({ context: "agent skill" })`Skill`
          }
          record={
            record ??
            (selectedSkill
              ? {
                  version: 1,
                  kind: "skill",
                  contextId: ComposerContextId.make("skill-preview"),
                  label: selectedSkill.name,
                  name: selectedSkill.name,
                }
              : undefined)
          }
          {...(selectedSkill?.description ? { skillDescription: selectedSkill.description } : {})}
          {...(selectedSkillPath && onOpenMention
            ? {
                onOpenSkill: () => {
                  setSelected(null);
                  onOpenMention(selectedSkillPath);
                },
              }
            : {})}
          {...(onOpenMention
            ? {
                onOpenFile: (path, line) => {
                  setSelected(null);
                  onOpenMention(path, line);
                },
              }
            : {})}
          onOpenThread={(thread) => {
            setSelected(null);
            openThreadLink(thread);
          }}
          environmentId={environmentId ?? draft.project?.environmentId}
          projectId={draft.project?.projectId}
          records={draft.context?.records}
          attachments={draft.attachments}
          onClose={() => setSelected(null)}
          onRemove={
            props.readOnly || props.editable === false
              ? undefined
              : () => {
                  const range =
                    selected.generation === readResetGeneration()
                      ? resolveComposerChipRange(
                          selected.original,
                          draftKey ? getComposerDraftSnapshot(draftKey).text : props.value,
                          selected,
                        )
                      : null;
                  if (range) {
                    changeText(
                      range.current.slice(0, range.start) + range.current.slice(range.end),
                    );
                    props.onSelectionChange?.({ start: range.start, end: range.start });
                  }
                  setSelected(null);
                }
          }
        />
      ) : null}
    </>
  );
}
export type {
  ComposerEditorHandle,
  ComposerEditorSelection,
  ComposerTextPaste,
} from "../native/SupatermComposerEditor";
