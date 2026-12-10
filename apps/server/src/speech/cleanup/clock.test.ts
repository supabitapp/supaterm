// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.

import { describe, expect, it } from "vite-plus/test";
import { formatClockText } from "./clock.ts";

describe("formatClockText", () => {
  it.each([
    ["Let's meet on Thursday at 2.30.", "Let's meet on Thursday at 2:30."],
    ["Call me at 10.15 tomorrow", "Call me at 10:15 tomorrow"],
    ["done by 4.45, then lunch", "done by 4:45, then lunch"],
    ["Lunch is 12.30 pm", "Lunch is 12:30 pm"],
    ["Dinner at 7.05pm.", "Dinner at 7:05pm."],
    ["7.05PM", "7:05PM"],
    ["(2.30pm)", "(2:30pm)"],
    ["from 09 to\t08,  30", "from 09:00 to\t08:30"],
    ["from 10 to 12, 15 to 17, 30 local", "from 10:00 to 12:15 to 17, 30 local"],
    ["at 0000", "at 00:00"],
    ["before 1800?", "before 18:00?"],
    ["after 0930", "after 09:30"],
    ["2030 your time", "20:30 your time"],
    ["from 18 to 20, 30", "from 18:00 to 20:30"],
    ["9 to 17, 30 local", "9:00 to 17:30 local"],
    ["between 0 through 23, 05 utc", "between 0:00 through 23:05 utc"],
    ["  at 1800\tand from 9 to 17, 30 local  ", "  at 18:00\tand from 9:00 to 17:30 local  "],
  ])("writes %j as %j", (heard, written) => {
    expect(formatClockText(heard)).toBe(written);
  });

  it.each([
    "Upgrade to version 2.30 today",
    "Release v2.30 shipped at v2.30",
    "Memory peaked at 2.30 GB",
    "Build pinned at 2.30",
    "The pole is at 2.30 meters",
    "It costs $2.30 now",
    "Shares trading at 2.30 today",
    "Sold at 2.30 a share",
    "Rates at 0.50 percent",
    "Pi is about 3.14",
    "We ran at 2.305 load",
    "Done at. 2.30 left",
    "1800",
    "in 2026",
    "before 2024",
    "by 2030",
    "from 2019 to 2024",
    "buffer at 2048",
    "since 1800",
    "year 2026 local",
    "port 1800",
    "rfc 1800 utc",
    "iso 2030",
    "over 1800",
    "under 1800",
    "at 1800 people",
    "at 1800, words",
    "by 1800 lines",
    "at 1800 ms",
    "at 1800 px",
    "at 1800 bytes",
    "at 1800 dollars",
    "trading at 1800",
    "at 2400",
    "at 2360",
    "at 9999",
    "at. 1800",
    "18 to 20, 30",
    "from 18 to 20, 30 people",
    "from 18 to 24, 30",
    "from 18 to 20, 60",
    "from 18 to 20, 31",
    "from 18 to 20, 5",
    "in 18 to 20, 30 local",
  ])("keeps %j", (kept) => {
    expect(formatClockText(kept)).toBe(kept);
  });
});
