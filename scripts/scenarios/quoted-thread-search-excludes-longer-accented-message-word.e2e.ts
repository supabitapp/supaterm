import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./supaterm.ts";

test(
  "Quoted single-word search excludes longer message words after an accent",
  WEB,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("demo");
    await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(SCENARIO_HOME, app.baseUrl);
        yield* client.subscribeServerConfig({}).pipe(
          Stream.filter((event) => {
            const providers =
              event.type === "snapshot"
                ? event.config.providers
                : event.type === "providerStatuses"
                  ? event.payload.providers
                  : [];
            return providers.some(
              (provider) =>
                provider.instanceId === "devReplay" &&
                provider.models?.some((model) => model.slug === "multi-turn"),
            );
          }),
          Stream.runHead,
        );
      }).pipe(Effect.scoped, Effect.timeout("30 seconds")),
    );

    for (const [title, message] of [
      ["Lunch notes", "Cafe\u0301teria"],
      ["Break notes", "Cafe today"],
    ] as const) {
      const thread = await supaterm.thread({ project, title, messages: ["Start"] });
      await supaterm.open(thread);
      await screen.getByText("first fixture turn complete").waitFor();
      const composer = screen.getByRole("textbox");
      await composer.fill(message);
      await composer.press("Enter");
      await screen.getByText("second fixture turn complete").waitFor();
    }

    await screen.getByRole("button", "Search").tap();
    const palette = screen.getByRole("dialog", "Command palette");
    await palette.getByRole("combobox").fill('"cafe"');
    const results = palette.getByRole("listbox");
    await results.getByText("Break notes", { exact: true }).waitFor();
    await app.screenshot("quoted-single-word-message-results");
    await expect(results.getByText("Lunch notes", { exact: true })).toHaveCount(0);
  },
);
