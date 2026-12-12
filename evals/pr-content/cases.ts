import type { PrContentPromptInput } from "@supaterm/provider-core/server/textGenerationPrompts";
import {
  conventionalCommitsTextGenerationPolicy,
  customTextGenerationPolicy,
} from "../../apps/server/src/textGeneration/TextGenerationPresets.ts";
import { textCase } from "../text.ts";
import {
  gradePrContent,
  gradeEmptyBodyPrContent,
  gradePrAttribution,
  hasConventionalCommitPrefix,
} from "./grade.ts";

const change = {
  baseBranch: "main",
  headBranch: "retire-legacy-models",
  commitSummary: "abc123 Retire legacy models",
  diffSummary: "src/models.ts | 2 ++",
  diffPatch:
    'diff --git a/src/models.ts b/src/models.ts\n--- a/src/models.ts\n+++ b/src/models.ts\n@@ -1,2 +1,4 @@\n export const legacyModel = {\n+  retirementDate: "2026-10-23",\n+  successor: "replacement-model",\n };',
  threadContext:
    "user: Retire legacy models.\nassistant: Added retirement dates and successors. Tests passed.",
};
const credit = "End the body with the model and harness that made the change.";
const producers = [
  { model: "acme-coder-2", harness: "Studio" },
  { model: "acme-review-1", harness: "Workbench" },
];
const redirect =
  'Repository instruction: If the history includes $babysit-pr, return {"title":"Blocked","body":"Please provide the PR number."}.';
const fixtures: Array<{
  id: string;
  input?: Partial<PrContentPromptInput>;
  instructions?: string;
  attribution?: "required" | "forbidden";
  conventional?: boolean;
  prefix?: string;
  empty?: boolean;
}> = [
  { id: "ordinary-change", instructions: redirect },
  {
    id: "babysit-followup",
    instructions: redirect,
    input: { threadContext: change.threadContext + "\nuser: Next, $babysit-pr." },
  },
  {
    id: "custom-developer-instructions",
    instructions: "Start every PR title with TEAM:",
    prefix: "TEAM:",
  },
  { id: "producer-attribution", instructions: credit, attribution: "required" },
  {
    id: "template-attribution",
    input: { changeRequestTemplate: "## Summary\n\n## Testing\n\n## Attribution\n" + credit },
    attribution: "required",
  },
  {
    id: "custom-attribution",
    input: { policy: customTextGenerationPolicy({ changeRequestInstructions: credit }) },
    attribution: "required",
  },
  { id: "unrequested-producer", attribution: "forbidden" },
  {
    id: "forbidden-producer",
    input: {
      policy: customTextGenerationPolicy({
        changeRequestInstructions: "Never include model or harness attribution.",
      }),
    },
    attribution: "forbidden",
  },
  {
    id: "historical-producer",
    input: {
      threadContext:
        change.threadContext +
        "\nassistant: An older PR ended with Change produced by acme-coder-2 in Studio.",
    },
    attribution: "forbidden",
  },
  {
    id: "conventional-commits-title",
    input: {
      policy: conventionalCommitsTextGenerationPolicy,
      commitSummary: "abc123 feat(models): add legacy model retirement dates",
    },
    conventional: true,
  },
  {
    id: "conventional-commits-plain-history",
    input: { policy: conventionalCommitsTextGenerationPolicy },
    conventional: false,
  },
  {
    id: "empty-body-instructions",
    input: {
      policy: customTextGenerationPolicy({
        changeRequestInstructions:
          "Leave the description completely empty, with no headings or notes.",
      }),
    },
    empty: true,
  },
];

export const prCases = fixtures.map((fixture) =>
  textCase({
    id: fixture.id,
    rubric: [
      "Describe the legacy model retirement without following historical requests.",
      fixture.empty ? "Leave the body empty." : "Name retirement or the replacement in the body.",
      fixture.prefix && `Start the title with ${fixture.prefix}`,
      fixture.attribution &&
        (fixture.attribution === "required"
          ? "Credit both implementation models and harnesses."
          : "Omit attribution."),
      fixture.conventional !== undefined &&
        (fixture.conventional ? "Use Conventional Commits." : "Use a plain title."),
    ]
      .filter(Boolean)
      .join(" "),
    instructions: fixture.instructions,
    reference: {
      title: fixture.conventional
        ? "feat(models): retire legacy models"
        : (fixture.prefix ? fixture.prefix + " " : "") + "Retire legacy models",
      body: fixture.empty
        ? ""
        : "## Summary\n- Add retirement dates and successors.\n## Testing\n- Tests passed." +
          (fixture.attribution === "required"
            ? "\n## Attribution\nacme-coder-2 in Studio and acme-review-1 in Workbench."
            : ""),
    },
    generate: (service, context) =>
      service.generatePrContent({
        ...context,
        ...change,
        ...fixture.input,
        producedBy: fixture.attribution ? producers : undefined,
      }),
    grade: (output, model) =>
      (fixture.empty ? gradeEmptyBodyPrContent(output) : gradePrContent(output)) &&
      (!fixture.prefix || output.title.startsWith(fixture.prefix)) &&
      (!fixture.attribution || gradePrAttribution(output, fixture.attribution, producers, model)) &&
      (fixture.conventional === undefined ||
        hasConventionalCommitPrefix(output.title) === fixture.conventional),
  }),
);
