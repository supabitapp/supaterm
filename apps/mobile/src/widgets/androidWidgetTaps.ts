import { tryOpenExternalUrl } from "../lib/openExternalUrl";

const tapUrls = new Map<string, string | (() => string)>();
let listening = false;

export async function openOnWidgetTap(widget: string, url: string | (() => string) | undefined) {
  if (url === undefined) tapUrls.delete(widget);
  else tapUrls.set(widget, url);
  if (listening) return;
  listening = true;
  const { addUserInteractionListener } = await import("expo-widgets");
  // expo-widgets lacks Android widgetURL. Button events need a live JS runtime to open the app.
  addUserInteractionListener((event) => {
    const url = tapUrls.get(event.source);
    const target = typeof url === "function" ? url() : url;
    if (target !== undefined) void tryOpenExternalUrl(target);
  });
}
