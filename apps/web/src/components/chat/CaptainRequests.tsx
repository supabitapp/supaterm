import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import {
  type CaptainRequest,
  captainRequestKindText,
  captainRequestText,
  isCaptainsOwn,
  pickCaptainRequest,
} from "@supaterm/client-runtime/state/captain";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@supaterm/client-runtime/state/pending-user-input";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  questionAnswerModel,
  seedUserInputDraftAnswers,
  userInputDraftKey,
  displacedCustomAnswer,
} from "@supaterm/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { UserInputAttachments } from "@supaterm/contracts/providerPolicy";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  LinkIcon,
  ShieldAlertIcon,
} from "@supaterm/icons";
import { use, useState, type FormEvent, type ReactNode } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import {
  carryDisplacedCustomAnswerIntoPrompt,
  derivePendingUserInputProgress,
} from "~/pendingUserInput";
import { getUploadedAttachments } from "~/lib/attachmentUploadQueue";
import {
  countQuestionAttachments,
  questionAttachmentDraftId,
  setQuestionAttachmentsAside,
  usePendingUserInputAnswers,
  usePendingUserInputQuestionIndex,
} from "~/questionAttachments";
import { derivePendingUserInputs } from "~/session-logic";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useEnvironmentScope } from "~/state/session";
import { captainRequestsAtom, shownCaptainRequestAtom, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";

import ChatMarkdown from "../ChatMarkdown";
import { Button, InlineButton } from "../ui/button";
import { Input } from "../ui/input";
import { BackgroundThreadContext } from "./backgroundThread";
import { ChildApprovalBody } from "./ChildThreadApprovals";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { LinkRequestCard } from "./LinkRequestCard";
import { QuestionAutoDismissCountdown } from "./QuestionAutoDismissTimer";
import { SecretRequestCard } from "./SecretRequestCard";
import { pickedModel } from "./usePendingThreadRequests";
import {
  useQuestionTimerPause,
  useSupportsQuestionAutoDismiss,
} from "./usePendingThreadRequestsWithTimerPause";

// The card's own header replaces the panel's, and with it its buttons.
const NO_HEADER_ACTION = () => {};
const NO_ANSWERS: Record<string, PendingUserInputDraftAnswer> = {};

export const CAPTAIN_REQUEST_ICON = {
  approval: ShieldAlertIcon,
  question: CircleHelpIcon,
  secret: KeyRoundIcon,
  link: LinkIcon,
  action: ExternalLinkIcon,
} as const satisfies Record<CaptainRequest["kind"], unknown>;

type QuestionRequest = Extract<CaptainRequest, { readonly kind: "question" }>;

/** Moves the keyboard to the card once the request just picked is drawn. */
export const focusCaptainRequest = (view: Document) =>
  void requestAnimationFrame(() =>
    view
      .querySelector<HTMLElement>(
        "[data-captain-requests] :is([aria-pressed], input, textarea, footer button)",
      )
      ?.focus(),
  );

/** A thread's question, answered from the captain's chat. Its draft is the one the thread itself has. */
function QuestionBody({
  request,
  staleNote,
}: {
  readonly request: QuestionRequest;
  readonly staleNote: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread, question: pending } = request;
  const { environmentId, id: threadId } = thread;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const stale = pending.responseCapability === "not_resumable";
  const canRespond = canOperate && !stale;
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, "question dismissal");
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draftKey = userInputDraftKey(environmentId, threadId, pending.requestId);
  const stored = usePendingUserInputAnswers((state) => state[draftKey] ?? NO_ANSWERS);
  const index = usePendingUserInputQuestionIndex((state) => state[draftKey] ?? 0);
  const answers = seedUserInputDraftAnswers(pending.questions, stored);
  const progress = derivePendingUserInputProgress(pending.questions, answers, index);
  const active = progress.activeQuestion;
  const pendingUserInputs = derivePendingUserInputs([pending]);
  const { supportsQuestionAutoDismiss, pauseActiveQuestionTimer } = useQuestionTimerPause({
    environmentId,
    activeThreadId: threadId,
    activePendingUserInput: pendingUserInputs[0] ?? null,
    setThreadError: (_threadId, message) => setError(message),
  });

  const send = async (input: Parameters<typeof respond>[0]) => {
    if (responding || !canRespond) return;
    setResponding(true);
    setError(null);
    const result = await respond(input);
    setResponding(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          m(msg("Failed to submit user input.")),
      );
    }
  };
  const advance = () => {
    const current = {
      ...seedUserInputDraftAnswers(
        pending.questions,
        usePendingUserInputAnswers.getState()[draftKey] ?? NO_ANSWERS,
      ),
    };
    const now = derivePendingUserInputProgress(pending.questions, current, index);
    if (!now.canAdvance) return;
    if (!now.isLastQuestion) {
      usePendingUserInputQuestionIndex.setState({ [draftKey]: index + 1 });
      return;
    }
    const resolved = buildPendingUserInputAnswers(pending.questions, current);
    if (resolved === null) return;
    // Files attached to the question in the thread itself go with the answer.
    const attachmentsByQuestionId: Record<string, UserInputAttachments[string]> = {};
    for (const question of pending.questions) {
      const key = questionAttachmentDraftId(
        environmentId,
        threadId,
        pending.requestId,
        question.id,
      );
      if (countQuestionAttachments([key]) === 0) continue;
      const draft = useComposerDraftStore.getState().getComposerDraft(key);
      const files = draft ? [...draft.images, ...draft.files] : [];
      const uploaded = getUploadedAttachments({ environmentId, images: files });
      if (!uploaded || uploaded.length < countQuestionAttachments([key])) {
        setError(m(msg("Wait for attachments to finish uploading, or remove failed uploads.")));
        return;
      }
      attachmentsByQuestionId[question.id] = uploaded as UserInputAttachments[string];
    }
    void send({
      environmentId,
      input: {
        threadId,
        requestId: pending.requestId,
        answers: resolved,
        ...(Object.keys(attachmentsByQuestionId).length > 0 ? { attachmentsByQuestionId } : {}),
        ...questionAnswerModel(
          pending,
          thread.modelSelection,
          pickedModel(scopeThreadRef(environmentId, threadId)),
        ),
      },
    });
  };
  const update = (questionId: string, answer: PendingUserInputDraftAnswer) =>
    usePendingUserInputAnswers.setState((state) => ({
      [draftKey]: { ...state[draftKey], [questionId]: answer },
    }));
  const submitCustom = (event: FormEvent) => {
    event.preventDefault();
    advance();
  };

  return (
    <>
      <ComposerPendingUserInputPanel
        pendingUserInputs={pendingUserInputs}
        supportsQuestionAutoDismiss={supportsQuestionAutoDismiss}
        cwd={thread.worktreePath ?? undefined}
        threadRef={scopeThreadRef(environmentId, threadId)}
        disabled={!canRespond}
        respondingRequestIds={responding ? [pending.requestId] : []}
        answers={answers}
        questionIndex={index}
        onToggleOption={(questionId, optionValue) => {
          pauseActiveQuestionTimer();
          const question = pending.questions.find((entry) => entry.id === questionId);
          if (question === undefined) return false;
          const answer = togglePendingUserInputOptionSelection(
            question,
            answers[questionId],
            optionValue,
          );
          const displaced = displacedCustomAnswer(answers[questionId], answer);
          const target = scopeThreadRef(environmentId, threadId);
          // An option replaces the typed answer and its files, so both wait in the thread's composer.
          const key = questionAttachmentDraftId(
            environmentId,
            threadId,
            pending.requestId,
            questionId,
          );
          if (setQuestionAttachmentsAside(key, target, target) === null) {
            setError(m(msg("The attachment limit has been reached.")));
            return false;
          }
          update(questionId, answer);
          if (displaced !== "") {
            const store = useComposerDraftStore.getState();
            store.setPrompt(
              target,
              carryDisplacedCustomAnswerIntoPrompt(
                store.getComposerDraft(target)?.prompt ?? "",
                displaced,
              ),
            );
          }
          return true;
        }}
        onAdvance={advance}
        onPrevious={NO_HEADER_ACTION}
        onDismiss={NO_HEADER_ACTION}
        showHeader={false}
      />
      {active === null || active === undefined ? null : (
        <form className="flex items-center gap-2 px-4 pt-1 pb-3" onSubmit={submitCustom}>
          {active.allowCustomAnswer === false ? (
            <span className="flex-1" />
          ) : (
            <div className="flex-1">
              <Input
                size="sm"
                value={progress.customAnswer}
                disabled={responding || !canRespond}
                placeholder={
                  active.options.length > 0 ? gt`Or type another answer` : gt`Type your answer`
                }
                aria-label={gt`Your own answer`}
                onChange={(event) => {
                  pauseActiveQuestionTimer();
                  update(
                    active.id,
                    setPendingUserInputCustomAnswer(active, answers[active.id], event.target.value),
                  );
                }}
              />
            </div>
          )}
          {pending.dismissible ? (
            <Button
              variant="ghost-muted"
              size="sm"
              title={gt`Dismiss question without answering`}
              disabled={responding || !canOperate}
              onClick={async () => {
                setResponding(true);
                await dismiss({ environmentId, input: { threadId, requestId: pending.requestId } });
                setResponding(false);
              }}
            >
              {gt`Skip`}
            </Button>
          ) : null}
          {/* One click on a single choice already answers; the rest need a way to say they are done. */}
          {active.multiSelect ||
          progress.customAnswer.trim() !== "" ||
          active.options.length === 0 ? (
            <Button
              type="submit"
              size="sm"
              disabled={!progress.canAdvance || responding || !canRespond}
            >
              {progress.isLastQuestion ? <T>Send answer</T> : <T>Next question</T>}
            </Button>
          ) : null}
        </form>
      )}
      {stale ? <p className="px-4 pb-3 text-xs text-muted-foreground">{staleNote}</p> : null}
      {error === null ? null : (
        <p role="alert" className="px-4 pb-3 text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  );
}

function QuestionProgress({ request }: { readonly request: QuestionRequest }) {
  const { thread, question: pending } = request;
  const { environmentId, id: threadId } = thread;
  const draftKey = userInputDraftKey(environmentId, threadId, pending.requestId);
  const index = usePendingUserInputQuestionIndex((state) => state[draftKey] ?? 0);
  const supportsQuestionAutoDismiss = useSupportsQuestionAutoDismiss(environmentId);
  return (
    <>
      {supportsQuestionAutoDismiss && pending.autoDismissAt ? (
        <QuestionAutoDismissCountdown deadline={pending.autoDismissAt} />
      ) : null}
      {pending.questions.length > 1 ? (
        <span className="px-1 text-muted-foreground tabular-nums">
          {index + 1}/{pending.questions.length}
        </span>
      ) : null}
    </>
  );
}

function RequestBody(props: {
  readonly request: CaptainRequest;
  readonly onAskCaptain: (thread: ScopedThreadRef, title: string) => void;
}) {
  const m = useMessages();
  const { request } = props;
  const { thread } = request;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const staleNote = (
    <T>
      Its session ended before you answered.{" "}
      <InlineButton onClick={() => props.onAskCaptain(threadRef, thread.title)}>
        Ask the captain to pick it up again
      </InlineButton>
    </T>
  );
  switch (request.kind) {
    case "question":
      return <QuestionBody request={request} staleNote={staleNote} />;
    case "approval":
      return (
        <div className="px-4 pt-1 pb-3 text-xs">
          <ChildApprovalBody
            entry={{ thread: threadRef, approval: request.approval }}
            staleNote={staleNote}
          />
        </div>
      );
    case "secret":
      return (
        <div className="px-4 pb-3">
          <SecretRequestCard
            environmentId={thread.environmentId}
            item={request.item}
            visibility="local"
          />
        </div>
      );
    case "link":
      return (
        <div className="px-4 pb-3">
          <LinkRequestCard
            environmentId={thread.environmentId}
            item={request.item}
            visibility="local"
          />
        </div>
      );
    case "action":
      return (
        <ChatMarkdown
          text={captainRequestText(request, m)}
          cwd={thread.worktreePath ?? undefined}
          threadRef={threadRef}
          className="px-4 pt-1 pb-3 text-foreground/85"
        />
      );
  }
}

/**
 * Everything a captain's threads need from the user, one at a time above its composer, so nobody
 * has to open a thread to unblock it.
 */
export function CaptainRequests(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onOpenThread: (thread: ScopedThreadRef) => void;
  readonly onAskCaptain: (thread: ScopedThreadRef, title: string) => void;
  /** The captain's own question has the number keys. */
  readonly quietKeys: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const requests = useAtomValue(captainRequestsAtom(props.threadRef));
  const { index, request, folded } = useAtomValue(shownCaptainRequestAtom(props.threadRef));
  if (request === undefined) return null;
  const pick = (next: number, fold = false) =>
    pickCaptainRequest(appAtomRegistry, props.threadRef, requests[next]!.key, fold);
  const own = isCaptainsOwn(request, props.threadRef);
  const title = own ? gt`Captain` : request.thread.title;
  const Icon = CAPTAIN_REQUEST_ICON[request.kind];
  return (
    <section
      data-captain-requests
      aria-label={gt`${{ title }} needs you`}
      className="mb-2 flex max-h-96 flex-col overflow-y-auto rounded-xl border border-warning/40 bg-card"
    >
      <header className="flex min-h-9 items-center gap-1 ps-3.5 pe-2 py-1 text-xs">
        <Icon aria-hidden weight="fill" className="size-3.5 shrink-0 text-warning" />
        <span aria-live="polite" className="flex min-w-0 flex-1 items-center gap-2 px-0.5">
          {own ? (
            <span className="truncate font-medium text-foreground">{title}</span>
          ) : (
            <InlineButton
              className="min-w-0 shrink"
              onClick={() =>
                props.onOpenThread(scopeThreadRef(request.thread.environmentId, request.thread.id))
              }
            >
              <span className="truncate" dir={textDirection(title)}>
                {title}
              </span>
            </InlineButton>
          )}
          {/* On a phone the icon says it, so the name keeps the room. */}
          <span className="shrink-0 text-muted-foreground max-sm:sr-only">
            {captainRequestKindText(request.kind, m)}
          </span>
        </span>
        {request.kind === "question" ? (
          <QuestionProgress key={request.key} request={request} />
        ) : null}
        {requests.length > 1 ? (
          <span className="flex shrink-0 items-center text-muted-foreground tabular-nums">
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Previous request`}
              disabled={index === 0}
              onClick={() => pick(index - 1)}
            >
              <ChevronLeftIcon className="rtl:rotate-180" />
            </Button>
            {gt({
              context: "position in a list, such as 1 of 3",
            })`${{ position: String(index + 1) }} of ${{ count: String(requests.length) }}`}
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Next request`}
              disabled={index === requests.length - 1}
              onClick={() => pick(index + 1)}
            >
              <ChevronRightIcon className="rtl:rotate-180" />
            </Button>
          </span>
        ) : null}
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={folded ? gt`Show the request` : gt`Hide the request`}
          aria-expanded={!folded}
          onClick={() => pick(index, !folded)}
        >
          <ChevronDownIcon className={folded ? "rotate-180" : undefined} />
        </Button>
      </header>
      {folded ? null : (
        <BackgroundThreadContext value={use(BackgroundThreadContext) || props.quietKeys}>
          <RequestBody key={request.key} request={request} onAskCaptain={props.onAskCaptain} />
        </BackgroundThreadContext>
      )}
    </section>
  );
}
