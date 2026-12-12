import { expectOnlySentSideChat, loseSideChatForkReply } from "./side-chat-fork-retry.ts";
import { test, WEB } from "./supaterm.ts";

test(
  "Retrying a side chat after reconnecting does not leave an extra empty side chat",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const parent = await loseSideChatForkReply(supaterm, browser, screen, false);
    await expectOnlySentSideChat(supaterm, browser, screen, parent);
    await app.screenshot("side-chats-after-retry");
  },
);
