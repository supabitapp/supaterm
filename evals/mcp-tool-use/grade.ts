import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { answer, type Answer, type Evaluation, type Message } from "../model.ts";
import { context, decoders, definitions } from "./tools.ts";

type Args = Record<string, unknown>;

export function step(tool: string, args: Args, result: unknown, checks: Args = args) {
  return { tool, args, result, checks };
}

interface Scenario {
  id: string;
  prompt: string;
  steps: ReturnType<typeof step>[];
  final: string;
  must?: RegExp[];
  avoid?: RegExp;
}

function matches(actual: unknown, expected: unknown): boolean {
  if (expected instanceof RegExp) return typeof actual === "string" && expected.test(actual);
  if (Array.isArray(expected))
    return (
      Array.isArray(actual) &&
      expected.every((item) => actual.some((value) => matches(value, item)))
    );
  if (Predicate.isObject(expected))
    return (
      Predicate.isObject(actual) &&
      Object.entries(expected).every(([key, value]) => matches(actual[key], value))
    );
  return actual === expected;
}

const parseArgs = Schema.decodeOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

export function call(name: string, args: Args, id = "call"): Answer {
  return {
    role: "assistant",
    content: null,
    tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
  };
}

export function scenario({ id, prompt, steps, final, must = [], avoid }: Scenario): Evaluation {
  return {
    id,
    rubric: prompt,
    reference: [
      ...steps.map(({ tool, args }, index) => call(tool, args, `call_${index}`)),
      answer(final),
    ],
    async run(model, complete) {
      const messages: Message[] = [
        { role: "system", content: context(model) },
        { role: "user", content: prompt },
      ];
      const output: Answer[] = [];
      const fail = (reason: string) => ({ output, problems: [reason] });
      for (let index = 0; ; index++) {
        const reply = await complete(messages, definitions);
        output.push(reply);
        const expected = steps[index];
        const calls = reply.tool_calls ?? [];
        const first = calls[0];
        if (!first) {
          if (expected) return fail(`Stopped before ${expected.tool}`);
          const text = reply.content ?? "";
          const missing = must.find((pattern) => !pattern.test(text));
          if (missing) return fail(`Final answer missing ${missing}`);
          return avoid?.test(text)
            ? fail(`Final answer matched ${avoid}`)
            : { output, problems: [] };
        }
        if (calls.length !== 1) return fail("Batched dependent tools before seeing their results");
        const { name, arguments: raw } = first.function;
        if (name !== expected?.tool)
          return fail(`Expected ${expected?.tool ?? "end of turn"}, got ${name}`);
        const decode = decoders.get(name);
        if (!decode) return fail(`Tool unavailable: ${name}`);
        const decoded = Option.flatMap(parseArgs(raw), decode);
        if (Option.isNone(decoded)) return fail(`Invalid arguments for ${name}`);
        if (!matches(decoded.value, expected.checks)) return fail(`Wrong arguments for ${name}`);
        messages.push(reply, {
          role: "tool",
          tool_call_id: first.id,
          content: JSON.stringify(expected.result),
        });
      }
    },
  };
}
