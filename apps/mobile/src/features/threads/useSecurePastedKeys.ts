import { leadingBoundary } from "@supaterm/client-runtime/composer-editor/inline-context-references";
import {
  pastedSecretReference,
  pastedSecretReferenceFiles,
  pastedSecretsInEdit,
  removePastedSecrets,
  uniquePastedSecretName,
} from "@supaterm/client-runtime/secret-request";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useRef } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { startComposerDraftOperation } from "../../state/composerDraftOperations";
import {
  getComposerDraftSnapshot,
  holdSavedComposerDraftText,
  insertComposerDraftText,
  rememberComposerDraftSelection,
  setComposerContextImporting,
  setComposerDraftText,
} from "../../state/use-composer-drafts";
import { useAtomCommand } from "../../state/use-atom-command";
import { fillPendingSecretRequest } from "./SecretRequestCard";

const noop = () => {};

type Paste = NonNullable<ReturnType<typeof pastedSecretsInEdit>>;

/**
 * Web's pasted-key chips for a native editor that reports short pastes only as text changes:
 * an edit that inserts a recognized key offers to save it out of chat in place of the text.
 */
export function useSecurePastedKeys(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftKey: string;
  /** The environment can keep a key out of chat. */
  readonly canStore: boolean;
  /** The user can answer this thread's secret requests. */
  readonly canFill: boolean;
}) {
  const gt = useGT();
  const storeKey = useAtomCommand(serverEnvironment.storePastedSecret, {
    label: "store pasted secret",
    // Failure causes can contain the key.
    reportFailure: false,
    reportDefect: false,
  });
  const offering = useRef(false);

  const secure = async (paste: Paste, removed: string, caret: number) => {
    const { draftKey } = input;
    const { text } = getComposerDraftSnapshot(draftKey);
    const taken = new Set(pastedSecretReferenceFiles(text).map((ref) => ref.name));
    const references: string[] = [];
    let failed = false;
    // Holds sends and edits until the references are in, as a context import does; leaving or
    // discarding the draft aborts the operation so a late result stays out of it.
    const operation = startComposerDraftOperation(draftKey);
    setComposerContextImporting(draftKey, true);
    // The draft can move to another machine while the dialog is up.
    const environmentId =
      getComposerDraftSnapshot(draftKey).project?.environmentId ?? input.environmentId;
    const storeAll = async () => {
      for (const secret of paste.secrets) {
        const result = await storeKey({
          environmentId,
          input: { threadId: input.threadId, value: secret.value },
        });
        if (result._tag !== "Success") {
          failed = true;
          continue;
        }
        const name = uniquePastedSecretName(secret.name, taken);
        taken.add(name);
        references.push(pastedSecretReference(name, result.value.file));
      }
      // Before the hold ends, so the draft cannot change machine in between.
      if (references.length === 0 || operation.signal.aborted) return;
      const prefix = leadingBoundary(removed, caret);
      insertComposerDraftText(draftKey, `${prefix}${references.join(" ")} `, {
        text: removed,
        start: caret,
        end: caret,
      });
    };
    await storeAll().finally(() => {
      setComposerContextImporting(draftKey, false);
      operation.finish();
    });
    if (failed && !operation.signal.aborted) {
      Dialog.alert(
        gt`Could not save the secret. Try again.`,
        gt`The key was taken out of your draft. Paste it again to retry.`,
      );
    }
  };

  /**
   * Takes the paste out of the draft. The native editor drops an edit made inside its own change
   * event, so this waits a frame, keeps the paste out of saved drafts meanwhile, and finds it again
   * if another edit moved it first.
   */
  const takeOut = (
    paste: Paste,
    previous: string,
    next: string,
    then: (removed: string, caret: number, pasted: string) => void,
    otherwise: () => void,
  ) => {
    const { draftKey } = input;
    const pasted = next.slice(paste.start, paste.end);
    const releaseSaved = holdSavedComposerDraftText(draftKey, previous);
    requestAnimationFrame(() => {
      const { text } = getComposerDraftSnapshot(draftKey);
      const start = text === next ? paste.start : text.indexOf(pasted);
      if (start >= 0) {
        insertComposerDraftText(draftKey, paste.text, { text, start, end: start + pasted.length });
      }
      releaseSaved();
      if (start < 0) return otherwise();
      then(getComposerDraftSnapshot(draftKey).text, start + paste.text.length, pasted);
    });
  };

  /** Call after each editor change with the draft text before and after it. */
  return (previous: string, next: string) => {
    if ((!input.canStore && !input.canFill) || offering.current) return;
    const paste = pastedSecretsInEdit(previous, next);
    if (paste === null) return;
    const [only] = paste.secrets;
    // A lone key answers the agent's pending request, as on web, and leaves the draft as it was.
    if (
      input.canFill &&
      only !== undefined &&
      paste.secrets.length === 1 &&
      paste.text === "" &&
      fillPendingSecretRequest(
        input.environmentId,
        input.threadId,
        only.value,
        () => takeOut(paste, next) !== null,
      )
    ) {
      takeOut(paste, previous, next, noop, noop);
      return;
    }
    if (!input.canStore) return;
    offering.current = true;
    const done = () => {
      offering.current = false;
    };
    const names = paste.secrets.map((secret) => secret.name).join(", ");
    const single = paste.secrets.length === 1;
    takeOut(
      paste,
      previous,
      next,
      (removed, caret, pasted) => {
        const pasteAsText = () => {
          insertComposerDraftText(input.draftKey, pasted, {
            text: removed,
            start: caret - paste.text.length,
            end: caret,
          });
          done();
        };
        Dialog.alert(
          single ? gt`Save this key privately?` : gt`Save these keys privately?`,
          single
            ? gt`${{ names }} looks like an API key. Save it to a private file and the chat shows only its name. The agent's commands can read it for 24 hours.`
            : gt`${{ names }} look like API keys. Save them to private files and the chat shows only their names. The agent's commands can read them for 24 hours.`,
          [
            { text: gt`Paste as text`, style: "cancel", onPress: pasteAsText },
            {
              text: gt`Save privately`,
              onPress: () => void secure(paste, removed, caret).finally(done),
            },
          ],
          // Leaving the dialog without an answer keeps the key out of the draft.
          { cancelable: true, onDismiss: done },
        );
      },
      done,
    );
  };
}
