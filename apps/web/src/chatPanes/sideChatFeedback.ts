import { getMessages, msg } from "gt-react";
import { toastManager } from "../components/ui/toast";

export async function showSideChatNoRoom() {
  const messages = await getMessages();
  toastManager.add({
    id: "side-chat-no-room",
    type: "info",
    title: messages(msg("Close a pane or widen the window to open another side chat.")),
  });
}
