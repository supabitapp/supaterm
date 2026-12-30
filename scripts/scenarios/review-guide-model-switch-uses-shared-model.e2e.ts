import { codexPeer } from "./codex-peer.ts";
import { writeFakeCli } from "@supaterm/provider-testing/fakeCli";
import * as Path from "effect/Path";
import * as FileSystem from "effect/FileSystem";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { SECOND_HOME, startSecondServer } from "./second-server.ts";
import { rpcClient, runPromise, test, WEB } from "./supaterm.ts";

const shared = ProviderInstanceId.make("shared-guide");
const codex = ProviderInstanceId.make("codex");

const setProviders = (home: string, origin: string, codexEnabled: boolean) =>
  runPromise(
    Effect.gen(function* () {
      const client = yield* rpcClient(home, origin);
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      for (const [instanceId, enabled] of [
        [codex, codexEnabled],
        [shared, true],
      ] as const) {
        const homePath = path.join(home, `guide-model-${instanceId}`);
        yield* fs.makeDirectory(homePath, { recursive: true });
        yield* fs.writeFileString(path.join(homePath, "auth.json"), "{}");
        const binaryPath = writeFakeCli({
          directory: path.join(home, "bin"),
          name: `guide-model-${instanceId}`,
          source: codexPeer,
          env: { CODEX_HOME: homePath },
        });
        yield* client["server.updateSettings"]({
          patch: {},
          providerInstanceMutation: {
            operation: "upsert",
            instanceId,
            instance: {
              driver: ProviderDriverKind.make("codex"),
              enabled,
              config: { setupMode: "existing", binaryPath, homePath },
            },
          },
        });
      }
    }).pipe(Effect.scoped),
  );

/** Enabled providers that list models. */
const usableProviders = (home: string, origin: string) =>
  runPromise(
    Effect.gen(function* () {
      const client = yield* rpcClient(home, origin);
      const { providers } = yield* client["server.getConfig"]({});
      return providers
        .filter(({ instanceId }) => instanceId === shared || instanceId === codex)
        .filter(
          (provider) =>
            provider.enabled &&
            provider.installed &&
            provider.auth.status === "authenticated" &&
            provider.models.length > 0,
        )
        .map((provider) => provider.instanceId)
        .toSorted();
    }).pipe(Effect.scoped),
  );

const reviewGuideProvider = (home: string, origin: string) =>
  runPromise(
    Effect.gen(function* () {
      const client = yield* rpcClient(home, origin);
      const { settings } = yield* client["server.getConfig"]({});
      return settings.reviewGuideModelSelection?.instanceId ?? null;
    }).pipe(Effect.scoped),
  );

test(
  "The review guide model switch saves a model every selected environment has",
  WEB,
  async ({ supaterm, app, screen }) => {
    await supaterm.project("demo");
    const origin = app.baseUrl ?? "";
    const server = startSecondServer(origin);
    try {
      const { host, token } = await server.ready;
      await setProviders(SCENARIO_HOME, origin, true);
      await setProviders(SECOND_HOME, host, false);
      await expect
        .poll(() => usableProviders(SCENARIO_HOME, origin), { timeout: 60_000 })
        .toEqual([codex, shared]);
      await expect
        .poll(() => usableProviders(SECOND_HOME, host), { timeout: 60_000 })
        .toEqual([shared]);

      await supaterm.open("/settings/connections");
      await screen.getByRole("button", "Connect an environment").tap();
      const dialog = screen.getByRole("dialog");
      await dialog.getByRole("button", "Address and code", { exact: true }).tap();
      await dialog.getByRole("textbox", "Host", { exact: true }).fill(host);
      await dialog.getByPlaceholder("PAIRCODE").fill(token);
      await dialog.getByRole("button", "Connect", { exact: true }).tap();
      await screen.getByRole("button", "List", { exact: true }).tap();
      await screen.getByRole("button", "More actions for Scenario").waitFor({ timeout: 60_000 });

      await supaterm.open("/settings/source-control");
      const guides = screen.getByRole("switch", "Review guides", { exact: true });
      await guides.waitFor({ timeout: 60_000 });
      await guides.tap();
      await expect(guides).toBeChecked();
      const modelSwitch = screen.getByRole("switch", "Use a separate review guide model");
      await expect(modelSwitch).toBeEnabled();
      await app.screenshot("before-switch");
      await modelSwitch.tap();
      await expect
        .poll(
          () =>
            Promise.all([
              reviewGuideProvider(SCENARIO_HOME, origin),
              reviewGuideProvider(SECOND_HOME, host),
            ]),
          { timeout: 15_000 },
        )
        .toEqual([shared, shared]);
      await app.screenshot("after-switch");
      await expect(modelSwitch).toBeChecked();
    } finally {
      await server.stop();
    }
  },
);
