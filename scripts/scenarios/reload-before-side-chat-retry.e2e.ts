import { expect } from "e2e";

import { expectOnlySentSideChat, loseSideChatForkReply } from "./side-chat-fork-retry.ts";
import { test, WEB } from "./supaterm.ts";

test(
  "Reloading before retrying a side chat does not leave an extra empty side chat",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const parent = await loseSideChatForkReply(supaterm, browser, screen, true);
    await supaterm.open(parent);
    const composer = screen.getByRole("textbox", "Message Side chat");
    await expect(composer).toContainText("What should we check?");
    await composer.press("Enter");
    await expectOnlySentSideChat(supaterm, browser, screen, parent);
    await app.screenshot("side-chats-after-reloading-and-retrying");
  },
);
