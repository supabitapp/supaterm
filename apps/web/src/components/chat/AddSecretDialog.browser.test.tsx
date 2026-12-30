import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { AddSecretDialog } from "./AddSecretDialog";

it("masks the value until the reveal button is pressed", async () => {
  await using _screen = await render(
    <AddSecretDialog
      environmentId={EnvironmentId.make("env-1")}
      takenNames={[]}
      onAdd={vi.fn()}
      close={vi.fn()}
    />,
  );
  const value = page.getByLabelText("Value", { exact: true });
  const toggle = page.getByRole("button", { name: "Show Value" });

  await userEvent.type(value, "demo_only");
  await expect.element(value).toHaveAttribute("type", "password");

  await userEvent.click(toggle);
  await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
  await expect.element(value).toHaveAttribute("type", "text");
  await expect.element(value).toHaveFocus();

  await userEvent.click(toggle);
  await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
  await expect.element(value).toHaveAttribute("type", "password");
  await expect.element(value).toHaveValue("demo_only");
});
