import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  APP_ID,
  SCHEME,
  type AxNode,
  type Device,
  type FeedSample,
  type ProbeState,
} from "./device.ts";
import { uuid, type EvalEnvironment } from "./environment.ts";
import { feedMotion, scrollMotion, frameStats, visibleHeaderTitle, type Metrics } from "./grade.ts";

export interface ScenarioContext {
  readonly env: EvalEnvironment;
  readonly device: Device;
  readonly fixtures: { readonly longThread: ThreadId };
}

const threadPath = (ctx: ScenarioContext, threadId: string) =>
  `threads/${encodeURIComponent(ctx.env.environmentId)}/${encodeURIComponent(threadId)}`;

const isThread = (state: ProbeState, threadId: string) =>
  state.route?.name === "Thread" && state.route.params.threadId === threadId;

const openThread = Effect.fn("scenario.openThread")(function* (
  ctx: ScenarioContext,
  threadId: string,
) {
  yield* ctx.device.open(threadPath(ctx, threadId));
  return yield* ctx.device.waitFor(
    `thread ${threadId} with a ready feed`,
    (state) => isThread(state, threadId) && state.feed?.threadId === threadId && state.feed.ready,
    20_000,
  );
});

const geometry = Effect.fn("scenario.geometry")(function* (ctx: ScenarioContext) {
  const nodes = yield* ctx.device.nodes;
  const rect = nodes[0]?.rect ?? { x: 0, y: 0, width: 400, height: 870 };
  const state = yield* ctx.device.state;
  return {
    width: rect.width,
    height: rect.height,
    threadX: Math.round(rect.width * (state.route?.columns ? 0.72 : 0.5)),
  };
});

const findNode = Effect.fn("scenario.findNode")(function* (
  ctx: ScenarioContext,
  description: string,
  match: (node: { label?: string; value?: string; kind?: string; editable?: boolean }) => boolean,
) {
  const node = (yield* ctx.device.nodes).find(match);
  if (!node?.rect) return yield* new ScenarioFailure({ message: `No ${description} on screen.` });
  return node;
});

const composerNode = (ctx: ScenarioContext) =>
  findNode(
    ctx,
    "composer text view",
    (node) => node.kind === "text-view" && node.editable === true,
  );

const composerText = Effect.fn("scenario.composerText")(function* (ctx: ScenarioContext) {
  return (yield* composerNode(ctx)).value ?? "";
});

const composerTarget = Effect.fn("scenario.composerTarget")(function* (ctx: ScenarioContext) {
  const { ref } = yield* composerNode(ctx);
  if (!ref) return yield* new ScenarioFailure({ message: "Missing composer reference." });
  return `@${ref}`;
});

const pressComposer = Effect.fn("scenario.pressComposer")(function* (ctx: ScenarioContext) {
  yield* ctx.device.run(["press", yield* composerTarget(ctx), "--settle"]);
});

const freshThread = Effect.fn("scenario.freshThread")(function* (
  ctx: ScenarioContext,
  prompt = "Hi. [[eval:reply]]",
) {
  const threadId = yield* ctx.env.launch(`Fresh ${(yield* uuid).slice(0, 6)}`, prompt);
  if (!prompt.includes("[[eval:stream")) yield* ctx.env.settled(threadId);
  return threadId;
});

const typeInComposer = Effect.fn("scenario.typeInComposer")(function* (
  ctx: ScenarioContext,
  text: string,
) {
  yield* pressComposer(ctx);
  yield* ctx.device.run(["fill", yield* composerTarget(ctx), text, "--settle"]);
  yield* ctx.device.waitFor("the keyboard", (state) => state.composer.keyboard, 10_000);
  yield* Effect.sleep("1 second");
});

const countUserText = (
  projection: { readonly messages: ReadonlyArray<{ readonly text?: string }> },
  text: string,
) => projection.messages.filter((message) => message.text === text).length;

const startStream = Effect.fn("scenario.startStream")(function* (
  ctx: ScenarioContext,
  threadId: ThreadId,
  script: string,
) {
  const before = (yield* ctx.device.state).feed?.content ?? 0;
  yield* ctx.env.send(threadId, `Write the long report. ${script}`);
  yield* ctx.device.waitFor(
    "the reply to start streaming in the feed",
    (state) => (state.feed?.content ?? 0) > before + 200,
    20_000,
  );
});

const recordFor = <E, R>(
  ctx: ScenarioContext,
  mode: "feed" | "motion",
  action: Effect.Effect<unknown, E, R>,
) =>
  ctx.device.recordStart(mode).pipe(
    Effect.andThen(Effect.exit(action)),
    Effect.flatMap((exit) =>
      ctx.device.recordStop.pipe(Effect.flatMap((recording) => Effect.as(exit, recording))),
    ),
  );

const frameMetrics = (recording: { js: ReadonlyArray<number>; ui: ReadonlyArray<number> }) => {
  const ui = frameStats(recording.ui, "ui");
  const refreshMs = typeof ui.uiRefreshHz === "number" ? 1000 / ui.uiRefreshHz : undefined;
  return { ...frameStats(recording.js, "js", refreshMs), ...ui };
};

class ScenarioFailure extends Schema.TaggedError<ScenarioFailure>()("ScenarioFailure", {
  message: Schema.String,
}) {}

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.mapError(
    effect,
    (error) =>
      new ScenarioFailure({ message: error instanceof Error ? error.message : String(error) }),
  );

type Scenario = (
  ctx: ScenarioContext,
) => Effect.Effect<Metrics, ScenarioFailure, SecureRandom.SecureRandom>;

export const SCENARIOS = {
  scrollUpLongThread: Effect.fn("scenario.scrollUpLongThread")(function* (ctx: ScenarioContext) {
    yield* openThread(ctx, ctx.fixtures.longThread);
    yield* ctx.device.waitFor(
      "the long thread to appear at its latest message",
      (state) =>
        state.feed?.threadId === ctx.fixtures.longThread &&
        state.feed.shown === true &&
        state.feed.atEnd === true,
    );
    const { height, threadX } = yield* geometry(ctx);
    const recording = yield* recordFor(
      ctx,
      "motion",
      Effect.gen(function* () {
        for (let fling = 0; fling < 6; fling++)
          yield* ctx.device.swipe(threadX, Math.round(height * 0.35), Math.round(height * 0.8));
        yield* Effect.sleep("1 second");
      }),
    );
    if (!recording.motion || recording.motion.length < 2)
      return yield* new ScenarioFailure({
        message:
          "No UIKit scroll frames recorded. Use the iOS simulator client from this checkout.",
      });
    if (recording.motion.length >= 3600)
      return yield* new ScenarioFailure({
        message: "The scroll recording reached its frame limit.",
      });
    const motion = scrollMotion(recording.motion);
    if (motion.untrackedSteps !== 0)
      return yield* new ScenarioFailure({
        message: `Lost native row positions during scroll (${motion.untrackedSteps} untracked steps).`,
      });
    return { ...motion, ...frameMetrics(recording) } satisfies Metrics;
  }, failure),

  scrollToEarlierHistory: Effect.fn("scenario.scrollToEarlierHistory")(function* (
    ctx: ScenarioContext,
  ) {
    const threadId = ctx.fixtures.longThread;
    yield* openThread(ctx, threadId);
    const pageSize = (state: ProbeState) =>
      state.feed?.threadId === threadId && state.feed.ready ? (state.feed.count ?? 0) : 0;
    const first = yield* ctx.device.waitFor("the first page", (state) => pageSize(state) > 0);
    const rowsBefore = pageSize(first);
    const { height, threadX } = yield* geometry(ctx);
    for (let fling = 0; fling < 12; fling++)
      yield* ctx.device.swipe(threadX, Math.round(height * 0.35), Math.round(height * 0.8));
    const after = yield* ctx.device
      .waitFor("earlier history", (state) => pageSize(state) > rowsBefore)
      .pipe(Effect.option);
    return {
      rowsBefore,
      rowsAfter: after._tag === "Some" ? pageSize(after.value) : null,
      earlierLoaded: after._tag === "Some",
    } satisfies Metrics;
  }, failure),

  streamInView: Effect.fn("scenario.streamInView")(function* (ctx: ScenarioContext) {
    yield* openThread(ctx, ctx.fixtures.longThread);
    yield* startStream(ctx, ctx.fixtures.longThread, "[[eval:stream:4000:25]]");
    const recording = yield* recordFor(ctx, "feed", Effect.sleep("8 seconds"));
    const after = yield* ctx.device.state;
    yield* ctx.env.interruptAll();
    const motion = feedMotion(recording.feed);
    return {
      ...motion,
      ...frameMetrics(recording),
      settledFromEndPx: settledFromEnd(recording.feed),
      contentGrewPx: (recording.feed.at(-1)?.content ?? 0) - (recording.feed[0]?.content ?? 0),
      followingAtEnd: after.feed?.following === true,
    } satisfies Metrics;
  }, failure),

  sendInLongThread: Effect.fn("scenario.sendInLongThread")(function* (ctx: ScenarioContext) {
    yield* openThread(ctx, ctx.fixtures.longThread);
    const text = `Follow-up ${(yield* uuid).slice(0, 8)} [[eval:reply]]`;
    yield* typeInComposer(ctx, text);
    const recording = yield* recordFor(
      ctx,
      "feed",
      Effect.gen(function* () {
        yield* ctx.device.press('label="Send"');
        yield* Effect.sleep("4 seconds");
      }),
    );
    const after = yield* ctx.device.state;
    const nativeText = yield* composerText(ctx);
    const projection = yield* ctx.env.settled(ctx.fixtures.longThread);
    const motion = feedMotion(recording.feed);
    return {
      maxFromEndPx: motion.maxFromEndPx ?? null,
      finalFromEndPx: motion.finalFromEndPx ?? null,
      serverMessages: countUserText(projection, text),
      draftCleared: after.composer.draft === "",
      editorCleared: nativeText === "",
    } satisfies Metrics;
  }, failure),

  scrollToEndThenSend: Effect.fn("scenario.scrollToEndThenSend")(function* (ctx: ScenarioContext) {
    yield* openThread(ctx, ctx.fixtures.longThread);
    const text = `Follow-up ${(yield* uuid).slice(0, 8)} [[eval:reply]]`;
    yield* typeInComposer(ctx, text);
    const atEndWithKeyboard = (yield* ctx.device.state).feed?.atEnd === true;
    const { height, threadX } = yield* geometry(ctx);
    yield* ctx.device.swipe(threadX, Math.round(height * 0.2), Math.round(height * 0.45));
    yield* waitForStill(ctx);
    const afterDrag = yield* ctx.device.state;
    const keyboard = {
      atEndWithKeyboard,
      keyboardDismissed: !afterDrag.composer.keyboard,
      afterDragFromEndPx: afterDrag.feed?.fromEnd ?? null,
    };
    yield* ctx.device.press('label="Scroll to end"');
    yield* waitForStill(ctx);
    const scrolledToEnd = (yield* ctx.device.state).feed?.atEnd === true;
    yield* ctx.device.press('label="Send"');
    if (!(yield* ctx.env.delivered(ctx.fixtures.longThread, text)))
      return { ...keyboard, scrolledToEnd, serverMessages: 0 } satisfies Metrics;
    const projection = yield* ctx.env.settled(ctx.fixtures.longThread);
    return {
      ...keyboard,
      scrolledToEnd,
      serverMessages: countUserText(projection, text),
    } satisfies Metrics;
  }, failure),

  backgroundFinish: Effect.fn("scenario.backgroundFinish")(function* (ctx: ScenarioContext) {
    const key = `bg-${(yield* uuid).slice(0, 8)}`;
    const other = yield* ctx.env.launch("Background work", `Run the job. [[eval:hold:${key}]]`);
    yield* openThread(ctx, ctx.fixtures.longThread);
    const { height, threadX } = yield* geometry(ctx);
    for (let fling = 0; fling < 2; fling++)
      yield* ctx.device.swipe(threadX, Math.round(height * 0.4), Math.round(height * 0.7));
    yield* waitForStill(ctx);
    const recording = yield* recordFor(
      ctx,
      "feed",
      Effect.gen(function* () {
        yield* ctx.env.release(key);
        yield* ctx.env.settled(other);
        yield* Effect.sleep("2 seconds");
      }),
    );
    return { ...feedMotion(recording.feed) } satisfies Metrics;
  }, failure),

  draftThreadSwitch: Effect.fn("scenario.draftThreadSwitch")(function* (ctx: ScenarioContext) {
    const text = `Draft ${(yield* uuid).slice(0, 8)}`;
    const other = yield* freshThread(ctx);
    const streaming = yield* freshThread(ctx, "Write the long report. [[eval:stream:4000:25]]");
    yield* openThread(ctx, streaming);
    yield* typeInComposer(ctx, text);
    yield* openThread(ctx, other);
    yield* Effect.sleep("1 second");
    const onOther = yield* ctx.device.state;
    const otherText = yield* composerText(ctx);
    yield* openThread(ctx, streaming);
    yield* Effect.sleep("1 second");
    const back = yield* ctx.device.state;
    const backText = yield* composerText(ctx);
    yield* ctx.env.interruptAll();
    return {
      draftKept: back.composer.draft === text,
      editorShowsDraft: backText === text,
      leakedIntoOtherDraft: onOther.composer.draft !== "",
      leakedIntoOtherEditor: otherText.includes(text),
    } satisfies Metrics;
  }, failure),

  draftBackground: Effect.fn("scenario.draftBackground")(function* (ctx: ScenarioContext) {
    const text = `Draft ${(yield* uuid).slice(0, 8)}`;
    const threadId = yield* freshThread(ctx);
    yield* openThread(ctx, threadId);
    yield* typeInComposer(ctx, text);
    yield* ctx.device.home;
    yield* Effect.sleep("3 seconds");
    yield* ctx.device.run([
      "open",
      APP_ID,
      "--launch-url",
      `${SCHEME}://${threadPath(ctx, threadId)}`,
    ]);
    const back = yield* ctx.device.waitFor("the thread after foreground", (state) =>
      isThread(state, threadId),
    );
    return {
      draftKept: back.composer.draft === text,
      editorShowsDraft: (yield* composerText(ctx)) === text,
    } satisfies Metrics;
  }, failure),

  tapComposer: Effect.fn("scenario.tapComposer")(function* (ctx: ScenarioContext) {
    const threadId = yield* freshThread(ctx);
    yield* openThread(ctx, threadId);
    yield* pressComposer(ctx);
    yield* Effect.sleep("1500 millis");
    const after = yield* ctx.device.state;
    return {
      stayedOnThread: isThread(after, threadId),
      editorFocused:
        after.composer.editors.some((editor) => editor.expanded) && after.composer.keyboard,
    } satisfies Metrics;
  }, failure),

  skillPick: Effect.fn("scenario.skillPick")(function* (ctx: ScenarioContext) {
    yield* openThread(ctx, yield* freshThread(ctx));
    yield* typeInComposer(ctx, "/eval");
    const composer = yield* composerNode(ctx);
    let item: AxNode | undefined;
    for (let attempt = 0; attempt < 10 && !item?.rect; attempt++) {
      yield* Effect.sleep("1 second");
      item = (yield* ctx.device.nodes).find(
        (node) =>
          node.rect !== undefined &&
          node.rect.y + node.rect.height <= composer.rect!.y &&
          node.label?.includes(", skill:eval-notes") === true,
      );
    }
    if (!item?.rect)
      return yield* new ScenarioFailure({ message: "The / menu did not list skill:eval-notes." });
    const { x, y } = ctx.device.center(item);
    yield* ctx.device.pressAt(x, y);
    yield* Effect.sleep("1500 millis");
    const after = yield* ctx.device.state;
    return {
      editorFocused:
        after.composer.editors.some((editor) => editor.expanded) && after.composer.keyboard,
    } satisfies Metrics;
  }, failure),

  failedSend: Effect.fn("scenario.failedSend")(function* (ctx: ScenarioContext) {
    const { threadId, lock } = yield* ctx.env.launchLockable("Locked thread");
    yield* openThread(ctx, threadId);
    const text = `Will fail ${(yield* uuid).slice(0, 8)}`;
    yield* typeInComposer(ctx, text);
    yield* lock;
    yield* Effect.sleep("2 seconds");
    const sendBlocked =
      (yield* ctx.device.nodes).find((node) => node.label === "Send")?.enabled === false;
    if (!sendBlocked) yield* ctx.device.press('label="Send"');
    const shown = sendBlocked
      ? false
      : (yield* ctx.device
          .waitFor("a composer error", (state) => state.composer.error !== null, 8_000)
          .pipe(Effect.option))._tag === "Some";
    return {
      sendBlocked,
      errorShown: shown,
      silentFailure: !sendBlocked && !shown,
    } satisfies Metrics;
  }, failure),

  readFailure: Effect.fn("scenario.readFailure")(function* (ctx: ScenarioContext) {
    const id = yield* ctx.env.launch("Failed turn", "Fail this turn. [[eval:fail]]");
    const projection = yield* ctx.env.settled(id);
    const before = yield* ctx.device.waitFor(
      "the failed row",
      (state) => state.threads[id] === "failed",
    );
    yield* openThread(ctx, id);
    const after = yield* ctx.device.waitFor(
      "the visited failure",
      (state) => state.threads[id] === "ready",
    );
    return {
      serverFailed: projection.runs.some((run) => run.status === "failed"),
      beforeVisit: before.threads[id] ?? null,
      afterVisit: after.threads[id] ?? null,
      failurePreserved: (yield* ctx.env.projection(id)).runs.some((run) => run.status === "failed"),
    } satisfies Metrics;
  }, failure),

  workingShelfFinish: Effect.fn("scenario.workingShelfFinish")(function* (ctx: ScenarioContext) {
    const key = `shelf-${(yield* uuid).slice(0, 8)}`;
    const threadId = yield* ctx.env.launch("Shelf work", `Run the job. [[eval:hold:${key}]]`);
    const working = yield* ctx.device.waitFor(
      "the thread to show as working",
      (state) => state.threads[threadId] === "working",
    );
    yield* ctx.env.release(key);
    yield* ctx.env.settled(threadId);
    yield* Effect.sleep("5 seconds");
    const after = yield* ctx.device.state;
    return {
      shelfShownWhileWorking: shelfCount(working) > 0,
      shelfCountAfter: shelfCount(after),
      appWorkingThreads: Object.values(after.threads).filter((status) => status === "working")
        .length,
      statusAfter: after.threads[threadId] ?? "missing",
    } satisfies Metrics;
  }, failure),

  pendingQuestion: Effect.fn("scenario.pendingQuestion")(function* (ctx: ScenarioContext) {
    const threadId = yield* ctx.env.launch("Question", `Ask me first. [[eval:question]]`);
    yield* ctx.env.waitForPendingInput(threadId);
    yield* Effect.sleep("2 seconds");
    const after = yield* ctx.device.state;
    yield* ctx.env.interruptAll();
    return {
      status: after.threads[threadId] ?? "missing",
      shelfCount: shelfCount(after),
    } satisfies Metrics;
  }, failure),

  subagentsRunning: Effect.fn("scenario.subagentsRunning")(function* (ctx: ScenarioContext) {
    const key = `sub-${(yield* uuid).slice(0, 8)}`;
    const threadId = yield* ctx.env.launch("Subagents", `Fan out. [[eval:subagents:${key}]]`);
    yield* ctx.env.waitForSubagents(threadId);
    yield* Effect.sleep("2 seconds");
    const home = yield* ctx.device.state;
    yield* openThread(ctx, threadId);
    yield* Effect.sleep("1500 millis");
    const thread = yield* ctx.device.state;
    yield* ctx.env.release(key);
    yield* ctx.env.settled(threadId);
    return {
      status: home.threads[threadId] ?? "missing",
      threadShowsStatus: thread.floatingStatus !== null,
    } satisfies Metrics;
  }, failure),

  openSubagentThread: Effect.fn("scenario.openSubagentThread")(function* (ctx: ScenarioContext) {
    const key = `child-${(yield* uuid).slice(0, 8)}`;
    const threadId = yield* ctx.env.launch("Parent", `Fan out. [[eval:subagents:${key}]]`);
    yield* ctx.env.waitForSubagents(threadId);
    yield* ctx.env.release(key);
    const projection = yield* ctx.env.settled(threadId);
    const child = projection.subagents.find(
      (subagent) => subagent.childThreadId !== null,
    )?.childThreadId;
    if (!child)
      return yield* new ScenarioFailure({ message: "The subagent made no child thread." });
    yield* openThread(ctx, child);
    const { height, threadX } = yield* geometry(ctx);
    const recording = yield* recordFor(
      ctx,
      "feed",
      Effect.gen(function* () {
        yield* ctx.device.swipe(threadX, Math.round(height * 0.7), Math.round(height * 0.3));
        yield* ctx.device.swipe(threadX, Math.round(height * 0.3), Math.round(height * 0.7));
      }),
    );
    return {
      movedPx: feedMotion(recording.feed).movedPx ?? 0,
      ...frameMetrics(recording),
    } satisfies Metrics;
  }, failure),

  pinFromLongPress: Effect.fn("scenario.pinFromLongPress")(function* (ctx: ScenarioContext) {
    const title = `Pin target ${(yield* uuid).slice(0, 6)}`;
    const target = yield* ctx.env.launch(title, "Hi. [[eval:reply]]");
    yield* ctx.env.settled(target);
    for (let attempt = 0; attempt < 2; attempt++) {
      yield* ctx.device.longPress(yield* waitForRow(ctx, title));
      yield* Effect.sleep("1 second");
      if ((yield* ctx.device.nodes).some((node) => node.label === "Pin")) break;
    }
    yield* ctx.device.press('label="Pin"');
    yield* Effect.sleep("2 seconds");
    const shell = yield* ctx.env.shell();
    const pinned = shell.threads
      .filter((thread) => thread.pinnedAt != null)
      .map((thread) => thread.id);
    for (const id of pinned) yield* ctx.env.unpin(id);
    return {
      targetPinned: pinned.includes(target),
      otherPinned: pinned.filter((id) => id !== target).length,
    } satisfies Metrics;
  }, failure),

  linkToNewThread: Effect.fn("scenario.linkToNewThread")(function* (ctx: ScenarioContext) {
    const threadId = yield* ctx.env.launch("Linked thread", "Hi. [[eval:reply]]");
    yield* ctx.device.open(threadPath(ctx, threadId));
    yield* Effect.sleep("4 seconds");
    const after = yield* ctx.device.state;
    return { opensTarget: isThread(after, threadId) } satisfies Metrics;
  }, failure),

  linkToArchivedThread: Effect.fn("scenario.linkToArchivedThread")(function* (
    ctx: ScenarioContext,
  ) {
    const threadId = yield* ctx.env.launch("Archived thread", "Hi. [[eval:reply]]");
    yield* ctx.env.settled(threadId);
    yield* ctx.env.archive(threadId);
    yield* Effect.sleep("1 second");
    yield* ctx.device.open(threadPath(ctx, threadId));
    yield* Effect.sleep("4 seconds");
    const after = yield* ctx.device.state;
    return { opensTarget: isThread(after, threadId) } satisfies Metrics;
  }, failure),

  openFromList: Effect.fn("scenario.openFromList")(function* (ctx: ScenarioContext) {
    const title = `Open me ${(yield* uuid).slice(0, 6)}`;
    const target = yield* ctx.env.launch(title, "Hi. [[eval:reply]]");
    yield* ctx.env.settled(target);
    yield* ctx.device.press(yield* waitForRow(ctx, title));
    const after = yield* ctx.device
      .waitFor("the tapped thread", (state) => isThread(state, target))
      .pipe(Effect.option);
    return { opensTarget: after._tag === "Some" } satisfies Metrics;
  }, failure),

  duoBackThenOpen: Effect.fn("scenario.duoBackThenOpen")(function* (ctx: ScenarioContext) {
    const tag = (yield* uuid).slice(0, 6);
    const firstTitle = `Duo first ${tag}`;
    const nextTitle = `Duo next ${tag}`;
    const first = yield* ctx.env.launch(firstTitle, "Hi. [[eval:reply]]");
    const next = yield* ctx.env.launch(nextTitle, "Hi. [[eval:reply]]");
    yield* ctx.env.settled(first);
    yield* ctx.env.settled(next);
    yield* ctx.device.press(yield* waitForRow(ctx, firstTitle));
    yield* ctx.device.waitFor("the first thread", (state) => isThread(state, first));
    yield* ctx.device.back;
    yield* ctx.device.waitFor("Home", (state) => state.route?.name === "Home");
    yield* ctx.device.run(["press", yield* waitForRow(ctx, nextTitle), "--settle"]);
    const after = yield* ctx.device
      .waitFor("the next thread", (state) => isThread(state, next))
      .pipe(Effect.option);
    return {
      opensTarget: after._tag === "Some" && after.value.deviceType === "duo-folded",
      titleOnScreen: visibleHeaderTitle(yield* ctx.device.nodes, nextTitle),
    } satisfies Metrics;
  }, failure),
} satisfies Record<string, Scenario>;

export type ScenarioName = keyof typeof SCENARIOS;

const waitForStill = Effect.fn("scenario.waitForStill")(function* (ctx: ScenarioContext) {
  let previous = -1;
  for (let attempt = 0; attempt < 20; attempt++) {
    const scroll = (yield* ctx.device.state).feed?.scroll ?? -1;
    if (scroll === previous) return;
    previous = scroll;
    yield* Effect.sleep("500 millis");
  }
});

function settledFromEnd(samples: ReadonlyArray<FeedSample>) {
  let worst = 0;
  for (let index = 1; index < samples.length; index++)
    if (samples[index]!.content === samples[index - 1]!.content)
      worst = Math.max(worst, samples[index]!.fromEnd ?? 0);
  return worst;
}

const waitForRow = Effect.fn("scenario.waitForRow")(function* (
  ctx: ScenarioContext,
  title: string,
) {
  const findRow = (nodes: ReadonlyArray<AxNode>) =>
    nodes.find((node) => node.ref && (node.label === title || node.label?.startsWith(`${title}, `)))
      ?.ref;
  for (let attempt = 0; attempt < 20; attempt++) {
    const nodes = yield* ctx.device.nodes;
    if (findRow(nodes)) {
      yield* ctx.device.run(["wait", "stable", "500", "10000"]);
      const ref = findRow(yield* ctx.device.nodes);
      if (ref) return `@${ref}`;
    }
    if (attempt === 4) yield* ctx.device.run(["scroll", "top"]).pipe(Effect.ignore);
    const shelf = nodes.find((node) => /^\d+ working threads?$/.test(node.label ?? ""));
    const collapsed = (yield* ctx.device.state).homeList?.some(
      (entry) => entry.type === "list-working-shelf" && entry.expanded === false,
    );
    if (attempt === 10 && collapsed && shelf?.label)
      yield* ctx.device.press(`label="${shelf.label}"`);
    yield* Effect.sleep("500 millis");
  }
  return yield* new ScenarioFailure({ message: `Row "${title}" never appeared on Home.` });
});

function shelfCount(state: ProbeState) {
  return state.homeList?.find((entry) => entry.type === "list-working-shelf")?.count ?? 0;
}
