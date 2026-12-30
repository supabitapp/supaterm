import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  composerModelMentionsToPlainText,
  modelMentionLinkPattern,
  isMentionableProvider,
  matchComposerModelItems,
  type ComposerModelCandidate,
} from "./composerModelMentions.ts";

function candidate(
  instanceId: string,
  driver: string,
  providerName: string,
  model: string,
  name: string,
  subProvider?: string,
): ComposerModelCandidate {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    providerName,
    model,
    name,
    ...(subProvider ? { subProvider } : {}),
  };
}

const candidates = [
  candidate("codex", "codex", "Codex", "gpt-5.4", "GPT-5.4"),
  candidate("claudeAgent", "claudeAgent", "Claude", "claude-opus-4-5", "Claude Opus 4.5"),
  candidate("opencode", "opencode", "OpenCode", "openai/gpt-5.4", "GPT-5.4", "OpenAI"),
  candidate("opencode", "opencode", "OpenCode", "anthropic/claude-opus-4-5", "Opus", "Anthropic"),
];

function match(query: string): string[] {
  return matchComposerModelItems(candidates, query).map((item) => item.id);
}

describe("matchComposerModelItems", () => {
  it.each([""])("names no model for @%s", (query) => {
    expect(match(query)).toEqual([]);
  });

  it("finds a model under every provider that serves it", () => {
    expect(match("gpt").toSorted()).toEqual([
      "model:codex:gpt-5.4",
      "model:opencode:openai/gpt-5.4",
    ]);
  });

  it("matches accents by meaning, not encoding", () => {
    const accented = [candidate("pi", "pi", "Pi", "cafe-pro", "Caf\u00e9 Pro")];
    for (const query of ["cafe\u0301", "cafe"]) {
      expect(matchComposerModelItems(accented, query).map((item) => item.id)).toEqual([
        "model:pi:cafe-pro",
      ]);
    }
  });

  it("splits words a mention joins with :, / or -", () => {
    expect(match("anthropic/claude-opus-4-5")).toEqual([
      "model:opencode:anthropic/claude-opus-4-5",
    ]);
    expect(match("opencode:opus")).toEqual(["model:opencode:anthropic/claude-opus-4-5"]);
    expect(match("claude/opus")).toEqual([
      "model:claudeAgent:claude-opus-4-5",
      "model:opencode:anthropic/claude-opus-4-5",
    ]);
    expect(match("anthropic-opus")).toEqual(["model:opencode:anthropic/claude-opus-4-5"]);
  });

  it("does not fuzzy-match words that only resemble a model", () => {
    expect(match("src")).toEqual([]);
  });

  it("names the provider instance and model in the chip it inserts", () => {
    const [item] = matchComposerModelItems(candidates, "opencode:opus");
    expect(item).toMatchObject({
      label: "Opus",
      description: "OpenCode · Anthropic",
      record: {
        kind: "model",
        label: "Opus",
        instanceId: "opencode",
        driver: "opencode",
        model: "anthropic/claude-opus-4-5",
        providerName: "OpenCode",
      },
    });
  });
});

describe("isMentionableProvider", () => {
  const ready = {
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    availability: "available",
  } as const;

  it.each([
    ["ready", ready, true, true],
    ["warning", { ...ready, status: "warning" }, true, true],
    ["turned off", ready, false, false],
    ["signed out", { ...ready, auth: { status: "unauthenticated" } }, true, false],
    ["unavailable", { ...ready, availability: "unavailable" }, true, false],
    ["not installed", { ...ready, installed: false }, true, false],
    ["erroring", { ...ready, status: "error" }, true, false],
  ] as const)("a %s provider is mentionable: %s", (_state, provider, enabled, expected) => {
    expect(isMentionableProvider(provider, enabled)).toBe(expected);
  });
});

describe("modelMentionLinkPattern", () => {
  const link = (text: string, sources: ReadonlyArray<string>) =>
    new RegExp(modelMentionLinkPattern(sources), "u").exec(text)?.[0];

  it.each([
    ["ask model:codex/team.", "model:codex/team"],
    ["ask \u200fmodel:codex/team.", "model:codex/team"],
    ["“\u200emodel:codex/team”", "model:codex/team"],
    ["word\u200fmodel:codex/team", undefined],
    ["“model:codex/team”", "model:codex/team"],
    ["“model:codex/team.”和", "model:codex/team"],
    ["‘model:codex/team’s", "model:codex/team"],
    ["“try model:codex/team.” please", "model:codex/team"],
    ["model:codex/team’s answer", "model:codex/team"],
    ["model:codex/team’-v2 answer", undefined],
    ["model:codex/team”和", undefined],
    ["“model:codex/team-v2”", undefined],
  ])("links the known model in %s", (text, expected) => {
    expect(link(text, ["model:codex/team"])).toBe(expected);
  });

  it("opens with a fixed-width lookbehind, or apps/mobile's renderer drops every text link", () => {
    const [, first] = /\(\?<[=!](.*?)\)/u.exec(modelMentionLinkPattern(["model:codex/team"])) ?? [];
    expect(first).toBeDefined();
    expect(first).not.toMatch(/[*+{]/u);
  });

  it("links a saved model whose name ends in a curly quote or ’s before the shorter one", () => {
    const sources = ["model:codex/team", "model:codex/team’s", "model:codex/team”"];
    expect(link("model:codex/team’s please", sources)).toBe("model:codex/team’s");
    expect(link("model:codex/team” please", sources)).toBe("model:codex/team”");
  });
});

describe("composerModelMentionsToPlainText", () => {
  it("prefers a model saved with a curly tail over the shorter model it also reads as", () => {
    const text = "model:codex/team’s please, “model:codex/team” and model:codex/team” too";
    const labels = (known: Record<string, string>) =>
      composerModelMentionsToPlainText(text, (source) => known[source]);
    expect(labels({ "model:codex/team": "Base" })).toBe("Base’s please, “Base” and Base” too");
    expect(
      labels({
        "model:codex/team": "Base",
        "model:codex/team’s": "Custom",
        "model:codex/team”": "Quoted",
      }),
    ).toBe("Custom please, “Base” and Quoted too");
  });

  it("writes known models as their labels and leaves unknown ones raw", () => {
    const labels = new Map([["model:codex/gpt-6.1", "GPT-6.1"]]);
    expect(
      composerModelMentionsToPlainText(
        "Compare model:codex/gpt-6.1. with model:pi/other",
        (source) => labels.get(source),
      ),
    ).toBe("Compare GPT-6.1. with model:pi/other");
  });
});

it("keeps direction marks around a model and ignores matches inside words and code", () => {
  expect(
    composerModelMentionsToPlainText(
      "Ask “\u200fmodel:codex/team” and \u200emodel:codex/team. Keep word\u200emodel:codex/team and `model:codex/team`.",
      (_source, mention) => mention.model,
    ),
  ).toBe(
    "Ask “\u200fteam” and \u200eteam. Keep word\u200emodel:codex/team and `model:codex/team`.",
  );
});
