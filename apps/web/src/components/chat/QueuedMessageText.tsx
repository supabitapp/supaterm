import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { collectAssistantCitations } from "@supaterm/shared/assistantCitations";
import type { ReactNode } from "react";
import { markdownProseDirection } from "~/textDirection";
import { AssistantCitationChip } from "./AssistantCitationChip";

export function QueuedMessageText({
  text,
  threadRef,
}: {
  readonly text: string;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const { citation, start, end } of collectAssistantCitations(text)) {
    parts.push(
      text.slice(cursor, start),
      <AssistantCitationChip key={start} citation={citation} threadRef={threadRef} />,
    );
    cursor = end;
  }
  parts.push(text.slice(cursor));
  const prose = parts.filter((part) => typeof part === "string").join(" ");
  return (
    <p className="whitespace-pre-wrap wrap-anywhere" dir={markdownProseDirection(prose)}>
      {parts}
    </p>
  );
}
