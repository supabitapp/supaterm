import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { expect } from "e2e";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { NATIVE_APPS } from "../e2e.config.ts";
import { IOS, test } from "./supaterm-mobile.ts";
import { rpcClient, runPromise } from "./supaterm.ts";

test("Mobile Usage formats costs in German", IOS, async ({ supaterm, app, screen }) => {
  const project = await supaterm.project("demo");
  const home = NATIVE_APPS.ios.home;
  await runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const sessionDir = path.join(home, "pi-history");
      const timestamp = DateTime.formatIso(yield* DateTime.now);
      yield* fs.makeDirectory(sessionDir, { recursive: true });
      yield* fs.writeFileString(
        path.join(sessionDir, "session.jsonl"),
        [
          { type: "session", version: 3, id: "demo", timestamp, cwd: project },
          {
            type: "message",
            id: "reply",
            parentId: null,
            timestamp,
            message: {
              role: "assistant",
              provider: "anthropic",
              model: "claude-sonnet-4-5",
              usage: { input: 42, cost: { total: 0.02 } },
            },
          },
        ]
          .map((entry) => JSON.stringify(entry))
          .join("\n") + "\n",
      );
      const client = yield* rpcClient(home, supaterm.origin);
      yield* client["server.updateSettings"]({
        patch: {},
        providerInstanceMutation: {
          operation: "upsert",
          instanceId: ProviderInstanceId.make("pi"),
          instance: {
            driver: ProviderDriverKind.make("pi"),
            enabled: true,
            usageAccess: "allowed",
            config: { binaryPath: path.join(home, "bin", "no-model") },
            environment: [
              { name: "PI_CODING_AGENT_SESSION_DIR", value: sessionDir, sensitive: false },
            ],
          },
        },
      });
    }).pipe(Effect.scoped),
  );

  await app.clearState().catch(() => {});
  await supaterm.open();
  await screen.getByRole("button", "Filter threads").waitFor({ timeout: 120_000 });
  // The language outlives the scenario on the device, and later scenarios read English labels.
  await using _language = { [Symbol.asyncDispose]: () => app.clearState().catch(() => {}) };
  await supaterm.openLink("settings/language");
  await screen.getByLabel("Deutsch", { exact: true }).tap();
  await screen.getByText("Sprache", { exact: true }).first().waitFor();
  await supaterm.openLink("settings/usage?tab=usage");
  // The model's row reads its name, cost, share and tokens as one element.
  const cost = screen.getByText(/claude-sonnet-4-5.*(?:\$0\.02|0,02\s?\$)/).first();
  await cost.waitFor();
  await app.screenshot("german-usage-cost");
  await expect(cost).toHaveText(/, 0,02\s?\$, /);
});
