import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import { describe } from "@effect/vitest";

import { GrokOrchestratorReplayHarness } from "../src/orchestration-v2/Adapters/GrokAdapter.testkit.ts";
import { itRunsReplayFixtures, runReplayFixture } from "../testkit/ProviderReplayFixtures.ts";

describe("Grok replay fixtures", () => {
  itRunsReplayFixtures("grok", (input) =>
    runReplayFixture({ ...input, harness: GrokOrchestratorReplayHarness }).pipe(
      Effect.provide(NodeCrypto.layerSecureRandom),
    ),
  );
});
