// oxlint-disable effecttsgo/node-builtin-import -- standalone script for rendering mobile assets.
import * as NodeFSP from "node:fs/promises";
import { chromium } from "playwright";

import { VOICE_INPUT_CUE_SOUNDS } from "../src/speech/voiceInputCues.ts";

const sampleRate = 44_100;
const output = new URL("../../mobile/assets/sounds/", import.meta.url);
const ruido = import.meta.resolve("@anaarsonist/ruido");

function monoWav(samples: number[]) {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  samples.forEach((sample, index) => wav.writeInt16LE(sample, 44 + index * 2));
  return wav;
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("https://ruido.invalid/**", async (route) => {
    const file = new URL(route.request().url()).pathname.slice(1);
    if (!file) return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
    return route.fulfill({
      contentType: "text/javascript",
      body: await NodeFSP.readFile(new URL(`./${file}`, ruido)),
    });
  });
  await page.goto("https://ruido.invalid/");
  for (const [cue, [sound, options]] of Object.entries(VOICE_INPUT_CUE_SOUNDS)) {
    const samples = await page.evaluate(
      async ({ sound, options, sampleRate, entry }) => {
        const { renderToBuffer }: typeof import("@anaarsonist/ruido") = await import(entry);
        Math.random = () => 0.5;
        const audio = await renderToBuffer(sound, { ...options, sampleRate });
        const right = audio.getChannelData(1);
        const mono = Array.from(audio.getChannelData(0), (left, index) =>
          Math.round(((left + (right[index] ?? 0)) / 2) * 32767),
        );
        const last = mono.findLastIndex((sample) => Math.abs(sample) > 5);
        if (last < 0) throw new Error(`Silent cue: ${sound}`);
        return mono.slice(0, last + 1 + sampleRate / 100);
      },
      { sound, options, sampleRate, entry: "./index.js" },
    );
    await NodeFSP.writeFile(new URL(`voice-input-${cue}.wav`, output), monoWav(samples));
  }
} finally {
  await browser.close();
}
