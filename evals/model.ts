import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";

const ToolCall = Schema.Struct({
  id: Schema.String,
  type: Schema.Literal("function"),
  function: Schema.Struct({ name: Schema.String, arguments: Schema.String }),
});

const Assistant = Schema.Struct({
  role: Schema.Literal("assistant"),
  content: Schema.NullOr(Schema.String),
  tool_calls: Schema.optional(Schema.Array(ToolCall)),
});
export type Answer = typeof Assistant.Type;
export type Message =
  | Answer
  | { role: "user" | "system"; content: string }
  | { role: "tool"; tool_call_id: string; content: string };

const decode = HttpClientResponse.schemaBodyJson(
  Schema.Struct({
    choices: Schema.NonEmptyArray(
      Schema.Struct({ message: Assistant, finish_reason: Schema.Literals(["stop", "tool_calls"]) }),
    ),
  }),
);

export type Complete = (
  messages: readonly Message[],
  tools?: readonly unknown[],
) => Promise<Answer>;

export interface Evaluation {
  id: string;
  rubric: string;
  reference: readonly Answer[];
  run: (model: string, complete: Complete) => Promise<{ output: unknown; problems: string[] }>;
}

export const answer = (content: string): Answer => ({ role: "assistant", content });

export function replay(reference: readonly Answer[]): Complete {
  let index = 0;
  return async (messages, tools) => {
    const request = JSON.stringify({ messages, tools });
    if (!messages.length || request.includes("/Users/") || request.includes("/home/")) {
      throw new Error("Empty request or home path in eval input");
    }
    const response = reference[index++];
    if (!response) throw new Error("Reference exhausted");
    return response;
  };
}

export function live(model: string, url: string, key: string): Complete {
  const endpoint = new URL(url);
  if (
    endpoint.protocol !== "https:" &&
    !(
      endpoint.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
    )
  ) {
    throw new Error("Use HTTPS or a loopback endpoint.");
  }
  return (messages, tools) =>
    Effect.runPromise(
      HttpClientRequest.post(endpoint).pipe(
        HttpClientRequest.bearerToken(key),
        HttpClientRequest.bodyJsonUnsafe({
          model,
          messages,
          tools,
          max_completion_tokens: 2048,
          ...(tools ? { parallel_tool_calls: false } : {}),
        }),
        HttpClient.execute,
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(decode),
        Effect.map(({ choices }) => choices[0].message),
        Effect.timeout("2 minutes"),
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      ),
    );
}
