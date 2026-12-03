import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./supaterm.ts";

test(
  "Quoted thread search excludes title words with a following Hindi vowel sign",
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

    const longer = "Open किताबें";
    await supaterm.thread({ project, title: longer, messages: ["Start"] });
    const thread = await supaterm.thread({ project, title: "Open किताब", messages: ["Start"] });
    await supaterm.open(thread);

    await screen.getByRole("button", "Search").tap();
    const palette = screen.getByRole("dialog", "Command palette");
    await palette.getByRole("combobox").fill('"open किताब"');
    const results = palette.getByRole("listbox");
    await results.getByText("Open किताब", { exact: true }).waitFor();
    await app.screenshot("quoted-hindi-title-results");
    await expect(results.getByText(longer, { exact: true })).toHaveCount(0);
  },
);
