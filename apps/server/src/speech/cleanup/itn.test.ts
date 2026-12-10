// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.

import { describe, expect, it } from "vite-plus/test";
import { formatSpan, formatWithPunctuation } from "./itn.ts";

const words = (spoken: string) => spoken.split(/\p{White_Space}+/u).filter(Boolean);

describe("itn", () => {
  it.each([
    ["eight eight four one", "8841"],
    ["four oh one seven", "4017"],
    ["twenty four hundred", "2400"],
    ["two hundred fifty", "250"],
    ["one thousand two hundred", "1200"],
    ["forty two", "42"],
    ["three point five", "3.5"],
    ["zero point zero five", "0.05"],
    ["twenty four hundred dollars", "$2,400"],
    ["five hundred dollars", "$500"],
    ["forty two dollars and fifty cents", "$42.50"],
    ["twenty euros", "€20"],
    ["eighty pounds", "£80"],
    ["twenty percent", "20%"],
    ["three point five percent", "3.5%"],
    ["seven thirty", "7:30"],
    ["seven thirty pm", "7:30 pm"],
    ["seven oh five am", "7:05 am"],
    ["nine o'clock", "9:00"],
    ["twenty first", "21st"],
    ["ninth", "9th"],
    ["fifty k", "50k"],
    ["twelve oh eight", "1208"],
    ["twenty oh four", "2004"],
    ["twelve oh eight pm", "12:08 pm"],
    ["one million two hundred thousand", "1200000"],
    ["three billion dollars", "$3,000,000,000"],
  ])("writes the number %j as %j", (spoken, written) => {
    expect(formatSpan("number", words(spoken))).toBe(written);
  });

  it.each([
    [words("hello world")],
    [words("foo dollars")],
    [words("two two hundred")],
    [words("hundred hundred")],
    [["9".repeat(45), "dollars"]],
  ])("keeps the unrecognised number %j as heard", (tokens) => {
    expect(formatSpan("number", tokens)).toBeUndefined();
  });

  it.each([
    ["two hundred fifty milliseconds", "250 milliseconds"],
    ["fifty megabytes", "50 MB"],
    ["four gigabytes", "4 GB"],
    ["seventy two degrees fahrenheit", "72 °F"],
    ["twenty one degrees celsius", "21 °C"],
    ["twelve kilograms", "12 kg"],
    ["five kilometers", "5 km"],
    ["sixty seconds", "60 seconds"],
    ["ten minutes", "10 minutes"],
    ["twenty five milligrams", "25 milligrams"],
    ["three point five gigahertz", "3.5 GHz"],
    ["one second", "1 second"],
    ["many milliseconds", undefined],
    ["five bananas", undefined],
    ["twenty second", undefined],
  ])("writes the unit %j as %j", (spoken, written) => {
    expect(formatSpan("unit", words(spoken))).toBe(written);
  });

  it.each([
    ["john at foo dot com", "john@foo.com"],
    ["priya dot raman at northwind dot io", "priya.raman@northwind.io"],
    ["priya.raman at northwind.io", "priya.raman@northwind.io"],
    ["alice underscore chen at example dot org", "alice_chen@example.org"],
    ["ops at northwind.io", "ops@northwind.io"],
    ["meet at noon", undefined],
    ["at foo dot com", undefined],
    ["be ops at northwind.io", undefined],
  ])("joins the email %j as %j", (spoken, written) => {
    expect(formatSpan("email", words(spoken))).toBe(written);
  });

  it.each([
    ["foo dot com slash docs", "foo.com/docs"],
    ["https colon slash slash docs dot example dot com slash v2", "https://docs.example.com/v2"],
    ["w w w dot example dot org", "www.example.org"],
    ["northwind.io slash api slash streams", "northwind.io/api/streams"],
    ["hello world", undefined],
  ])("joins the link %j as %j", (spoken, written) => {
    expect(formatSpan("url", words(spoken))).toBe(written);
  });

  it.each([
    ["foo underscore bar", "foo_bar"],
    ["billing dot t s", "billing.ts"],
    ["src slash main dot r s", "src/main.rs"],
    ["dash dash dry dash run", "--dry-run"],
    ["use state", "useState"],
    ["get user by id", "getUserById"],
    ["at slash", "@/"],
    ["at slash components", "@/components"],
    ["tilde slash", "~/"],
    ["dot dot slash", "../"],
    ["foo colon colon bar", "foo::bar"],
    ["single", undefined],
  ])("joins the code %j as %j", (spoken, written) => {
    expect(formatSpan("code", words(spoken))).toBe(written);
  });

  it.each([
    ["number", "(two hundred fifty dollars),", "($250),"],
    ["email", "“ops at northwind.io.”", "“ops@northwind.io.”"],
    ["number", "hello,", undefined],
  ] as const)("keeps the punctuation around a %s span %j", (kind, spoken, written) => {
    expect(formatWithPunctuation(kind, words(spoken))).toBe(written);
  });

  it.each([
    [["twenty", "thirty", "hours"], "20:30"],
    [["twenty", "three", "thirty"], "23:30"],
    [["23", "59"], "23:59"],
    [["zero", "30"], "0:30"],
    [["18", "05"], "18:05"],
    [["18", "00"], "18:00"],
    [["twenty", "one"], "21"],
    [["twenty", "thirty", "pm"], undefined],
    [["seven", "thirty", "a.m."], "7:30 am"],
    [["seven", "thirty", "p.m."], "7:30 pm"],
  ])("reads %j as the time %j", (tokens, expected) => {
    expect(formatSpan("number", tokens)).toBe(expected);
  });

  it.each([[["twenty", "twenty", "six"]], [["nineteen", "forty", "five"]], [["twenty", "twenty"]]])(
    "does not read the spoken year %j as a clock",
    (tokens) => {
      expect(formatSpan("number", tokens) ?? "").not.toContain(":");
    },
  );
});
