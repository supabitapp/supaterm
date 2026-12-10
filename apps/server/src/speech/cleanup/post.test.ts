// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.

import { describe, expect, it } from "vite-plus/test";
import {
  alignEmailHandles,
  CompoundVocabulary,
  finishCleanup,
  normalizeDeveloperTokens,
  normalizeMixedDotEmails,
} from "./post.ts";

describe("CompoundVocabulary", () => {
  const saved = (...terms: string[]) => CompoundVocabulary.of(terms);
  const screen = (...terms: string[]) => CompoundVocabulary.of([], terms);
  const active = saved("CloudSync", "GraphEngine", "stream-kit", "query-core", "INLINE", "set-up");
  const peers = ["peakShare", "stickySpill", "Flip-Dot", "CloudSync"];
  const spoken = "What is peak share again? Clean the sticky spill. Flip dot and Cloud sync.";

  it.each([
    [
      active,
      "Switch the Cloud sync worker to stream kit.",
      "Switch the CloudSync worker to stream-kit.",
    ],
    [
      active,
      "Update Graph Engine's cache and (query core), please.",
      "Update GraphEngine's cache and (query-core), please.",
    ],
    [active, "Cloud. Sync starts now.", "Cloud. Sync starts now."],
    [active, "Keep it in line and set up the test.", "Keep it in line and set up the test."],
    [saved("StreamKit", "stream-kit"), "Use stream kit here.", "Use StreamKit here."],
    [
      CompoundVocabulary.of(["CloudSync"], ["dark-mode", "login-flow", "react-query"]),
      "Switch to Cloud sync now.",
      "Switch to CloudSync now.",
    ],
    [
      CompoundVocabulary.of(["CloudSync"], ["dark-mode", "login-flow", "react-query"]),
      "Turn on dark mode, then fix the login flow.",
      "Turn on dark mode, then fix the login flow.",
    ],
    [
      CompoundVocabulary.of(["CloudSync"], ["dark-mode", "login-flow", "react-query"]),
      "Warm the react query cache.",
      "Warm the react query cache.",
    ],
    [saved("react-query"), "Warm the react query cache.", "Warm the react-query cache."],
    [screen(...peers), spoken, spoken],
    [
      saved(...peers),
      spoken,
      "What is peakShare again? Clean the stickySpill. Flip-Dot and CloudSync.",
    ],
    [screen("k8s"), "Use k 8 s.", "Use k8s."],
    [
      saved("NaN", "gRPC", "GPT4", "iOS", "InAn", "OnA"),
      "Handle n a n in g rpc on i os with gpt 4.",
      "Handle NaN in gRPC on iOS with GPT4.",
    ],
    [
      saved("NaN", "gRPC", "GPT4", "iOS", "InAn", "OnA"),
      "Wait in an hour and put it on a shelf, as a test.",
      "Wait in an hour and put it on a shelf, as a test.",
    ],
  ])("joins case %#: %j", (vocabulary, heard, written) => {
    expect(vocabulary.join(heard)).toBe(written);
  });
});

describe("alignEmailHandles", () => {
  it.each([
    [
      "Hi Elena Morales, I sent the summary to elena.morals@example.com today.",
      "Hi Elena Morales, I sent the summary to elena.morales@example.com today.",
    ],
    [
      "Ask Jonah Lindqvist at jonah.lindquist@acme.org for the staging credentials.",
      "Ask Jonah Lindqvist at jonah.lindqvist@acme.org for the staging credentials.",
    ],
    [
      "Hi Clara Lindholm,\n\nPlease copy clara.lindhom@company.io on the thread.",
      "Hi Clara Lindholm,\n\nPlease copy clara.lindholm@company.io on the thread.",
    ],
    ...[
      "Email Elena Morales at elena.m@example.com.",
      "Email elena.morals@example.com directly.",
      "Email Marco Morales at elena.morals@example.com.",
      "CC Elena Morales and Elena Morals at elena.morals@example.com.",
    ].map((line) => [line, line]),
  ])("aligns %j", (heard, written) => {
    expect(alignEmailHandles(heard)).toBe(written);
  });
});

describe("normalizeMixedDotEmails", () => {
  it.each([
    ["Alex.smith at example.com", "alex.smith@example.com"],
    ["Send it to First.Last at Gmail.com.", "Send it to first.last@gmail.com."],
    [
      "Copy (alex.j.smith at mail.company.co.uk), please.",
      "Copy (alex.j.smith@mail.company.co.uk), please.",
    ],
    [
      "Reach J.Doe at acme.org or alex.m at northwind.io.",
      "Reach j.doe@acme.org or alex.m@northwind.io.",
    ],
    [
      "Email first.last at example dot com and first.last at example dot co dot uk.",
      "Email first.last@example.com and first.last@example.co.uk.",
    ],
    ...[
      "Let's meet at noon.",
      "Look at file.rs",
      "Look at example.com",
      "Check billing.ts at github.com",
      "Read README.md at example.org",
      "Compare example.com at acme.io",
      "Upgrade v2.1 at example.com",
      "Meet at 10 a.m. at example.com",
      "Check https://alex.smith at example.com",
      "Email alex.smith at example.com/docs",
      "Alex.smith\nat example.com",
      "Alex.smith. At example.com",
      "Alex.smith at file.rs",
    ].map((line) => [line, line]),
  ])("normalizes %j", (heard, written) => {
    expect(normalizeMixedDotEmails(heard)).toBe(written);
  });
});

describe("normalizeDeveloperTokens", () => {
  it.each([
    ["v two dot one", "v2.1"],
    ["v2 dot 1", "v2.1"],
    ["version 2 dot 1", "version 2.1"],
    ["Version two dot one.", "Version 2.1."],
    ["v 1 dot 2 dot 3", "v1.2.3"],
    ["Ship (V twenty four dot zero dot one), please.", "Ship (V24.0.1), please."],
    ["main dot rs", "main.rs"],
    ["index dot tsx", "index.tsx"],
    ["package dot json", "package.json"],
    ["cargo dot toml", "cargo.toml"],
    ["Cargo dot lock", "Cargo.lock"],
    ["readme dot md", "readme.md"],
    [
      "Edit `src/rune_hud dot wgsl`, model dot gguf, and types dot d dot ts.",
      "Edit `src/rune_hud.wgsl`, model.gguf, and types.d.ts.",
    ],
    ["Check vocabulary dot h and vocabulary dot cpp.", "Check vocabulary.h and vocabulary.cpp."],
    ...[
      "put a dot on it",
      "connect the dots",
      "go to work",
      "at dot com",
      "send it to user at dot com",
      "hit the dot go button",
      "see a red dot c on the chart",
      "section two dot one of the doc",
      "version two of the roadmap",
      "v two dot com",
      "notes dot in the folder",
      "look dot at that",
      "file dot to send",
    ].map((line) => [line, line]),
  ])("normalizes %j", (heard, written) => {
    expect(normalizeDeveloperTokens(heard)).toBe(written);
  });
});

describe("finishCleanup", () => {
  it("normalizes a mixed-dot email and aligns it to the spoken name", () => {
    expect(finishCleanup("Hi Elena Morales, email Elena.morals at example.com.")).toBe(
      "Hi Elena Morales, email elena.morales@example.com.",
    );
  });
});
