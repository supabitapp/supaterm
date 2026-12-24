import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { parseNewThreadLink } from "@supaterm/client-runtime/prompt-links";
import { expect, it } from "vite-plus/test";

import { useComposerDraftStore } from "~/composerDraftStore";

import { composerPromptLink, promptLinkFor } from "./copyPromptLink";

it("shares readable context labels without references whose payloads cannot travel", () => {
  const link = promptLinkFor(
    "Review [selected code](supaterm-context://v1/code/code_1) with ![screenshot](supaterm-context://v1/image/image_1)",
  );
  expect(link).not.toBeNull();
  const parsed = parseNewThreadLink(new URL(link!).search);
  expect(parsed).toMatchObject({
    value: { prompt: { text: "Review selected code with screenshot" } },
  });
});

it("keeps the first line's indentation, as a sent message does", () => {
  const target = scopeThreadRef(EnvironmentId.make("env-1"), ThreadId.make("thread-2"));
  useComposerDraftStore.getState().setPrompt(target, '    if ready:\n        print("go")\n');

  const link = composerPromptLink({
    target,
    project: undefined,
    providers: [],
    threadModelSelection: null,
    threadStarted: false,
    withContext: false,
  });

  expect(link).not.toBeNull();
  const parsed = parseNewThreadLink(new URL(link!).search);
  expect(parsed).toMatchObject({
    ok: true,
    value: { prompt: { text: '    if ready:\n        print("go")' } },
  });
});
