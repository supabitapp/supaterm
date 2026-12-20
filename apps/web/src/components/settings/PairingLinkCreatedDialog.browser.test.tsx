import * as DateTime from "effect/DateTime";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { PairingLinkCreatedDialog } from "./PairingLinkCreatedDialog";

it("allows manual copy of the complete relay invitation when clipboard access is denied", async () => {
  const value = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/pair#token=PAIRCODE`;
  await using _screen = await render(
    <PairingLinkCreatedDialog
      result={{ kind: "relay", value, qrShareable: true }}
      expiresAt={DateTime.makeUnsafe("2099-01-01")}
      listed
      redeemed={false}
      onClose={() => {}}
      finalFocus={createRef()}
    />,
  );
  using _fallback = vi.spyOn(document, "execCommand").mockReturnValue(false);
  using _write = vi
    .spyOn(navigator.clipboard, "writeText")
    .mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
  await expect.element(page.getByRole("button", { name: "Copy for Supaterm" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  const field = page.getByRole("textbox", { name: "Supaterm invitation" });
  await expect.element(field).toHaveFocus();
  expect(field.element().getAttribute("value")).not.toContain(".relay.supaterm.alt");
  const clipboardData = new DataTransfer();
  field
    .element()
    .dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData }));
  expect(clipboardData.getData("text/plain")).toBe(value);
});
