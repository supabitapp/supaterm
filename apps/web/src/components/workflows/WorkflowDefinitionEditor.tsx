import { useAtomValue } from "@effect/atom-react";
import { normalizeLineBreaks, type FileContents } from "@pierre/diffs";
import { Editor, type EditorFactory, type EditorOptions, type Marker } from "@pierre/diffs/edit";
import { EditProvider, File, Virtualizer } from "@pierre/diffs/react";
import { type EnvironmentId, type WorkflowDefinitionProblem } from "@supaterm/contracts";
import {
  isAtomCommandInterrupted,
  atomCommandFailureMessage,
} from "@supaterm/client-runtime/state/runtime";
import { useBlocker } from "@tanstack/react-router";
import { getMessages, T, useGT, Var } from "gt-react";
import { ChevronRightIcon, FileCodeIcon, FolderIcon, PlusIcon, TrashIcon } from "@supaterm/icons";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import { requestConfirmDialog } from "../../confirmDialog";
import { useTheme } from "../../hooks/useTheme";
import { useDiffThemeName } from "../../lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "../../lib/syntaxHighlighting";
import { cn, isMacPlatform } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";
import { useEditableAfterHighlight } from "../files/useEditableAfterHighlight";
import { Button } from "../ui/button";
import {
  type DiskChange,
  diskChange,
  isSaveChord,
  staleAfterSave,
} from "./WorkflowDefinitionEditor.logic";
import {
  NewWorkflow,
  WorkflowStartCommand,
  workflowStarter,
  type WorkflowStarter,
} from "./NewWorkflow";
import { WorkflowsEmpty } from "./WorkflowsEmpty";

type DefinitionEditor = Editor<"file", undefined, undefined>;
const createEditor: EditorFactory<undefined, undefined> = (editorType, options, editStateKey) =>
  new Editor(editorType, options, editStateKey);

const fileOf = (path: string, contents: string, revision: number): FileContents => ({
  name: path,
  contents,
  cacheKey: `workflow-definition:${path}:${revision}:${contents.length}`,
});

/** A problem that names a line, as a squiggle under that line. */
const markersOf = (problems: ReadonlyArray<WorkflowDefinitionProblem>): Array<Marker> =>
  problems.flatMap((problem) =>
    problem.line === undefined
      ? []
      : [
          {
            start: { line: problem.line - 1, character: 0 },
            end: { line: problem.line - 1, character: Number.MAX_SAFE_INTEGER },
            severity: "error" as const,
            message: problem.message,
            source: "workflows",
          },
        ],
  );

function ProblemList({
  title,
  problems,
}: {
  readonly title: string;
  readonly problems: ReadonlyArray<WorkflowDefinitionProblem>;
}) {
  return (
    <div role="alert" className="shrink-0 border-b bg-destructive/4 px-4 py-2 text-xs">
      <p className="font-medium text-destructive-foreground">{title}</p>
      <ul className="mt-1 max-h-32 space-y-1 overflow-auto text-muted-foreground">
        {problems.map((problem) => (
          <li key={`${problem.line}:${problem.message}`} className="whitespace-pre-wrap">
            {problem.line === undefined ? null : (
              <span className="font-mono text-foreground">
                <T>
                  Line <Var>{problem.line}</Var>:
                </T>{" "}
              </span>
            )}
            {problem.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Surface({
  environmentId,
  name,
  path,
  source,
  revision,
  onDisk,
  draft,
  offline,
  onDelete,
  onClose,
  actions,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly path: string;
  readonly source: string;
  readonly revision: number;
  /** Why the file on disk is not what runs, when it is not. */
  readonly onDisk: ReadonlyArray<WorkflowDefinitionProblem>;
  /** What a file that is not on disk yet starts as. */
  readonly draft?: WorkflowStarter;
  /** The environment is away: the draft stays, and nothing is sent until it is back. */
  readonly offline: boolean;
  /** Take the file away, saying whether it went. Absent where that cannot be done. */
  readonly onDelete?: (() => Promise<boolean>) | undefined;
  /** Leave the file for the list. */
  readonly onClose: () => void;
  /** Where in the page's header the file's status and its actions go. */
  readonly actions: HTMLElement | null;
}) {
  const { resolvedTheme } = useTheme();
  const diffThemeName = useDiffThemeName(resolvedTheme);
  const gt = useGT();
  const canSave = useAtomValue(
    serverEnvironment.saveWorkflowDefinition.permissionAtom(environmentId),
  );
  const save = useAtomCommand(serverEnvironment.saveWorkflowDefinition, {
    label: "workflow definition save",
  });
  // What the draft started from. The file on disk moving past it is someone else's edit.
  const [baseline, setBaseline] = useState(source);
  // The file as this editor last took note of it, so only a real change on disk is acted on: after
  // a save, `source` is still the old text until the server's answer is read again.
  const [seen, setSeen] = useState(source);
  // The disk text that changed under the person's edits, until they settle it.
  const [staleAt, setStaleAt] = useState<DiskChange | null>(null);
  const stale = staleAt !== null;
  const [shown, setShown] = useState(() => fileOf(path, draft?.source ?? source, revision));
  const [starter] = useState(draft);
  const [edited, setEdited] = useState<string | null>(draft?.source ?? null);
  const [problems, setProblems] = useState<ReadonlyArray<WorkflowDefinitionProblem>>([]);
  // The last save wrote the file, so its problems are why it does not run, not why it was refused.
  const [written, setWritten] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The text a save in flight is writing, so its own echo from disk is told from a real change.
  const [savingText, setSavingText] = useState<string | null>(null);
  const saving = savingText !== null;
  const [savedOnce, setSavedOnce] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Set once the file is deleted, so leaving it does not ask about a draft of a file that is gone.
  const released = useRef(false);
  // A delete answered after the user moved on (this editor is keyed by file) must not close what is open now.
  const mounted = useRef(true);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a pending delete reply has to know whether this editor is still the one on screen
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [seenRevision, setSeenRevision] = useState(revision);
  const editorRef = useRef<DefinitionEditor | null>(null);
  // The editor can emit uniform line endings when Undo restores text from a mixed-ending file.
  const normalizedBaseline = normalizeLineBreaks(baseline);
  const matchesBaseline = (text: string) => normalizeLineBreaks(text) === normalizedBaseline;
  const dirty = edited !== null && !matchesBaseline(edited);
  const adopt = () => {
    setBaseline(source);
    setShown(fileOf(path, source, revision));
    setEdited(null);
    setProblems([]);
    setFailure(null);
    setSavedOnce(false);
    setStaleAt(null);
  };
  if (source !== seen) {
    setSeen(source);
    // With nothing of the person's own in the editor, it follows the file.
    const change = diskChange({ source, baseline, dirty, saving: savingText });
    if (change === "stale") setStaleAt({ source });
    else if (change === "settle") setStaleAt(null);
    else if (change === "follow") adopt();
  }
  // Why a saved file did not run is old news once the server loads it cleanly.
  if (revision !== seenRevision) {
    setSeenRevision(revision);
    if (written && onDisk.length === 0) setProblems([]);
  }
  const { ready: editable, onPostRender } = useEditableAfterHighlight(shown);

  const saveNow = async () => {
    if (!dirty || saving || deleting || offline || !canSave || edited === null) return;
    // Saving over a change on disk that was already shown is a choice. One that lands while this
    // save is out is not, and stays shown.
    const overwrote = staleAt;
    setSavingText(edited);
    setFailure(null);
    const result = await save({ environmentId, input: { name, source: edited } });
    setSavingText(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setFailure(atomCommandFailureMessage(result, await getMessages()));
      }
      return;
    }
    setProblems(result.value.problems);
    setWritten(result.value.changed);
    if (!result.value.changed) return;
    setBaseline(edited);
    setStaleAt((now) => staleAfterSave(now, overwrote));
    setSavedOnce(true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (!isSaveChord(event, isMacPlatform(navigator.platform))) return;
    event.preventDefault();
    if (!event.repeat) void saveNow();
  };
  const deleteNow = async () => {
    if (onDelete === undefined || deleting || saving) return;
    // Busy from the dialog on, so a save cannot slip in while it asks.
    setDeleting(true);
    const gone = await onDelete();
    setDeleting(false);
    if (!gone || !mounted.current) return;
    released.current = true;
    onClose();
  };
  // Leaving with an unsaved draft, by a link in the app or by closing the tab, asks first.
  useBlocker({
    shouldBlockFn: async () =>
      dirty &&
      !released.current &&
      !(await (requestConfirmDialog(gt`Leave without saving? Your changes to this file are lost.`, {
        variant: "destructive",
      }) ?? Promise.resolve(false))),
    enableBeforeUnload: () => dirty && !released.current,
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the editor draws markers itself and takes them only through its own method
  useEffect(() => {
    editorRef.current?.setMarkers(markersOf(problems));
  }, [problems]);

  const editorOptions: EditorOptions<"file", undefined, undefined> = {
    onAttach: (editor) => {
      editorRef.current = editor;
      editor.setMarkers(markersOf(problems));
    },
    onComplete: () => {
      editorRef.current = null;
    },
  };
  const saved =
    !offline &&
    !saving &&
    !dirty &&
    savedOnce &&
    problems.length === 0 &&
    onDisk.length === 0 &&
    failure === null;
  const status = offline
    ? gt`Not connected`
    : saving
      ? gt`Checking…`
      : dirty
        ? gt`Unsaved changes`
        : saved
          ? gt`Saved`
          : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      {actions === null
        ? null
        : createPortal(
            <>
              <span
                className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
                role="status"
              >
                {canSave && dirty && !offline && !saving ? (
                  <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
                ) : null}
                <span className="truncate">{canSave || offline ? status : gt`Read-only`}</span>
              </span>
              {canSave ? (
                <Button
                  size="sm"
                  disabled={!dirty || saving || deleting || offline}
                  onClick={() => void saveNow()}
                >
                  <T context="verb, save the workflow file">Save</T>
                </Button>
              ) : null}
            </>,
            actions,
          )}
      {stale ? (
        <div role="status" className="flex shrink-0 items-center gap-3 border-b px-4 py-2 text-xs">
          <span className="min-w-0 flex-1 text-muted-foreground">
            <T>The file changed on disk while you were editing. Saving replaces that change.</T>
          </span>
          <Button size="xs" variant="outline" disabled={saving} onClick={adopt}>
            <T>Load the file and drop my changes</T>
          </Button>
        </div>
      ) : null}
      {onDisk.length > 0 && problems.length === 0 ? (
        <ProblemList
          title={gt`The file on disk does not load. The last version that did keeps running.`}
          problems={onDisk}
        />
      ) : null}
      {problems.length > 0 ? (
        <ProblemList
          title={
            written
              ? gt`Saved, but it does not run yet.`
              : gt`Not saved. Nothing changed on the server.`
          }
          problems={problems}
        />
      ) : null}
      {failure === null ? null : (
        <ProblemList title={gt`Could not save`} problems={[{ message: failure }]} />
      )}
      {saved && !stale && starter?.workflow && baseline === starter.source ? (
        <WorkflowStartCommand workflow={starter.workflow} />
      ) : null}
      <EditProvider createEditor={createEditor}>
        <Virtualizer
          className="min-h-0 flex-1 overflow-auto"
          config={{ overscrollSize: 600, intersectionObserverMargin: 1200 }}
        >
          <File
            file={shown}
            // A draft stays editable while the permission is briefly unknown, so it is not lost.
            edit={editable && (canSave || dirty)}
            editorOptions={editorOptions}
            onEditChange={({ file }) => {
              // Undoing every edit over a change on disk leaves nothing of the person's own, so
              // the editor takes up the file as it is now.
              if (stale && !saving && matchesBaseline(file.contents)) adopt();
              else setEdited(file.contents);
            }}
            options={{
              disableFileHeader: true,
              overflow: "scroll",
              theme: diffThemeName,
              preferredHighlighter: PREFERRED_HIGHLIGHTER,
              themeType: resolvedTheme,
              onPostRender: (_container, instance, phase) => onPostRender(instance.file, phase),
            }}
            className="min-h-full"
          />
        </Virtualizer>
      </EditProvider>
      <footer className="flex min-h-10 shrink-0 items-center gap-3 border-t px-4 py-1">
        <code className="min-w-0 flex-1 truncate text-xs text-muted-foreground" dir="rtl">
          <bdi>{path}</bdi>
        </code>
        {canSave && onDelete !== undefined ? (
          <Button
            size="xs"
            variant="ghost-destructive"
            disabled={saving || deleting || offline}
            onClick={() => void deleteNow()}
          >
            <TrashIcon aria-hidden />
            <T context="verb, delete the workflow file">Delete</T>
          </Button>
        ) : null}
      </footer>
    </div>
  );
}

/**
 * The files that define this server's workflows: the list of them, or `file` in an editor. A
 * `file` the folder does not have yet is a new one, which exists once it is saved.
 */
export default function WorkflowDefinitionEditor({
  environmentId,
  grouped,
  file,
  away,
  onOpen,
  actions,
}: {
  readonly environmentId: EnvironmentId;
  readonly grouped: boolean;
  readonly file: string | null;
  /** The environment's name while it is not connected. */
  readonly away: string | null;
  readonly onOpen: (file: string | null) => void;
  readonly actions: HTMLElement | null;
}) {
  const query = useEnvironmentQuery(
    serverEnvironment.workflowDefinition({ environmentId, input: {} }),
  );
  const canChange = useAtomValue(
    serverEnvironment.saveWorkflowDefinition.permissionAtom(environmentId),
  );
  const remove = useAtomCommand(serverEnvironment.deleteWorkflowDefinition, {
    label: "workflow definition delete",
  });
  const gt = useGT();
  const [naming, setNaming] = useState<boolean | null>(null);
  const [starter, setStarter] = useState<WorkflowStarter | null>(null);
  // What the last delete said, on the page it belongs to: the file, or the list once it is gone.
  const [refusal, setRefusal] = useState<{
    readonly at: string | null;
    readonly problems: ReadonlyArray<WorkflowDefinitionProblem>;
    readonly deleted: boolean;
  } | null>(null);
  // Data already read stays on screen through a failed refresh or a dropped connection.
  if (!query.data) {
    if (away !== null) {
      return (
        <WorkflowsEmpty
          title={gt`${{ name: away }} is not connected`}
          description={gt`Its workflows show again when it reconnects. Pick another environment to see its runs.`}
        />
      );
    }
    if (query.error) {
      return (
        <WorkflowsEmpty title={gt`Could not read the workflow files`} description={query.error} />
      );
    }
    return (
      <p className="p-6 text-sm text-muted-foreground" role="status">
        <T>Loading the workflow files…</T>
      </p>
    );
  }
  const { directory, single, files, problems, revision } = query.data;
  const creating =
    !single && canChange && (naming ?? (!grouped && files.length === 0 && away === null));
  const open = (next: string | null) => {
    setRefusal(null);
    onOpen(next);
  };
  const removeFile = async (target: string) => {
    const confirmed = await (requestConfirmDialog(
      gt`Delete ${{ file: target }}? The workflows it defines can no longer be started.`,
      { variant: "destructive" },
    ) ?? Promise.resolve(false));
    if (!confirmed) return false;
    const result = await remove({ environmentId, input: { name: target } });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setRefusal({
          at: target,
          problems: [{ message: atomCommandFailureMessage(result, await getMessages()) }],
          deleted: false,
        });
      }
      return false;
    }
    const { changed } = result.value;
    setRefusal(
      result.value.problems.length === 0
        ? null
        : { at: changed ? null : target, problems: result.value.problems, deleted: changed },
    );
    return changed;
  };
  const refused = refusal !== null && refusal.at === file ? refusal : null;
  const between = (
    <>
      {away === null ? null : (
        <div role="status" className="shrink-0 border-b px-4 py-2 text-xs text-muted-foreground">
          {gt`${{ name: away }} is not connected. What you write here stays, and saves once it is back.`}
        </div>
      )}
      {query.error === null || away !== null ? null : (
        <ProblemList
          title={gt`Could not read the workflow files`}
          problems={[{ message: query.error }]}
        />
      )}
      {problems.length === 0 && refused === null ? null : (
        <ProblemList
          title={
            refused !== null
              ? refused.deleted
                ? gt`Deleted, but what runs has not caught up yet.`
                : gt`Not deleted. Nothing changed on the server.`
              : gt`These files do not fit together. What ran before keeps running.`
          }
          problems={refused !== null ? refused.problems : problems}
        />
      )}
    </>
  );

  if (file !== null) {
    const shown = files.find((candidate) => candidate.name === file) ?? null;
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {between}
        <DiffWorkerPoolProvider>
          <Surface
            key={file}
            environmentId={environmentId}
            name={file}
            path={`${directory}/${file}`}
            source={shown?.source ?? ""}
            revision={revision}
            onDisk={shown?.problems ?? []}
            {...(shown === null
              ? { draft: starter?.name === file ? starter : workflowStarter(file) }
              : {})}
            offline={away !== null}
            onDelete={single || shown === null ? undefined : () => removeFile(file)}
            onClose={() => onOpen(null)}
            actions={actions}
          />
        </DiffWorkerPoolProvider>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {between}
      <div
        className={cn(
          "scrollbar-gutter-both",
          grouped ? "contents" : "min-h-0 flex-1 overflow-auto",
        )}
      >
        <div
          className={
            grouped ? "space-y-4" : "mx-auto w-full max-w-2xl space-y-6 px-5 py-6 sm:px-8 sm:py-12"
          }
        >
          {creating ? (
            <NewWorkflow
              files={files}
              onCancel={() => setNaming(false)}
              onCreate={(next) => {
                setStarter(next);
                setNaming(false);
                open(next.name);
              }}
            />
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold tracking-tight">{gt`Workflow files`}</h2>
              {single || !canChange ? null : (
                <Button size="sm" disabled={away !== null} onClick={() => setNaming(true)}>
                  <PlusIcon aria-hidden />
                  {gt`New workflow`}
                </Button>
              )}
            </div>
          )}
          {creating ? null : files.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center">
              <FileCodeIcon className="size-6 text-muted-foreground" aria-hidden />
              <p className="max-w-sm text-sm text-muted-foreground">
                <T>No workflow files yet.</T>
              </p>
            </div>
          ) : (
            <ul className="divide-y border-y">
              {files.map((candidate) => (
                <li key={candidate.name}>
                  <button
                    type="button"
                    className="flex w-full cursor-pointer items-center gap-3 px-2 py-3.5 text-start transition-colors hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={() => open(candidate.name)}
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg border bg-card shadow-xs">
                      <FileCodeIcon aria-hidden className="size-4 text-muted-foreground" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-4">
                      <span className="block min-w-0 flex-1 truncate text-sm font-medium">
                        {candidate.name}
                      </span>
                      <span className="block truncate font-mono text-xs text-muted-foreground sm:max-w-[50%]">
                        {candidate.workflows.length === 0
                          ? gt`Defines no workflows`
                          : candidate.workflows.join(", ")}
                      </span>
                    </span>
                    {candidate.problems.length > 0 ? (
                      <span className="shrink-0 text-xs font-medium text-destructive-foreground">
                        <T>Does not load</T>
                      </span>
                    ) : null}
                    <ChevronRightIcon
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <details className="group/path text-xs text-muted-foreground">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded-sm py-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              <FolderIcon aria-hidden className="size-4 shrink-0" />
              {single
                ? gt`This server uses a single workflow file.`
                : gt`Changes to files in this folder load automatically.`}
              <ChevronRightIcon
                aria-hidden
                className="size-3.5 shrink-0 group-open/path:rotate-90"
              />
            </summary>
            <code className="mt-1 block ps-6 wrap-anywhere" dir="ltr">
              {directory}
            </code>
          </details>
        </div>
      </div>
    </div>
  );
}
