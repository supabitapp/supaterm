import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { SECOND_HOME, startSecondServer } from "./second-server.ts";
import { rpcClient, runPromise, test, WEB } from "./supaterm.ts";

const claude = ProviderInstanceId.make("claudeAgent");

/**
 * A machine with Claude and no Codex. Codex stays enabled, as by default: once it is turned off,
 * the server itself replaces the default text model.
 */
const useClaudeWithoutCodex = (home: string, origin: string) =>
  runPromise(
    Effect.gen(function* () {
      const client = yield* rpcClient(home, origin);
      yield* client["server.updateSettings"]({
        patch: {},
        providerInstanceMutation: {
          operation: "upsert",
          instanceId: claude,
          instance: { driver: ProviderDriverKind.make("claudeAgent"), enabled: true },
        },
      });
      yield* client["server.updateSettings"]({
        patch: {},
        providerInstanceMutation: {
          operation: "upsert",
          instanceId: ProviderInstanceId.make("codex"),
          instance: {
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            config: { setupMode: "existing", binaryPath: "codex-is-not-installed" },
          },
        },
      });
    }).pipe(Effect.scoped),
  );

const savedProvider = (
  home: string,
  origin: string,
  key: "speechPostProcessingModelSelection" | "sourceControlWriterModelSelection",
) =>
  runPromise(
    Effect.gen(function* () {
      const client = yield* rpcClient(home, origin);
      const { settings } = yield* client["server.getConfig"]({});
      return settings[key]?.instanceId ?? null;
    }).pipe(Effect.scoped),
  );

const cleanupProvider = (home: string, origin: string) =>
  savedProvider(home, origin, "speechPostProcessingModelSelection");

test(
  "The cleanup model switch saves a model the environments have",
  WEB,
  async ({ supaterm, app, screen }) => {
    await supaterm.project("demo");
    const origin = app.baseUrl ?? "";
    const server = startSecondServer(origin);
    try {
      const { host, token } = await server.ready;
      await useClaudeWithoutCodex(SCENARIO_HOME, origin);
      await useClaudeWithoutCodex(SECOND_HOME, host);

      const cleanupSwitch = screen.getByRole("switch", "Use a separate cleanup model");
      const openCleanup = async () => {
        await supaterm.open("/settings/voice");
        await screen.getByRole("switch", "Clean up transcripts").waitFor();
        if (!(await cleanupSwitch.isVisible())) {
          await screen.getByRole("button", "Advanced", { exact: true }).tap();
        }
        await expect(cleanupSwitch).toBeEnabled();
      };

      const cleanup = screen.getByRole("switch", "Clean up transcripts");
      await supaterm.open("/settings/voice");
      await cleanup.waitFor({ timeout: 60_000 });
      await cleanup.tap();
      await expect(cleanup).toBeChecked();
      await openCleanup();
      await cleanupSwitch.tap();
      await expect(cleanupSwitch).toBeChecked();
      await app.screenshot("one-environment");
      await expect.soft(await cleanupProvider(SCENARIO_HOME, origin)).toBe(claude);
      await cleanupSwitch.tap();
      await expect(cleanupSwitch).not.toBeChecked();

      await supaterm.open("/settings/connections");
      await screen.getByRole("button", "Add environment").tap();
      const dialog = screen.getByRole("dialog", "Add Environment", { exact: true });
      await dialog.getByPlaceholder("backend.example.com").fill(host);
      await dialog.getByPlaceholder("PAIRCODE").fill(token);
      await dialog.getByRole("button", "Add environment", { exact: true }).tap();
      await dialog.waitFor({ state: "hidden" });

      await openCleanup();
      await cleanupSwitch.tap();
      await app.screenshot("two-environments");
      await expect(cleanupSwitch).toBeChecked();
      expect(await cleanupProvider(SCENARIO_HOME, origin)).toBe(claude);
      expect(await cleanupProvider(SECOND_HOME, host)).toBe(claude);

      const writerSwitch = screen.getByRole("switch", "Use a separate source control writer model");
      await supaterm.open("/settings/source-control");
      const advanced = screen.getByRole("button", "Advanced", { exact: true });
      await advanced.waitFor();
      if (!(await writerSwitch.isVisible())) await advanced.tap();
      await expect(writerSwitch).toBeEnabled();
      await writerSwitch.tap();
      await app.screenshot("writer-two-environments");
      await expect(writerSwitch).toBeChecked();
      for (const [home, address] of [
        [SCENARIO_HOME, origin],
        [SECOND_HOME, host],
      ] as const) {
        expect(await savedProvider(home, address, "sourceControlWriterModelSelection")).toBe(
          claude,
        );
      }
    } finally {
      await server.stop();
    }
  },
);
