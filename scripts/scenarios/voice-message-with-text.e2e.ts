/// <reference lib="dom" />
import type { EnvironmentSpeechStatus } from "@supaterm/contracts/speech";
import { expect } from "e2e";

import { test, WEB } from "./supaterm.ts";

test(
  "Sending a recording with text and a file frees the composer and keeps them together",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("demo");
    const thread = await supaterm.thread({ project, title: "Voice notes", messages: ["first"] });
    const status = {
      supported: true,
      state: "ready",
      modelId: "scenario-speech",
      model: "Scenario speech model",
      size: 1_048_576,
      supportsStreaming: false,
      supportsTranslation: false,
      acceleration: "cpu",
      benchmarkTier: "cpu",
      modelUnloadTimeout: "never",
      gpuDevices: [],
    } satisfies EnvironmentSpeechStatus;
    await browser.route(/\/api\/voice\/status$/, (route) => route.fulfill({ json: status }));
    await browser.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const context = new AudioContext();
        const microphone = context.createMediaStreamDestination();
        const signal = context.createOscillator();
        signal.connect(microphone);
        signal.start();
        await context.resume();
        return microphone.stream;
      };
    });
    const transcribing = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await browser.route(/\/api\/voice\/transcribe(?:\?|$)/, async (route) => {
      transcribing.resolve();
      await release.promise;
      await route.fulfill({ json: { text: "the login bug" } });
    });

    await supaterm.open(thread);
    await screen.getByText("first fixture turn complete").waitFor({ timeout: 120_000 });
    const editor = screen.getByRole("textbox");
    await editor.tap();
    await editor.fill("Fix this:");
    await browser.evaluate(() => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File(["Login fails"], "notes.txt", { type: "text/plain" }));
      document.activeElement?.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
      return null;
    });
    await expect(editor).toContainText("notes.txt");
    const microphone = screen.getByRole("button", "Voice input", { exact: true });
    await microphone.tap();
    await screen.getByRole("button", "Stop and review").waitFor();
    await browser
      .locator('button[aria-label="Send voice message"],button[aria-label="Transcribe and send"]')
      .tap();
    try {
      await transcribing.promise;
      await app.screenshot("while-transcribing");
      await expect(microphone).toBeVisible({ timeout: 3000 });
      await editor.fill("Next message");
    } finally {
      release.resolve();
    }
    const sent = browser.locator('[data-message-role="user"]').filter({ hasText: "the login bug" });
    await expect(sent).toContainText(/Fix this:.*notes\.txt.*the login bug/s);
    await expect(editor).toHaveText("Next message");
    await app.screenshot("delivered-with-text");
  },
);
