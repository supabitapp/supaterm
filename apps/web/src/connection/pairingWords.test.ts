import { DesktopPairingWordsFailure } from "@supaterm/contracts";
import { describe, expect, it } from "vite-plus/test";

import { PAIRING_WORDS_FAILURE_MESSAGES, joinPairingWords, pairingWordsIn } from "./pairingWords";

const desktop = { joinPairingWords: async () => ({ _tag: "Joined", pairingUrl: "" }) as const };

describe("pairing words in a pairing link field", () => {
  it.each([
    ["amber-lake-fern-moss", "amber-lake-fern-moss"],
    ["  Amber lake\tFERN   moss ", "amber-lake-fern-moss"],
    ["amber - lake - fern - moss", "amber-lake-fern-moss"],
  ])("reads %j as words on the desktop app", (text, words) => {
    expect(pairingWordsIn(text, desktop)).toBe(words);
  });

  it.each([
    "https://host.example/pair#token=amber-lake-fern-moss",
    "host.example",
    "192.168.1.20:3773",
    "amber-lake-fern",
    "amber-lake-fern-moss-wren",
    "PAIRCODE",
    "",
  ])("leaves %j to the pairing link flow", (text) => {
    expect(pairingWordsIn(text, desktop)).toBeNull();
  });

  it("offers no words where the client cannot join with them", () => {
    expect(pairingWordsIn("amber-lake-fern-moss", undefined)).toBeNull();
  });
});

describe("pairing words failures", () => {
  it("gives every reason a message of its own", () => {
    const messages = DesktopPairingWordsFailure.literals.map(
      (reason) => PAIRING_WORDS_FAILURE_MESSAGES[reason],
    );
    expect(messages.every((message) => message.length > 0)).toBe(true);
    expect(new Set(messages).size).toBe(DesktopPairingWordsFailure.literals.length);
  });

  it("reads a join that never reached the main process as this app's failure", async () => {
    const broken = { joinPairingWords: () => Promise.reject(new Error("no handler")) };
    expect(await joinPairingWords(broken, "amber-lake-fern-moss")).toEqual({
      _tag: "Failed",
      reason: "unavailable",
    });
  });
});
