import { assert, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";

import { decideProviderSessionTransition } from "./ProviderSessionTransitionPolicy.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const base = {
  driver,
  continuationIdentity: { driverKind: driver, continuationKey: "codex:account:one" },
  modelSelection: { instanceId, model: "gpt-5.1-codex" },
  runtimeMode: "full-access" as const,
  workspace: "/repo",
};

it("reuses a compatible session", () => {
  assert.deepEqual(
    decideProviderSessionTransition({ current: base, target: { ...base, available: true } }),
    { type: "reuse" },
  );
});
