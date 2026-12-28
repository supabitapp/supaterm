import type { OrchestrationV2Run } from "@supaterm/contracts/orchestrationV2";
import { isSlashCommandMessage } from "./ContextHandoffDelivery.ts";
import { splitsSurrogatePair } from "@supaterm/shared/assistantCitations";
import * as Effect from "effect/Effect";
import * as JsonSchema from "effect/JsonSchema";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaRepresentation from "effect/SchemaRepresentation";

type OutputSchema = Readonly<Record<string, Schema.Json>>;

// Effect accepts unguarded `$ref` cycles (direct, mutual, or via unions) as lazy `Suspend`
// thunks and later overflows the stack when decoding. Stepping into an object property or
// array element consumes input, so only paths that loop without one are rejected.
const hasUnguardedCycle = (root: SchemaAST.AST): boolean => {
  const checked = new Set<SchemaAST.AST>();
  const queued = new Set<SchemaAST.AST>([root]);
  const roots: Array<SchemaAST.AST> = [root];
  const active = new Set<SchemaAST.AST>();
  const enqueue = (node: SchemaAST.AST) => {
    if (!checked.has(node) && !queued.has(node)) {
      queued.add(node);
      roots.push(node);
    }
  };
  for (let start = roots.pop(); start !== undefined; start = roots.pop()) {
    if (checked.has(start)) continue;
    const stack: Array<{ readonly node: SchemaAST.AST; readonly exit: boolean }> = [
      { node: start, exit: false },
    ];
    for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
      const { node } = frame;
      if (frame.exit) {
        if (node._tag === "Suspend") active.delete(node);
        checked.add(node);
        continue;
      }
      if (node._tag === "Suspend") {
        if (active.has(node)) return true;
        if (checked.has(node)) continue;
        active.add(node);
        stack.push({ node, exit: true }, { node: node.thunk(), exit: false });
      } else if (node._tag === "Union") {
        if (checked.has(node)) continue;
        stack.push({ node, exit: true });
        for (const member of node.types) {
          stack.push({ node: member, exit: false });
        }
      } else if (node._tag === "Objects") {
        if (checked.has(node)) continue;
        checked.add(node);
        for (const prop of node.propertySignatures) enqueue(prop.type);
        for (const index of node.indexSignatures) {
          enqueue(index.parameter);
          enqueue(index.type);
        }
      } else if (node._tag === "Arrays") {
        if (checked.has(node)) continue;
        checked.add(node);
        for (const element of node.elements) enqueue(element);
        for (const rest of node.rest) enqueue(rest);
      }
    }
  }
  return false;
};

const compile = (schema: OutputSchema) =>
  Result.try(() => {
    const compiled = SchemaRepresentation.fromJsonSchemaDocument(
      JsonSchema.fromSchemaDraft2020_12(schema),
    ) as Schema.Codec<unknown>;
    if (hasUnguardedCycle(compiled.ast)) {
      throw new Error("The output schema has an unguarded recursive reference.");
    }
    return compiled;
  });

const MAX_SCHEMA_CHARS = 32_000;

const outputSchemaProblem = (schema: OutputSchema): string | null =>
  JSON.stringify(schema).length > MAX_SCHEMA_CHARS
    ? `The output schema is larger than ${MAX_SCHEMA_CHARS} characters.`
    : Result.isFailure(compile(schema))
      ? "The output schema is not a usable JSON Schema."
      : null;

export const isProviderCommand = (message: {
  readonly text: string;
  readonly attachments?: ReadonlyArray<unknown> | undefined;
}): boolean =>
  (message.attachments?.length ?? 0) === 0 &&
  isSlashCommandMessage({ role: "user", text: message.text });

export const outputRequestProblem = (
  schema: OutputSchema,
  message: { readonly text: string; readonly attachments?: ReadonlyArray<unknown> | undefined },
): string | null =>
  isProviderCommand(message)
    ? "A command cannot be asked for a result. Ask for it in a message."
    : outputSchemaProblem(schema);

/** Whether a restart cut the run before it gave the result it was asked for. */
export const wasCutOwingOutput = (
  run: Pick<OrchestrationV2Run, "status"> &
    Partial<Pick<OrchestrationV2Run, "outputSchema" | "output">>,
): boolean =>
  run.status === "cancelled" && run.outputSchema !== undefined && run.output === undefined;

export const outputInstructions = (schema: OutputSchema): string =>
  [
    "A program reads the result of this turn, not a person.",
    "When the work is done, call the `supaterm_submit_output` tool once with `json` set to JSON text matching this JSON Schema:",
    JSON.stringify(schema),
    "If you could not finish, still submit, with the fields that say so. A rejected submission names what did not fit: correct it and submit again.",
  ].join("\n");

interface OutputRejection {
  readonly problem: string;
  readonly cause?: unknown;
}

export const rejectionText = (rejection: OutputRejection): string => {
  if (!(rejection.cause instanceof Error)) return rejection.problem;
  const { message } = rejection.cause;
  return `${rejection.problem}\n${message.slice(0, splitsSurrogatePair(message, 2000) ? 1999 : 2000)}`;
};

export const checkOutput = Effect.fn("runOutput.checkOutput")(function* (
  schema: OutputSchema,
  json: string,
) {
  const parsed = Result.try(() => JSON.parse(json) as Schema.Json);
  if (Result.isFailure(parsed)) {
    return Result.fail<OutputRejection>({ problem: "`json` is not valid JSON text." });
  }
  const compiled = compile(schema);
  if (Result.isFailure(compiled)) {
    return Result.fail<OutputRejection>({
      problem: "The output schema is not a usable JSON Schema.",
    });
  }
  const outputSchema = compiled.success;
  const decoded = yield* Schema.decodeEffect(outputSchema)(parsed.success, {
    errors: "all",
    onExcessProperty: "error",
  }).pipe(Effect.result);
  return Result.isFailure(decoded)
    ? Result.fail<OutputRejection>({
        problem: "The result does not match the schema.",
        cause: decoded.failure,
      })
    : Result.succeed(parsed.success);
});
