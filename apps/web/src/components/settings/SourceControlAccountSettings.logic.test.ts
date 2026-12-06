import { describe, expect, it } from "vite-plus/test";

import { groupHostAccounts, nextHostAccountChoices } from "./SourceControlAccountSettings.logic";

describe("groupHostAccounts", () => {
  it("keeps token-only and disabled hosts available without CLI accounts", () => {
    expect(groupHostAccounts([], ["github.com", "ghe.acme.test", "github.com"])).toEqual([
      {
        host: "github.com",
        activeAccount: null,
        selectable: [],
        broken: [],
        environmentVariable: null,
      },
      {
        host: "ghe.acme.test",
        activeAccount: null,
        selectable: [],
        broken: [],
        environmentVariable: null,
      },
    ]);
  });
});

describe("nextHostAccountChoices", () => {
  it("pins an account, keeps other hosts, and drops a host back on the CLI defaults", () => {
    const other = { "ghe.acme.test": { enabled: false } };
    const pinned = nextHostAccountChoices(other, "github.com", { account: "work" });
    expect(pinned).toEqual({ ...other, "github.com": { enabled: true, account: "work" } });

    const disabled = nextHostAccountChoices(pinned, "github.com", { enabled: false });
    expect(disabled["github.com"]).toEqual({ enabled: false, account: "work" });

    expect(
      nextHostAccountChoices(disabled, "github.com", { enabled: true, account: null }),
    ).toEqual(other);
  });
});
