import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Escape cannot dismiss a pending device link and lose the one-time pairing result",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    await supaterm.project("demo");
    await supaterm.open("/settings/access");
    const relay = screen.getByRole("switch", "Enable Encrypted Relay");
    await relay.waitFor();
    const enabled = (await relay.getAttribute("aria-checked")) === "true";
    if (enabled) await relay.tap();
    await expect(relay).toHaveAttribute("aria-checked", "false");
    const dialog = screen.getByRole("dialog", "Add a device", { exact: true });
    const name = dialog.getByPlaceholder("e.g. Living room iPad");

    const pairingToken = "**/api/auth/pairing-token";
    const release = Promise.withResolvers<void>();
    await browser.route(pairingToken, async (route) => {
      if (route.request.method !== "POST") return route.fallback();
      await release.promise;
      await route.continue();
    });

    try {
      await browser.locator("#connections-environment").getByRole("button", "Add device").tap();
      await name.fill("Living room tablet");
      await dialog.getByRole("button", "Create link and QR code").tap();
      await dialog.getByText("Creating link…").waitFor();
      await browser.keyboard.press("Escape");
      await expect(name).toBeDisabled();
      await app.screenshot("pending-device-link");
      release.resolve();
      await expect(screen.getByRole("heading", /Your pairing (link|code) is ready/)).toBeVisible();
    } finally {
      release.resolve();
      await browser.unroute(pairingToken);
      if (enabled) {
        await app.open("/settings/access");
        await relay.check();
      }
    }
  },
);
