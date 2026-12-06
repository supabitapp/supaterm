import {
  SecretProviderId,
  SecretProviderKind,
  SecretRequestAnswerInput,
  SecretRequestError,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  secretRequestAnswerInput,
  secretRequestDisplay,
  secretRequestInputs,
  secretRequestFailureMessage,
  secretRequestLink,
  secretRequestSources,
} from "./secretRequest.ts";

const decodeAnswer = Schema.decodeUnknownSync(SecretRequestAnswerInput);
const encodeAnswer = Schema.encodeSync(SecretRequestAnswerInput);

describe("secretRequestDisplay", () => {
  it("never offers the form for a request inherited from another thread", () => {
    expect(secretRequestDisplay({ secretStatus: "pending" }, "inherited")).toEqual({
      kind: "pending-elsewhere",
      label: "Waiting for an answer in the original thread",
    });
    expect(secretRequestDisplay({ secretStatus: "saved" }, "inherited")).toMatchObject({
      outcome: "saved",
    });
  });

  it("shows a request that timed out as expired, and one that ended with its run as ended", () => {
    expect(
      secretRequestDisplay({ secretStatus: "cancelled", timedOut: true }, "local"),
    ).toMatchObject({ kind: "expired" });
    expect(secretRequestDisplay({ secretStatus: "cancelled" }, "local")).toMatchObject({
      kind: "answered",
      outcome: "ended",
    });
  });
});

describe("secretRequestAnswerInput", () => {
  it("keeps surrounding whitespace through the contract and refuses blank values", () => {
    const item = {
      threadId: ThreadId.make("thread-1"),
      id: TurnItemId.make("request-1"),
      label: "Token",
    };
    const input = secretRequestAnswerInput(item, { type: "save", values: { "": "  a b λ  " } });
    if (input === null) throw new Error("A nonblank secret must be accepted.");
    expect(input.answer).toEqual({ type: "save", secret: "  a b λ  " });
    expect(decodeAnswer(encodeAnswer(input))).toEqual(input);
    expect(secretRequestAnswerInput(item, { type: "save", values: { "": " \n " } })).toBeNull();
    expect(() =>
      decodeAnswer({
        threadId: item.threadId,
        turnItemId: item.id,
        answer: { type: "save", secret: "\t\r\n" },
      }),
    ).toThrow();
  });
});

describe("secretRequestAnswerInput with fields", () => {
  const item = {
    threadId: ThreadId.make("thread-1"),
    id: TurnItemId.make("request-1"),
    label: "Staging sign-in",
    fields: [
      { name: "email", label: "Email", secret: false },
      { name: "constructor", label: "Password" },
    ],
  };

  it("masks every input unless its field opts out", () => {
    expect(secretRequestInputs(item).map((input) => [input.key, input.masked])).toEqual([
      ["email", false],
      ["constructor", true],
    ]);
  });

  it("sends one value per field, and nothing until every field has one", () => {
    expect(secretRequestAnswerInput(item, { type: "save", values: { email: "a@b.c" } })).toBeNull();
    const input = secretRequestAnswerInput(item, {
      type: "save",
      values: { email: "a@b.c", constructor: " p w " },
    });
    if (input === null) throw new Error("A complete answer must be accepted.");
    expect(input.answer).toEqual({
      type: "save",
      values: { email: "a@b.c", constructor: " p w " },
    });
    expect(decodeAnswer(encodeAnswer(input))).toEqual(input);
  });
});

describe("secretRequestLink", () => {
  it.each([
    [
      "Open this link and sign in: https://a.dev/x?s=1. Then paste the code.",
      "https://a.dev/x?s=1",
    ],
    ["Open [https://a.dev/x?s=1](https://a.dev/x?s=1) and sign in.", "https://a.dev/x?s=1"],
    ["Open **https://a.dev/x?s=1** and sign in.", "https://a.dev/x?s=1"],
    ["Open https://a.dev or https://b.dev.", undefined],
    ["Paste the code the CLI printed.", undefined],
  ])("finds the one link in a reason: %s", (reason, href) => {
    expect(secretRequestLink({ reason })?.href).toBe(href);
  });
});

describe("secretRequestFailureMessage", () => {
  it("passes through server errors but hides anything that could echo the payload", () => {
    expect(
      secretRequestFailureMessage(new SecretRequestError({ reason: "already_answered" })),
    ).toBe("This secret request was already answered.");
    expect(secretRequestFailureMessage(new Error('Expected string, got "whsec_1"'))).toBe(
      "Could not answer the request. Try again.",
    );
    expect(secretRequestFailureMessage(undefined)).toBe("Could not answer the request. Try again.");
  });
});

describe("secretRequestSources", () => {
  const onePassword = SecretProviderId.make("1password");
  const providers = {
    [onePassword]: {
      kind: SecretProviderKind.make("one_password"),
      label: "1Password",
      config: { account: "my" },
    },
    [SecretProviderId.make("later")]: {
      kind: SecretProviderKind.make("from_a_newer_build"),
      label: "Later",
      config: {},
    },
  };

  it("answers with a reference only in the provider's syntax", () => {
    const [source] = secretRequestSources({ secretRequestReferences: true }, providers);
    if (source === undefined) throw new Error("expected a source");
    const item = {
      id: TurnItemId.make("item-1"),
      threadId: ThreadId.make("thread-1"),
      label: "Deploy token",
    };
    expect(
      secretRequestAnswerInput(item, {
        type: "reference",
        source,
        reference: " op://vault/item/field ",
      })?.answer,
    ).toEqual({
      type: "reference",
      reference: { provider: onePassword, reference: "op://vault/item/field" },
    });
    expect(
      secretRequestAnswerInput(item, { type: "reference", source, reference: "vault/item" }),
    ).toBeNull();
    // A reference answers one value, never a card with fields.
    const fields = [{ name: "password", label: "Password" }];
    expect(
      secretRequestAnswerInput(
        { ...item, fields },
        { type: "reference", source, reference: "op://vault/item/field" },
      ),
    ).toBeNull();
  });
});
