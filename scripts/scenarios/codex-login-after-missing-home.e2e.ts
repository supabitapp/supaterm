import { codexPeer } from "./codex-peer.ts";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { writeFakeCli } from "@supaterm/provider-testing/fakeCli";
import { expect } from "e2e";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { run } from "./shell.ts";
import { rpcClient, runPromise, test, WEB } from "./supaterm.ts";

test(
  "Provider settings show a Codex CLI login after its home is created",
  WEB,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("demo");
    const instanceId = ProviderInstanceId.make("codex-login-demo");
    const binaryPath = await runPromise(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const homePath = path.join(project, "fresh-codex-home");
        const binaryPath = writeFakeCli({
          directory: path.join(SCENARIO_HOME, "bin"),
          name: "codex-login-demo",
          source: codexPeer,
          env: { CODEX_HOME: homePath },
        });
        const client = yield* rpcClient(SCENARIO_HOME, app.baseUrl ?? "");
        yield* client["server.updateSettings"]({
          patch: {
            backgroundActivity: {
              profile: "custom",
              baseProfile: "balanced",
              overrides: { providerHealthRefreshInterval: Duration.zero },
            },
          },
          providerInstanceMutation: {
            operation: "upsert",
            instanceId,
            instance: {
              driver: ProviderDriverKind.make("codex"),
              displayName: "Demo Codex",
              enabled: true,
              config: { setupMode: "existing", binaryPath, homePath },
            },
          },
        });
        return binaryPath;
      }).pipe(Effect.scoped),
    );

    try {
      await supaterm.open(`/settings/providers?instanceId=${instanceId}`);
      await screen.getByText("Unavailable", { exact: true }).first().waitFor();
      await runPromise(run(binaryPath, ["login"]));
      try {
        await expect(
          screen.getByText("Signed in · OpenAI API Key", { exact: true }).first(),
        ).toBeVisible();
      } finally {
        await app.screenshot("codex-provider-status-after-terminal-login");
      }

      await runPromise(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const home = path.join(project, "fresh-codex-home");
          yield* fs.rename(home, path.join(project, "previous-codex-home"));
          yield* fs.makeDirectory(home);
        }),
      );
      const status = screen.getByText(/^(?:Signed in · OpenAI API Key|Not signed in)$/).first();
      try {
        await expect.soft(status).toHaveText("Not signed in");
      } finally {
        await app.screenshot("codex-provider-status-after-home-replacement");
      }
    } finally {
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(SCENARIO_HOME, app.baseUrl ?? "");
          yield* client["server.updateSettings"]({
            patch: { backgroundActivity: { profile: "balanced", overrides: {} } },
            providerInstanceMutation: { operation: "remove", instanceId },
          });
        }).pipe(Effect.scoped),
      );
    }
  },
);
