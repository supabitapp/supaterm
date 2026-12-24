import type { TextGenerationError } from "@supaterm/contracts/git";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import {
  decodeJsonReply,
  fromRunner,
} from "@supaterm/provider-core/server/textGenerationOperations";
import type { ProviderTextGeneration } from "@supaterm/provider-core/server/textGeneration";
import * as Effect from "effect/Effect";
import { answer, type Evaluation } from "./model.ts";

export function textCase<A extends object>(input: {
  id: string;
  rubric: string;
  instructions?: string | undefined;
  reference: A;
  generate: (
    service: ProviderTextGeneration,
    context: {
      cwd: string;
      modelSelection: { model: string; instanceId: ProviderInstanceId };
    },
  ) => Effect.Effect<A, TextGenerationError>;
  grade: (value: A, model: string) => boolean;
}): Evaluation {
  return {
    id: input.id,
    rubric: input.rubric,
    reference: [answer(JSON.stringify(input.reference))],
    async run(model, complete) {
      const service = fromRunner("Eval", (request) =>
        Effect.promise(() =>
          complete([
            ...(input.instructions
              ? [{ role: "system" as const, content: input.instructions }]
              : []),
            { role: "user", content: request.prompt },
          ]),
        ).pipe(Effect.flatMap((reply) => decodeJsonReply(request, "Eval", reply.content ?? ""))),
      );
      const result = await Effect.runPromise(
        Effect.result(
          input.generate(service, {
            cwd: "/workspace/acme",
            modelSelection: { instanceId: ProviderInstanceId.make("eval"), model },
          }),
        ),
      );
      if (result._tag === "Failure")
        return { output: null, problems: ["Invalid structured reply"] };
      const output = result.success;
      return { output, problems: input.grade(output, model) ? [] : [input.rubric] };
    },
  };
}
