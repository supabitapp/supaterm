import "~/index.css";
import { DEFAULT_CLIENT_SETTINGS } from "@supaterm/contracts/settings";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { SidebarRowLayoutRow } from "./SidebarRowLayoutRow";

it("arranges Detailed rows only, and stays on Detailed when the arrangement resets", async () => {
  const previous = getClientSettings();
  using _settings = { [Symbol.dispose]: () => __setClientSettingsForTests(previous) };
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  await using screen = await render(<SidebarRowLayoutRow />);
  const rows = screen.getByRole("combobox", { name: "Sidebar thread rows" });
  await expect.element(rows).toHaveTextContent("Compact");
  await expect.element(screen.getByRole("button", { name: "Customize" })).not.toBeInTheDocument();
  await rows.click();
  await screen.getByRole("option", { name: "Detailed" }).click();
  // Counts as an edit, so a layout an agent set earlier cannot replace the choice.
  expect(getClientSettings().sidebarRowLayoutSetAt).not.toBe("");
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
  expect(getClientSettings().sidebarThreadRows).toBe("detailed");
});
