import { pastedSecretsInEdit, removePastedSecrets } from "@supaterm/client-runtime/secret-request";

export type PastedKeys = NonNullable<ReturnType<typeof pastedSecretsInEdit>>;

/** The draft after its keys were taken out, and where they stood. */
export interface DraftWithoutKeys {
  readonly text: string;
  readonly caret: number;
}

export interface PastedKeyDraft {
  readonly text: () => string;
  readonly replace: (draft: DraftWithoutKeys) => void;
  readonly insert: (
    text: string,
    replaced: { readonly text: string; readonly start: number; readonly end: number },
  ) => void;
  /** Saves `text` to the device in place of the draft's own until the returned function runs. */
  readonly holdSaved: (text: string) => () => void;
}

/** The edit that turns `from` into `to`, as the arguments of a draft insertion. */
function changedText(from: string, to: string) {
  const shorter = Math.min(from.length, to.length);
  let start = 0;
  while (start < shorter && from[start] === to[start]) start += 1;
  let end = 0;
  while (end < shorter - start && from.at(-1 - end) === to.at(-1 - end)) end += 1;
  return [to.slice(start, to.length - end), { text: from, start, end: from.length - end }] as const;
}

/** Takes keys that an edit pasted out of the draft, then fills a request with one or offers to save them. */
export function offerPastedKeys(
  edit: { readonly previous: string; readonly next: string },
  input: {
    readonly draft: PastedKeyDraft;
    /** True while an offer waits for its answer. */
    readonly offering: { current: boolean };
    /** The environment can keep a key out of chat. */
    readonly canStore: boolean;
    /** The user can answer this thread's secret requests. */
    readonly canFill: boolean;
    readonly afterEdit: (run: () => void) => void;
    readonly fillRequest: (value: string, consume: () => boolean) => boolean;
    readonly ask: (
      keys: PastedKeys,
      answer: {
        readonly pasteAsText: () => void;
        readonly save: () => void;
        readonly close: () => void;
      },
    ) => void;
    readonly save: (keys: PastedKeys, draft: DraftWithoutKeys) => Promise<void>;
    readonly onStillInDraft: () => void;
  },
): void {
  const { draft, offering } = input;
  if ((!input.canStore && !input.canFill) || offering.current) return;
  const keys = pastedSecretsInEdit(edit.previous, edit.next);
  if (keys === null) return;

  /** Null when another edit broke a key up, so it is still there. */
  const takeOut = () => {
    const pasted = draft.text();
    // A transcript can land before the key is taken out.
    const left = removePastedSecrets(pasted, edit.next, keys);
    if (left === null) {
      input.onStillInDraft();
      return null;
    }
    draft.replace(left);
    return { ...left, pasted };
  };

  const offerToSave = () => {
    if (!input.canStore || offering.current) return;
    const left = takeOut();
    if (left === null) return;
    offering.current = true;
    const close = () => {
      offering.current = false;
    };
    input.ask(keys, {
      pasteAsText: () => {
        draft.insert(...changedText(left.text, left.pasted));
        close();
      },
      save: () => void input.save(keys, left).finally(close),
      close,
    });
  };

  const releaseSaved = draft.holdSaved(edit.previous);
  // The native editor drops an edit made inside its own change event, so this waits and keeps the
  // paste out of saved drafts meanwhile.
  input.afterEdit(() => {
    const [only] = keys.secrets;
    // A lone key answers the agent's pending request, as on web, and leaves the draft as it was.
    const filled =
      input.canFill &&
      only !== undefined &&
      keys.secrets.length === 1 &&
      keys.text === "" &&
      input.fillRequest(only.value, () => takeOut() !== null);
    if (!filled) offerToSave();
    releaseSaved();
  });
}
