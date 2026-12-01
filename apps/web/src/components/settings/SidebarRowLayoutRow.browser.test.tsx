import "~/index.css";
import { DEFAULT_CLIENT_SETTINGS } from "@supaterm/contracts/settings";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { SidebarRowLayoutRow } from "./SidebarRowLayoutRow";

it("saves keyboard layout changes and restores the default from the editor", async () => {
  const previous = getClientSettings();
  using _settings = { [Symbol.dispose]: () => __setClientSettingsForTests(previous) };
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  await using screen = await render(<SidebarRowLayoutRow />);
  await screen.getByRole("button", { name: "Customize" }).click();
  const title = screen.getByRole("button", { name: "Move Thread title", exact: true });
  await expect.element(title).toBeVisible();
  title.element().focus();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(screen.getByRole("button", { name: "Reset", exact: true })).toBeEnabled();
  expect(getClientSettings().sidebarRowLayout.middle).toContain("title:truncate");
  await screen.getByRole("button", { name: "Reset", exact: true }).click();
  await expect.element(screen.getByRole("button", { name: "Done" })).toHaveFocus();
  expect(getClientSettings().sidebarRowLayout).toEqual(DEFAULT_CLIENT_SETTINGS.sidebarRowLayout);
});
