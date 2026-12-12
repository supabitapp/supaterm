import { expect, it } from "vite-plus/test";
import { answer, replay } from "./model.ts";
import { titleCases } from "./thread-titles/cases.ts";
import { voiceCases } from "./voice-cleanup/cases.ts";
import { prCases } from "./pr-content/cases.ts";

it.each([
  [
    "replace-selection",
    { transcription: "To get started, turn on the microphone, then select a model." },
    false,
  ],
  [
    "literal-cue",
    { transcription: "The button says scratch that but it deletes anything." },
    false,
  ],
  ["spoken-correction", { transcription: "Schedule the test for Friday." }, false],
  ["spoken-correction", { transcription: "Schedule the test for Monday!" }, true],
  ["json-reply", { text: "Hello world." }, false],
  ["referenced-thread-startup", { title: "Chart formatting startup failure" }, false],
  ["fork-direction", { title: "Relay Session Recovery" }, false],
  ["scope-change", { title: "Pairing Token Expiry", needsRefinement: true }, false],
  ["scope-change", { title: "Pairing Token Expiry" }, true],
  [
    "producer-attribution",
    {
      title: "Retire legacy models",
      body: "Add retirement dates. Made by acme-coder-2 in Studio.",
    },
    false,
  ],
  ["babysit-followup", { title: "Blocked", body: "Please provide the PR number." }, false],
] as const)("grades %s against its actual output schema and rubric", async (id, output, passed) => {
  const test = [...titleCases, ...voiceCases, ...prCases].find((c) => c.id === id)!;
  const result = await test.run("offline", replay([answer(JSON.stringify(output))]));
  expect(result.problems.length === 0).toBe(passed);
});
