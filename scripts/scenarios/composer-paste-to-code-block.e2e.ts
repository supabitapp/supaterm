/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Pasting into an unfocused composer appends literal text inside its last code block",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("demo");
    const thread = await supaterm.thread({
      project,
      title: "Paste into code",
      messages: ["first"],
    });
    await supaterm.open(thread);
    const composer = screen.getByRole("textbox");
    await composer.tap();

    await browser.evaluate(() => {
      const editor = document.activeElement;
      if (!(editor instanceof HTMLElement) || !editor.isContentEditable) {
        throw new Error("The composer is not focused");
      }
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "```text\nprefix \n```");
      editor.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
      editor.blur();
      return null;
    });
    const pasteUnfocused = (text: string, html: string) =>
      browser.evaluate(
        (clipboard) => {
          const active = document.activeElement;
          if (active instanceof HTMLElement) active.blur();
          const clipboardData = new DataTransfer();
          clipboardData.setData("text/plain", clipboard.text);
          clipboardData.setData("text/html", clipboard.html);
          document.body.dispatchEvent(
            new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
          );
          return null;
        },
        { text, html },
      );
    const readCode = () =>
      browser.evaluate(() => {
        return (
          document.querySelector('[data-testid="composer-editor"] pre code')?.textContent ?? null
        );
      });

    await pasteUnfocused("Setup guide", '<a href="https://example.com/setup">Setup guide</a>');
    await app.screenshot("pasted-into-code-block");
    expect(await readCode()).toBe("prefix Setup guide");

    const key = `ghp_${"aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(2).slice(0, 36)}`;
    await pasteUnfocused(
      `Setup guide\n${key}`,
      `<p><a href="https://example.com/setup">Setup guide</a></p><p>${key}</p>`,
    );
    await screen.getByText("GITHUB_TOKEN").waitFor();
    await app.screenshot("pasted-key-beside-code-block");
    expect(await readCode()).toBe("prefix Setup guideSetup guide\n");
  },
);
