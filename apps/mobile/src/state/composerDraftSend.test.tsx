import { RegistryContext } from "@effect/atom-react";
import { act, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";

import { useSubmitAfterNativeImages } from "../features/threads/useSubmitAfterNativeImages";
import { appAtomRegistry } from "./atom-registry";
import { requestDraftSend, useCanSendDraft, useDraftSender } from "./composerDraftSend";

it("sends the draft as last written, once the editor has it, only while its composer can send", async () => {
  const sent: string[] = [];
  let editorText = "";
  let write = (_: string) => {};
  let setEnabled = (_: boolean) => {};
  let canSend = false;
  function Composer() {
    const [draft, setDraft] = useState("before");
    const [enabled, enable] = useState(true);
    write = setDraft;
    setEnabled = enable;
    useLayoutEffect(() => {
      editorText = draft;
    }, [draft]);
    const queue = useSubmitAfterNativeImages({
      draftKey: "thread",
      readResetGeneration: () => 0,
      blocked: false,
      onPasteImages: async () => true,
      onSubmit: () => sent.push(`${draft} / ${editorText}`),
    });
    useDraftSender("thread", enabled ? queue.sendAfterCommit : null);
    return null;
  }
  function Sheet() {
    canSend = useCanSendDraft("thread");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <Composer />
        <Sheet />
      </RegistryContext.Provider>,
    ),
  );
  expect(canSend).toBe(true);

  await act(async () => {
    write("quote");
    requestDraftSend("thread");
    requestDraftSend("another thread");
  });
  expect(sent).toEqual(["quote / quote"]);

  await act(async () => setEnabled(false));
  expect(canSend).toBe(false);
  await act(async () => requestDraftSend("thread"));
  await act(async () => setEnabled(true));
  expect(sent).toEqual(["quote / quote"]);

  await act(async () => root.unmount());
});
