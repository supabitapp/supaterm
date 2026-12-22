import { FileDiff } from "@pierre/diffs/react";
import { T, useMessages } from "gt-react";

import { useRenderedAppearance } from "~/hooks/useTheme";
import {
  buildFileDiffRenderKey,
  fnv1a32,
  getRenderablePatch,
  useDiffThemeName,
} from "~/lib/diffRendering";
import diffThemeCss from "~/lib/diffTheme.css?raw";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { toolCallDiff } from "~/lib/toolCallDiff";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";

/** An edit's change, for a bordered box in a row or card that already names its file. */
export function InlineDiff({
  change,
  workspaceRoot,
  lineNumbers = true,
}: {
  readonly change: Parameters<typeof toolCallDiff>[0];
  readonly workspaceRoot: string | undefined;
  /** Off for an edit not made yet: its patch does not know where in the file it lands. */
  readonly lineNumbers?: boolean;
}) {
  const m = useMessages();
  const themeType = useRenderedAppearance();
  const theme = useDiffThemeName(themeType);
  const { patch, truncated } = toolCallDiff(change, workspaceRoot, m);
  const renderable = getRenderablePatch(patch, `inline:${fnv1a32(patch ?? "")}`, undefined, m);
  if (renderable === null) return null;
  return (
    <>
      <div className="max-h-80 min-w-0 overflow-auto">
        {renderable.kind === "raw" ? (
          <pre className="p-2.5 font-mono text-xs">{renderable.text}</pre>
        ) : (
          <DiffWorkerPoolProvider>
            {renderable.files.map((fileDiff) => (
              <FileDiff
                key={buildFileDiffRenderKey(fileDiff)}
                fileDiff={fileDiff}
                options={{
                  diffStyle: "unified",
                  overflow: "wrap",
                  disableFileHeader: renderable.files.length === 1,
                  disableLineNumbers: !lineNumbers,
                  theme,
                  themeType,
                  preferredHighlighter: PREFERRED_HIGHLIGHTER,
                  unsafeCSS: diffThemeCss,
                }}
              />
            ))}
          </DiffWorkerPoolProvider>
        )}
      </div>
      {truncated ? (
        <p className="border-t border-border px-2.5 py-2 text-warning-foreground">
          <T>The change is too long to show in full.</T>
        </p>
      ) : null}
    </>
  );
}
