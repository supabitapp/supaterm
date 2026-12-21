import { expect } from "e2e";

import { startSecondServer } from "./second-server.ts";
import { test, WEB } from "./supaterm.ts";

test(
  "Pairing an environment leaves a reopened Connect an environment dialog open",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    await supaterm.project("demo");
    const server = startSecondServer(app.baseUrl ?? "");
    try {
      const { host, token } = await server.ready;
      await supaterm.open("/settings/connections");
      await screen.getByRole("button", "List", { exact: true }).tap();
      const exchange = `${host}/oauth/token`;
      const requested = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      await browser.route(exchange, async (route) => {
        if (route.request.method !== "POST") return route.fallback();
        requested.resolve();
        await release.promise;
        await route.continue();
      });
      const open = screen.getByRole("button", "Connect an environment", { exact: true });
      const dialog = screen.getByRole("dialog", "Connect an environment", { exact: true });
      const invitation = dialog.getByRole("textbox", "Invitation", { exact: true });
      try {
        await open.tap();
        await dialog.getByRole("button", "Address and code", { exact: true }).tap();
        await dialog.getByRole("textbox", "Host", { exact: true }).fill(host);
        await dialog.getByPlaceholder("PAIRCODE").fill(token);
        await dialog.getByRole("button", "Connect", { exact: true }).tap();
        await requested.promise;
        await browser.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await open.tap();
        await expect(invitation).toBeDisabled();
        release.resolve();
        await expect(invitation).toBeEnabled();
        await expect(invitation).toHaveValue("");
        await app.screenshot("reopened-add-environment");
        await browser.keyboard.press("Escape");
        await screen.getByRole("button", "More actions for Scenario").waitFor();
      } finally {
        release.resolve();
        await browser.unroute(exchange);
      }
    } finally {
      await server.stop();
    }
  },
);
