import { T, useGT } from "gt-react";

import { cn } from "~/lib/utils";
import type { toolCallDiff } from "~/lib/toolCallDiff";

/** What a provider recorded of an edit when it gave no diff. */
export function RecordedFileContent({
  content,
  wordWrap,
}: {
  readonly content: ReturnType<typeof toolCallDiff>["content"];
  readonly wordWrap: boolean;
}) {
  const gt = useGT();
  return (
    <>
      <p className="text-muted-foreground">
        <T>The provider recorded file content without a diff.</T>
      </p>
      {content.map(({ label, text }) => (
        <div key={label} className="space-y-1">
          <p className="text-muted-foreground">{label}</p>
          <pre
            className={cn(
              "overflow-auto font-mono text-2xs",
              wordWrap && "whitespace-pre-wrap wrap-break-word",
            )}
          >
            {text === "" ? gt`Empty content.` : text}
          </pre>
        </div>
      ))}
    </>
  );
}
