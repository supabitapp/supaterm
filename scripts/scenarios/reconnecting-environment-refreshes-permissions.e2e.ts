import { expect } from "e2e";
import * as Schema from "effect/Schema";

import { SECOND_HOME, startSecondServer } from "./second-server.ts";
import { makeState, runPromise, test, WEB } from "./supaterm.ts";

const decodePairing = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ credential: Schema.String })),
);

test(
  "Removing and pairing the same environment again replaces its previous permissions",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    await supaterm.project("demo");
    const server = startSecondServer(app.baseUrl ?? "");
    try {
      const { host, token } = await server.ready;
      const { cli } = makeState(SECOND_HOME);
      const issued = await runPromise(
        cli(["auth", "pairing", "create", "--scope", "orchestration:read", "--json"]),
      );
      const { credential } = await runPromise(decodePairing(issued.stdout));
      await supaterm.open("/settings/connections");
      await screen.getByRole("button", "List", { exact: true }).tap();
      const actions = screen.getByRole("button", "More actions for Scenario");
      const permission = browser
        .locator('[id^="remote-permissions-"] li')
        .filter({ hasText: "Operate tasks" });
      const pair = async (code: string) => {
        await screen.getByRole("button", "Connect an environment").tap();
        const dialog = screen.getByRole("dialog", "Connect an environment", { exact: true });
        await dialog.getByRole("button", "Address and code", { exact: true }).tap();
        await dialog.getByRole("textbox", "Host", { exact: true }).fill(host);
        await dialog.getByPlaceholder("PAIRCODE").fill(code);
        await dialog.getByRole("button", "Connect", { exact: true }).tap();
        await actions.waitFor();
        await browser.locator('[aria-controls^="remote-permissions-"]').tap();
      };
      await pair(credential);
      await expect(permission).toContainText("Not granted");

      await actions.press("Enter");
      await screen.getByRole("menuitem", "Remove from this device…").press("Enter");
      await screen.getByRole("button", "Confirm").press("Enter");
      await actions.waitFor({ state: "hidden" });
      await expect(permission).toBeHidden();

      await pair(token);
      await expect(permission).toContainText("Allowed");
      await app.screenshot("new-connection-permissions");
    } finally {
      await server.stop();
    }
  },
);
