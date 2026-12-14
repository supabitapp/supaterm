import { ProviderInstanceId } from "@supaterm/contracts";
import { makeAcpContractDriver } from "@supaterm/provider-acp/testing";
import * as AdapterContract from "@supaterm/provider-testing/adapterContract";
import { resolveSelfInvocation } from "@supaterm/shared/nodeRuntime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { GrokSettings } from "../settings.ts";
import { GROK_DEFAULT_MODEL_SLUG } from "./acpSupport.ts";
import { GROK_PROVIDER, makeGrokAdapterV2 } from "./adapter.ts";

const GROK_SETTINGS = Schema.decodeSync(GrokSettings)({});

AdapterContract.suite(
  "GrokAdapterV2",
  makeAcpContractDriver({
    driver: GROK_PROVIDER,
    defaultModel: GROK_DEFAULT_MODEL_SLUG,
    makeAdapter: ({ attach }) =>
      Effect.gen(function* () {
        const selfInvocation = yield* resolveSelfInvocation();
        return yield* makeGrokAdapterV2({
          instanceId: ProviderInstanceId.make("grok-contract"),
          settings: GROK_SETTINGS,
          environment: {},
          hostPlatform: "linux",
          selfInvocation,
          makeRuntime: (input) => Effect.succeed(attach(input)),
        });
      }),
  }),
);
