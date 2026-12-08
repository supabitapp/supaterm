import { describe, expect, it } from "vite-plus/test";

import { summarizeUserDoc } from "./summary.ts";

describe("summarizeUserDoc", () => {
  it("takes the H1 as the title and the first prose paragraph as the lede and plain description", () => {
    const body = [
      "# Remote access",
      "",
      "Connect a **phone** to `SUPATERM_HOME` running\non a [different machine](./devices.md).",
      "",
      "A second paragraph that is not the summary.",
      "",
      "## Pair",
    ].join("\n");
    expect(summarizeUserDoc(body)).toEqual({
      title: "Remote access",
      lede: "Connect a **phone** to `SUPATERM_HOME` running on a [different machine](./devices.md).",
      description: "Connect a phone to SUPATERM_HOME running on a different machine.",
    });
  });
});
