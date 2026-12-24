import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import { pastedSecretReference } from "@supaterm/client-runtime/secret-request";
import { atomCommandFailureMessage, runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import { EnvironmentId, ThreadId, TurnItemId } from "@supaterm/contracts/baseSchemas";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { useComposerDraftStore } from "~/composerDraftStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  openThreadHandoffDialog,
  threadHandoffDialog,
  threadHandoffEnvironment,
} from "~/state/threadHandoff";
import { usePendingKeys } from "./pendingKeys";
import { retainThreadOverlays } from "./threadOverlayRetention";

it("closes the handoff dialog when no shown thread is its thread", () => {
  appAtomRegistry.reset();
  using _registry = { [Symbol.dispose]: () => appAtomRegistry.reset() };
  const threadA = {
    environmentId: EnvironmentId.make("environment"),
    threadId: ThreadId.make("thread"),
  };
  const threadB = { ...threadA, threadId: ThreadId.make("other-thread") };
  openThreadHandoffDialog(threadA);

  retainThreadOverlays(new Set([scopedThreadKey(threadB), scopedThreadKey(threadA)]));
  expect(appAtomRegistry.get(threadHandoffDialog.atom)?.threadRef).toEqual(threadA);

  retainThreadOverlays(new Set([scopedThreadKey(threadB)]));
  expect(appAtomRegistry.get(threadHandoffDialog.atom)).toBeNull();
});

it.each(["pending", "saved"])(
  "checks for a %s key before starting an agent-requested handoff",
  async (kind) => {
    const from = {
      environmentId: EnvironmentId.make("environment"),
      threadId: ThreadId.make("thread"),
    };
    const store = useComposerDraftStore.getState();
    using _draft = { [Symbol.dispose]: () => store.clearComposerContent(from) };
    const savedKey = pastedSecretReference(
      "EXAMPLE_KEY",
      "/example/secrets/files/0439a05833b753350439a05833b75335",
    );
    const prompt = kind === "saved" ? savedKey : "Continue working";
    store.setPrompt(from, prompt);
    if (kind === "pending") {
      const owner = scopedThreadKey(from);
      let updateKeys: ReturnType<typeof usePendingKeys>[1] | undefined;
      function PendingKeyOwner() {
        [, updateKeys] = usePendingKeys(owner, owner);
        return null;
      }
      renderToString(createElement(PendingKeyOwner));
      updateKeys!(() => [{ id: 1, name: "EXAMPLE_KEY", value: "fake", text: "EXAMPLE_KEY=fake" }]);
    }

    const result = await runAtomCommand(
      appAtomRegistry,
      threadHandoffEnvironment.start,
      {
        environmentId: from.environmentId,
        input: {
          threadId: from.threadId,
          environmentId: EnvironmentId.make("linked-machine"),
          turnItemId: TurnItemId.make("move-request"),
        },
      },
      { reportFailure: false },
    );

    expect(result._tag === "Failure" && atomCommandFailureMessage(result)).toBe(
      "Remove pasted keys from the draft before moving this thread.",
    );
    expect(store.getComposerDraft(from)?.prompt).toBe(prompt);
  },
);
