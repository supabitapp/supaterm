import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Cancelling a pending invitation revokes the late result and allows another invitation",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    await supaterm.project("demo");
    await supaterm.open("/settings/access");
    const relay = screen.getByRole("switch", "Enable Encrypted Relay");
    await relay.waitFor();
    const enabled = (await relay.getAttribute("aria-checked")) === "true";
    if (enabled) await relay.tap();
    await expect(relay).toHaveAttribute("aria-checked", "false");
    const dialog = screen.getByRole("dialog", "Pair a device", { exact: true });
    const name = dialog.getByPlaceholder("e.g. Living room iPad");

    const pairingToken = "**/api/auth/pairing-token";
    const release = Promise.withResolvers<void>();
    const revoked = Promise.withResolvers<void>();
    const revokeLink = "**/api/auth/pairing-links/revoke";
    await browser.route(revokeLink, async (route) => {
      if (route.request.method !== "POST") return route.fallback();
      await route.continue();
      revoked.resolve();
    });
    await browser.route(pairingToken, async (route) => {
      if (route.request.method !== "POST") return route.fallback();
      await release.promise;
      await route.continue();
    });

    const addDevice = screen.getByRole("button", "Pair a device", { exact: true });
    const create = dialog.getByRole("button", "Create invitation");
    try {
      await addDevice.tap();
      await name.fill("Living room tablet");
      await create.tap();
      await dialog.getByText("Creating invitation…").waitFor();
      await expect(name).toBeDisabled();
      await app.screenshot("pending-device-link");
      await browser.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      release.resolve();
      await revoked.promise;

      await addDevice.tap();
      await create.tap();
      await expect(screen.getByRole("heading", "Connect a device")).toBeVisible();
    } finally {
      release.resolve();
      await browser.unroute(pairingToken);
      await browser.unroute(revokeLink);
      if (enabled) {
        await app.open("/settings/access");
        await relay.check();
      }
    }
  },
);
