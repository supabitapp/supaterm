import { describe, expect, it } from "vite-plus/test";

import {
  groupHostAccounts,
  emptyHostAccountGroup,
  newOverrideAccount,
  nextHostAccountChoices,
} from "./SourceControlAccountSettings.logic";

describe("groupHostAccounts", () => {
  it("keeps hosts from settings available without CLI accounts", () => {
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

describe("account rules", () => {
  it("keeps saved owner and repository rules when pinning a host default on older servers", () => {
    const rules = { owners: { acme: "work" }, repositories: { "acme/handbook": "docs" } };
    const ruled = { "github.com": { enabled: true, ...rules } };
    const pinned = nextHostAccountChoices(ruled, "github.com", { account: "personal" });
    expect(pinned).toEqual({
      "github.com": { enabled: true, account: "personal", ...rules },
    });

    expect(nextHostAccountChoices(pinned, "github.com", { account: null })).toEqual(ruled);
  });

  it("starts a new override on a login other than the one it reads as now", () => {
    const group = {
      ...emptyHostAccountGroup("github.com"),
      activeAccount: "personal",
      selectable: ["personal", "work"],
    };
    const choice = { enabled: true, owners: { acme: "work" } };
    expect(newOverrideAccount(group, choice, "owner", "other")).toBe("work");
    expect(newOverrideAccount(group, choice, "repository", "acme/web")).toBe("personal");
  });
});
