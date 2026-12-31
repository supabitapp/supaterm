import { expect, it } from "vite-plus/test";

import { accountLimitTable } from "./usageLimitTable.ts";

it("aligns a missing five-hour limit without displacing a separate weekly allowance", () => {
  const weekly = { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 86 } as const;
  const session = { id: "five_hour", kind: "session", label: "5h", usedPercent: 6 } as const;
  const accounts = [
    { key: "a", label: "First", windows: [weekly] },
    { key: "b", label: "Second", windows: [session, { ...weekly, usedPercent: 95 }] },
  ];
  const table = accountLimitTable(accounts, 0);
  expect(table.columns.map((column) => column.label)).toEqual(["Weekly", "5h"]);
  expect(table.rows.map((row) => row.cells.map((cell) => cell.reading?.left))).toEqual([
    [14, undefined],
    [5, 94],
  ]);

  const scoped = { ...weekly, id: "seven_day_fable", label: "Fable weekly" };
  const withScoped = accountLimitTable(
    accounts.map((account) => ({ ...account, windows: [...account.windows, scoped] })),
    0,
  );
  expect(withScoped.columns.map((column) => column.label)).toEqual(["Weekly", "Fable"]);
});
