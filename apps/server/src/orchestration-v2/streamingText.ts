import type { OrchestrationV2DomainEvent } from "@supaterm/contracts/orchestrationV2";

import { extendsPrefix } from "./assistantStreaming.ts";

export interface StreamingTextSource {
  sizedLength: number;
  sizedBytes: number;
}

interface TextLink {
  readonly text: string;
  previous: TextLink | undefined;
  source: StreamingTextSource | undefined;
}

const links = new WeakMap<object, TextLink>();

export function streamingTextSource(payload: object): StreamingTextSource | undefined {
  const link = links.get(payload);
  if (link === undefined) return undefined;
  if (link.source === undefined) {
    const { previous } = link;
    link.source =
      previous !== undefined && extendsPrefix(link.text, previous.text)
        ? (previous.source ??= { sizedLength: 0, sizedBytes: 2 })
        : { sizedLength: 0, sizedBytes: 2 };
    link.previous = undefined;
  }
  return link.source;
}

function streamedText({ type, payload }: OrchestrationV2DomainEvent) {
  switch (type) {
    case "message.updated":
      return { id: payload.id, text: payload.text, growing: payload.streaming };
    case "turn-item.updated":
      return payload.type === "assistant_message" || payload.type === "reasoning"
        ? { id: payload.id, text: payload.text, growing: payload.streaming }
        : undefined;
    default:
      return undefined;
  }
}

const MAX_GROWING_TEXTS = 32;

export function makeStreamingTextLinker() {
  const latest = new Map<string, TextLink>();
  return (event: OrchestrationV2DomainEvent) => {
    const streamed = streamedText(event);
    if (streamed === undefined) return;
    const key = `${event.type}:${streamed.id}`;
    const previous = latest.get(key);
    latest.delete(key);
    if (previous === undefined && !streamed.growing) return;
    if (previous !== undefined) previous.previous = undefined;
    const link: TextLink = { text: streamed.text, previous, source: undefined };
    links.set(event.payload, link);
    if (!streamed.growing) return;
    latest.set(key, link);
    if (latest.size > MAX_GROWING_TEXTS) latest.delete(latest.keys().next().value!);
  };
}
