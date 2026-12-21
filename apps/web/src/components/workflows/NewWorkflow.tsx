import type { WorkflowDefinitionFile } from "@supaterm/contracts";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  FileCodeIcon,
  XIcon,
  CircleCheckIcon,
} from "@supaterm/icons";
import { useGT } from "gt-react";
import { useId, useState } from "react";

import { isImeComposing } from "../../lib/imeComposition";
import { CommandBlock } from "../CommandBlock";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

function workflowFileName(value: string) {
  const trimmed = value.trim();
  const file = /\.(ts|mts|js|mjs)$/.test(trimmed) ? trimmed : `${trimmed}.ts`;
  return /^[A-Za-z0-9_][\w.-]*\.(ts|mts|js|mjs)$/.test(file) ? file : null;
}

export function workflowStarter(
  file: string,
  approval?: { readonly question: string; readonly approve: string; readonly decline: string },
) {
  const name = file.replace(/\.[^.]+$/, "");
  const body = approval
    ? `const answer = yield* ask("review", {
      title: ${JSON.stringify(approval.question)},
      choices: ${JSON.stringify([approval.approve, approval.decline])},
    });
    if (Option.isNone(answer) || answer.value.choice !== ${JSON.stringify(approval.approve)}) {
      return yield* stop(${JSON.stringify(approval.decline)});
    }
    return answer.value;`
    : 'return yield* step("first", { returns: Schema.String }, Effect.succeed("Done"));';
  const source = `const { workflow, ${approval ? "ask, stop" : "step"} } = Supaterm;

workflow(
  ${JSON.stringify(name)},
  { version: 1, payload: Schema.Struct({}) },
  Effect.fn(function* () {
    ${body}
  }),
);
`;
  return { name: file, source, workflow: workflowFileName(file) === file ? name : null };
}

export type WorkflowStarter = ReturnType<typeof workflowStarter>;

export function WorkflowStartCommand({ workflow }: { readonly workflow: string }) {
  const gt = useGT();
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b bg-muted/20 px-5 py-4">
      <p className="flex items-center gap-2 text-sm font-medium">
        <CircleCheckIcon aria-hidden className="size-4 text-success-foreground" />
        {gt`Start the first run on this server`}
      </p>
      <CommandBlock
        className="min-w-0 max-w-full"
        command={`supaterm workflow start ${workflow} --key first-run`}
        wrap
      />
    </div>
  );
}

export function NewWorkflow({
  files,
  onCreate,
  onCancel,
}: {
  readonly files: ReadonlyArray<WorkflowDefinitionFile>;
  readonly onCreate: (starter: WorkflowStarter) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const [name, setName] = useState("");
  const [approval, setApproval] = useState(true);
  const [question, setQuestion] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const file = workflowFileName(name);
  const error =
    file === null
      ? gt`Use letters, numbers, dots, dashes or underscores. Start with a letter, number or underscore.`
      : files.some((candidate) => candidate.name.toLowerCase() === file.toLowerCase())
        ? gt`This file already exists. Choose another name.`
        : null;
  const approve = gt`Approve`;
  const decline = gt`Request changes`;
  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (!file || error !== null || (approval && !question.trim())) return;
        const starter = workflowStarter(
          file,
          approval ? { question: question.trim(), approve, decline } : undefined,
        );
        onCreate(starter);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !isImeComposing(event)) {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className="flex flex-col items-start gap-4">
        <h2 className="text-xl font-semibold tracking-tight">{gt`New workflow`}</h2>
        <ToggleGroup
          size="default"
          aria-label={gt`Workflow template`}
          value={[approval ? "approval" : "code"]}
          onValueChange={([value]) => {
            if (value) setApproval(value === "approval");
          }}
        >
          <Toggle value="approval">
            <CheckIcon aria-hidden />
            {gt`Approval`}
          </Toggle>
          <Toggle value="code">
            <FileCodeIcon aria-hidden />
            {gt`Code`}
          </Toggle>
        </ToggleGroup>
      </div>
      <div className="space-y-2">
        <Label htmlFor={id}>{gt`File name`}</Label>
        <Input
          id={id}
          value={name}
          autoComplete="off"
          spellCheck={false}
          placeholder="release-notes.ts"
          autoFocus={window.matchMedia("(pointer: fine)").matches}
          onChange={(event) => setName(event.currentTarget.value)}
          aria-invalid={submitted && error !== null}
          aria-describedby={submitted && error !== null ? id + "-error" : undefined}
        />
        {submitted && error !== null ? (
          <p
            id={id + "-error"}
            role="alert"
            className="flex items-center gap-2 text-xs text-destructive-foreground"
          >
            <CircleAlertIcon aria-hidden className="size-4 shrink-0" />
            {error}
          </p>
        ) : null}
      </div>
      {approval ? (
        <div className="space-y-2">
          <Label htmlFor={id + "-question"}>{gt`Approval question`}</Label>
          <Input
            id={id + "-question"}
            value={question}
            placeholder={gt`Approve these release notes?`}
            onChange={(event) => setQuestion(event.currentTarget.value)}
            aria-invalid={submitted && !question.trim()}
            aria-describedby={submitted && !question.trim() ? id + "-missing" : undefined}
          />
          {submitted && !question.trim() ? (
            <p
              role="alert"
              id={id + "-missing"}
              className="flex items-center gap-2 text-xs text-destructive-foreground"
            >
              <CircleAlertIcon aria-hidden className="size-4" />
              {gt`Enter a question.`}
            </p>
          ) : null}
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <CheckIcon aria-hidden className="size-3.5" />
              {approve}
            </span>
            <span className="inline-flex items-center gap-1">
              <XIcon aria-hidden className="size-3.5" />
              {decline}
            </span>
          </p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        <p className="me-auto min-w-[min(100%,14rem)] flex-1 text-pretty text-xs text-muted-foreground">{gt`Review the code before saving it to this server.`}</p>
        <Button type="button" variant="ghost" onClick={onCancel}>{gt`Cancel`}</Button>
        <Button type="submit">
          {gt`Review code`}
          <ChevronRightIcon aria-hidden />
        </Button>
      </div>
    </form>
  );
}
