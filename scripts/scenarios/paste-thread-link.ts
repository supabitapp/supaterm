/// <reference lib="dom" />
import type { Browser } from "@e2e-dev/web";
import type { Screen } from "e2e";

import type { Supaterm } from "./supaterm.ts";

export async function sendPastedThreadLink(
  { supaterm, browser, screen }: { supaterm: Supaterm; browser: Browser; screen: Screen },
  markdown: (links: { href: string; url: string }) => string,
) {
  const project = await supaterm.project("demo");
  const source = await supaterm.thread({
    project,
    title: "Release checklist",
    messages: ["Draft"],
  });
  const target = await supaterm.thread({ project, title: "Review notes", messages: ["Start"] });
  await supaterm.open(target);
  await screen.getByRole("textbox").tap();
  const links = await browser.evaluate((threadId) => {
    const environment = window.location.pathname.split("/")[1]!;
    return {
      href: `supaterm-thread://v2/${decodeURIComponent(environment)}/${threadId}`,
      url: `${window.location.origin}/${environment}/${encodeURIComponent(threadId)}`,
    };
  }, source.threadId);
  await browser.evaluate((text) => {
    const editor = document.activeElement;
    if (!(editor instanceof HTMLElement) || !editor.isContentEditable) {
      throw new Error("The composer is not focused");
    }
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    editor.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
    return null;
  }, markdown(links));
  await browser.keyboard.press("Enter");
  await screen.getByText("second fixture turn complete").waitFor();
  return { ...links, chip: screen.getByRole("link", "Thread, Release checklist", { exact: true }) };
}
