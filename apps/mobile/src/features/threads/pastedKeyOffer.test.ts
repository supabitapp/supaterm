import { expect, it, vi } from "vite-plus/test";

import { offerPastedKeys } from "./pastedKeyOffer";

const KEY = `ghp_${"aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(2).slice(0, 36)}`;

type Input = Parameters<typeof offerPastedKeys>[1];

function setup(text = "", permissions = { canStore: true, canFill: true }) {
  const offering = { current: false };
  const frames: Array<() => void> = [];
  let draft = text;
  let held: string | null = null;
  const ask = vi.fn<Input["ask"]>();
  const save = vi.fn<Input["save"]>(() => Promise.resolve());
  const fillRequest = vi.fn<Input["fillRequest"]>(() => false);
  const onStillInDraft = vi.fn();
  return {
    offering,
    ask,
    save,
    fillRequest,
    onStillInDraft,
    draft: () => draft,
    /** What a save to the device would hold now. */
    saved: () => held ?? draft,
    write: (next: string) => {
      draft = next;
    },
    /** What the native editor's change event does. */
    paste: (next: string) => {
      const previous = draft;
      draft = next;
      offerPastedKeys(
        { previous, next },
        {
          ...permissions,
          offering,
          ask,
          save,
          fillRequest,
          onStillInDraft,
          afterEdit: (run) => frames.push(run),
          draft: {
            text: () => draft,
            replace: (left) => {
              draft = left.text;
            },
            insert: (inserted, { text: from, start, end }) => {
              expect(draft).toBe(from);
              draft = from.slice(0, start) + inserted + from.slice(end);
            },
            holdSaved: (value) => {
              held = value;
              return () => {
                held = null;
              };
            },
          },
        },
      );
    },
    frame: () => frames.splice(0).forEach((run) => run()),
  };
}

it("takes a key out of the draft when dictated text lands before it", async () => {
  const state = setup("intro");
  state.paste(`intro ${KEY}`);
  expect(state.saved()).not.toContain(KEY);
  state.write(`intro and spoken words ${KEY}`);
  expect(state.saved()).not.toContain(KEY);

  state.frame();
  expect(state.saved()).toBe("intro and spoken words");
  const [keys, answer] = state.ask.mock.lastCall!;
  expect(keys.secrets.map(({ value }) => value)).toEqual([KEY]);

  answer.save();
  expect(state.save.mock.lastCall![1]).toMatchObject({
    text: "intro and spoken words",
    caret: "intro and spoken words".length,
  });
  expect(state.offering.current).toBe(true);
  await Promise.resolve();
  await Promise.resolve();
  expect(state.offering.current).toBe(false);
});

it("puts the draft back as it was when the user pastes the key as text", () => {
  const state = setup("before after");
  const pasted = `before ${KEY} after`;
  state.paste(pasted);
  state.frame();
  expect(state.draft()).not.toContain(KEY);
  state.ask.mock.lastCall![1].pasteAsText();
  expect(state.draft()).toBe(pasted);
  expect(state.offering.current).toBe(false);
});

it("fills a pending request only once the key is out of the draft", () => {
  const state = setup();
  const filled: string[] = [];
  state.fillRequest.mockImplementation((value, consume) => {
    if (consume()) filled.push(value);
    return true;
  });
  state.paste(KEY);
  expect(state.fillRequest).not.toHaveBeenCalled();
  state.write(`spoken words ${KEY}`);
  state.frame();
  expect(filled).toEqual([KEY]);
  expect(state.saved()).toBe("spoken words ");
  expect(state.ask).not.toHaveBeenCalled();

  // Another edit broke the key up: it is not taken, and the user hears that it is still there.
  state.write("");
  state.paste(KEY);
  const broken = `${KEY.slice(0, 12)} spoken ${KEY.slice(12)}`;
  state.write(broken);
  state.frame();
  expect(filled).toEqual([KEY]);
  expect(state.draft()).toBe(broken);
  expect(state.onStillInDraft).toHaveBeenCalledOnce();
});
