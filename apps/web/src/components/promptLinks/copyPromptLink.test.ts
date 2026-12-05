import { describe, expect, it } from "vite-plus/test";
import { parseNewThreadLink } from "@supaterm/shared/promptLinks";
import { promptLinkFor } from "./copyPromptLink";

it("shares readable context labels without references whose payloads cannot travel", () => {
  const link = promptLinkFor(
    "Review [selected code](supaterm-context://v1/code/code_1) with ![screenshot](supaterm-context://v1/image/image_1)",
  );
  expect(link).not.toBeNull();
  const parsed = parseNewThreadLink(new URL(link!).search);
  expect(parsed).toMatchObject({
    value: { prompt: { text: "Review selected code with screenshot" } },
  });
});

describe("promptLinkFor", () => {
  it("offers no link for a prompt of only hidden characters, which the receiver rejects", () => {
    expect(promptLinkFor("\u200B")).toBeNull();
    expect(promptLinkFor(" \u200B\u2060 ")).toBeNull();
  });

  it("still offers a link for visible text mixed with hidden characters", () => {
    const mixed = promptLinkFor("Fix\u200B the bug");
    expect(parseNewThreadLink(new URL(mixed!).search)).toMatchObject({
      ok: true,
      value: { prompt: { text: "Fix the bug", hiddenCharacters: 1 } },
    });
  });
});
