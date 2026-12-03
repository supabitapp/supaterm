import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@supaterm/contracts";
import { expect, it } from "vite-plus/test";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { openThreadHandoffDialog, threadHandoffDialogThreadAtom } from "~/state/threadHandoff";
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
  expect(appAtomRegistry.get(threadHandoffDialogThreadAtom)).toEqual(threadA);

  retainThreadOverlays(new Set([scopedThreadKey(threadB)]));
  expect(appAtomRegistry.get(threadHandoffDialogThreadAtom)).toBeNull();
});
