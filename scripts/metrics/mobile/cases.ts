// oxlint-disable effecttsgo/global-json-in-effect -- probe windows are wall-clock; the probe types its own JSON.

import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { AxNode, Device, ProbeState } from "../../mobile-behavior/device.ts";
import type { Session } from "../../mobile-behavior/session.ts";
import { stepOf, type PerfWindow, type Step } from "./report.ts";

class CaseFailure extends Schema.TaggedError<CaseFailure>()("CaseFailure", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface Fixtures {
  readonly short: { readonly id: ThreadId; readonly title: string };
  readonly long: { readonly id: ThreadId; readonly title: string };
  readonly sideChat: { readonly id: ThreadId; readonly title: string };
}

export interface CaseContext {
  readonly session: Session;
  readonly device: Device;
  readonly fixtures: Fixtures;
  readonly round: number;
  readonly platform: "ios" | "android";
  readonly visited: Set<string>;
}

const QUIET_MS = 1_000;

const AFTER_CONTENT_MS = 1_200;
const STEP_TIMEOUT_MS = 15_000;

const Peek = Schema.fromJsonString(
  Schema.Struct({
    now: Schema.Number,
    last: Schema.Number,
    inputs: Schema.Number,
    content: Schema.Array(Schema.String),
  }),
);
const decodePeek = Schema.decodeUnknownEffect(Peek);

const measure = Effect.fn("metrics.measure")(function* (
  ctx: CaseContext,
  step: Pick<Step, "case" | "step" | "visit">,
  act: Effect.Effect<unknown, { readonly message: string }>,
  options: { readonly thread?: string } = {},
) {
  const { device } = ctx;
  const thread = options.thread ? `${ctx.session.env.environmentId}:${options.thread}` : null;
  yield* device.evaluate("__supatermBehavior.perfStart()");
  const acted = yield* Effect.result(act);
  const deadline = (yield* Clock.currentTimeMillis) + STEP_TIMEOUT_MS;
  let contentSince: number | null = null;
  while (acted._tag === "Success" && (yield* Clock.currentTimeMillis) < deadline) {
    const peek = yield* device.evaluate("__supatermBehavior.perfPeek()").pipe(
      Effect.flatMap((value) => decodePeek(value)),
      Effect.orElseSucceed(() => null),
    );
    if (peek) {
      const shown = !thread || peek.content.includes(thread);
      if (shown && options.thread) contentSince ??= peek.now;
      const quiet = peek.inputs > 0 && peek.now - peek.last > QUIET_MS;
      if (shown && (quiet || (contentSince !== null && peek.now - contentSince > AFTER_CONTENT_MS)))
        break;
    }
    yield* Effect.sleep("250 millis");
  }
  const window = JSON.parse(
    String(yield* device.evaluate("__supatermBehavior.perfStop()")),
  ) as PerfWindow;
  if (acted._tag === "Failure")
    return yield* new CaseFailure({
      message: `${step.case} ${step.step}: ${acted.failure.message}`,
    });
  const measured = stepOf(window, { ...step, round: ctx.round }, thread);
  if (
    !window.inputs.length ||
    (options.thread && measured.contentMs === null) ||
    (step.case === "type" && !window.keys.length)
  )
    return yield* new CaseFailure({
      message: `${step.case} ${step.step}: missing input or content timing.`,
    });
  return measured;
});

const isThread = (state: ProbeState, threadId: string) =>
  state.route?.name === "Thread" && state.route.params.threadId === threadId;

const toHome = Effect.fn("metrics.toHome")(function* (ctx: CaseContext) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const state = yield* ctx.device.state;
    if (state.route?.name === "Home") break;
    yield* ctx.device.back.pipe(Effect.ignore);
    yield* Effect.sleep("800 millis");
  }
  const home = yield* ctx.device.waitFor("Home", (state) => state.route?.name === "Home", 5_000);
  if (!home.homeList) yield* ctx.device.press('label="Threads"');
});

const findNode = Effect.fn("metrics.findNode")(function* (
  ctx: CaseContext,
  description: string,
  match: (label: string) => boolean,
) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const node = (yield* ctx.device.nodes).find(
      (entry) => entry.label !== undefined && entry.kind !== "scroll-area" && match(entry.label),
    ) as (AxNode & { readonly ref?: string }) | undefined;
    if (node?.ref) return `@${node.ref}`;
    if (node?.label) return `label="${node.label}"`;
    yield* Effect.sleep("500 millis");
  }
  return yield* new CaseFailure({ message: `No ${description} on screen.` });
});

const pressSwitcher = Effect.fn("metrics.pressSwitcher")(function* (
  ctx: CaseContext,
  label: string,
) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const node = (yield* ctx.device.nodes).find((entry) => entry.label === label && entry.rect);
    if (node) {
      const { x, y } = ctx.device.center(node);
      return yield* ctx.device.pressAt(x, y);
    }
    yield* Effect.sleep("500 millis");
  }
  return yield* new CaseFailure({ message: `No "${label}" on screen.` });
});

const isRow = (label: string | undefined, title: string) =>
  label === title || label?.startsWith(`${title}, `) === true;

const waitForRow = Effect.fn("metrics.waitForRow")(function* (ctx: CaseContext, title: string) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const nodes = yield* ctx.device.nodes;
    const row = nodes.find((node) => isRow(node.label, title)) as
      | (AxNode & { readonly ref?: string })
      | undefined;
    if (row?.ref) return `@${row.ref}`;
    if (row?.label) return `label="${row.label}"`;
    const shelf = nodes.find((node) => /^\d+ working threads?$/.test(node.label ?? ""));
    if (shelf?.label && attempt % 4 === 1) yield* ctx.device.press(`label="${shelf.label}"`);
    yield* Effect.sleep("500 millis");
  }
  return yield* new CaseFailure({ message: `Row "${title}" never appeared on Home.` });
});

const openFromHome = Effect.fn("metrics.openFromHome")(function* (
  ctx: CaseContext,
  name: string,
  thread: { readonly id: ThreadId; readonly title: string },
) {
  yield* toHome(ctx);
  const row = yield* waitForRow(ctx, thread.title);
  const visit = ctx.visited.has(thread.id) ? "revisit" : "first";
  ctx.visited.add(thread.id);
  const step = yield* measure(ctx, { case: name, step: "open", visit }, ctx.device.press(row), {
    thread: thread.id,
  });
  yield* ctx.device.waitFor("the tapped thread", (state) => isThread(state, thread.id), 10_000);
  return step;
});

const switchTo = (name: "short" | "long") =>
  Effect.fn(`metrics.switch.${name}`)(function* (ctx: CaseContext) {
    return [yield* openFromHome(ctx, `switch-${name}`, ctx.fixtures[name])];
  });

const openThread = Effect.fn("metrics.openThread")(function* (
  ctx: CaseContext,
  thread: Fixtures[keyof Fixtures],
) {
  yield* toHome(ctx);
  yield* ctx.device.press(yield* waitForRow(ctx, thread.title));
  ctx.visited.add(thread.id);
  yield* ctx.device.waitFor(
    "the thread's feed",
    (state) => isThread(state, thread.id) && state.feed?.ready === true,
    20_000,
  );
  yield* Effect.sleep("1 second");
});

/** Android's Material tabs use the short label. */
const pullsTab = (ctx: CaseContext) => (ctx.platform === "android" ? "Pulls" : "Pull requests");

const BESIDE_STREAM_MS = 8_000;

const TYPED = "check the helpers";
export const SCROLL_HOME_THREAD_COUNT = 60;

type CaseRun = (
  ctx: CaseContext,
) => Effect.Effect<ReadonlyArray<Step>, { readonly message: string }, SecureRandom.SecureRandom>;

const StartupSample = Schema.fromJsonString(
  Schema.Struct({
    probeLoadedAt: Schema.Number,
    sources: Schema.optional(Schema.Array(Schema.Tuple([Schema.String, Schema.Number]))),
    marks: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        at: Schema.Number,
        modules: Schema.NullOr(Schema.Number),
      }),
    ),
  }),
);
const decodeStartupSample = Schema.decodeUnknownEffect(StartupSample);

const startupStep = (round: number, step: string, ms: number, modules: number | null): Step => ({
  case: "startup",
  step,
  visit: "step",
  round,
  contentMs: Math.round(ms),
  settledMs: null,
  commits: 0,
  commitMs: 0,
  jsDroppedPct: null,
  jsMaxFrameMs: null,
  uiDroppedPct: null,
  uiMaxFrameMs: null,
  keyP50Ms: null,
  keyP90Ms: null,
  startupModules: modules,
});

const NativeFrameSample = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({
      metrics: Schema.Struct({
        fps: Schema.Struct({
          available: Schema.Literal(true),
          droppedFramePercent: Schema.Number,
          totalFrameCount: Schema.Number,
        }),
      }),
    }),
  }),
);
const decodeNativeFrameSample = Schema.decodeEffect(NativeFrameSample);

const scrollHome = (name: "scroll-home" | "fling-home") =>
  Effect.fn(`metrics.${name}`)(function* (ctx: CaseContext) {
    yield* toHome(ctx);
    yield* ctx.device.waitFor(
      "the populated chat list",
      (state) =>
        (state.homeList?.filter((item) => item.type === "list-thread").length ?? 0) >=
        SCROLL_HOME_THREAD_COUNT,
      15_000,
    );
    const nodes = yield* ctx.device.nodes;
    const viewport =
      ctx.platform === "android"
        ? nodes.reduce<AxNode["rect"]>(
            (largest, { rect }) =>
              rect && (!largest || rect.width * rect.height > largest.width * largest.height)
                ? rect
                : largest,
            undefined,
          )
        : nodes[0]?.rect;
    if (!viewport)
      return yield* new CaseFailure({ message: "Could not locate the inbox viewport." });
    const root = viewport;
    const x = Math.round(root.x + root.width / 2);
    const top = Math.round(root.y + root.height * 0.3);
    const bottom = Math.round(root.y + root.height * 0.8);
    const scroll = Effect.fn("metrics.scrollHome.drag")(function* (from: number, to: number) {
      if (name === "fling-home") {
        yield* ctx.device.run([
          "swipe",
          String(x),
          String(from),
          String(x),
          String(to),
          "--count",
          "4",
          "--pause-ms",
          "300",
        ]);
        return;
      }
      for (let index = 0; index < 4; index++) yield* ctx.device.swipe(x, from, to);
    });
    const measureNativeFrames = name === "fling-home" && ctx.platform === "android";
    const readNativeFrames = ctx.device.run(["perf", "frames", "--json"]);
    if (measureNativeFrames) yield* readNativeFrames;
    const step = yield* measure(
      ctx,
      { case: name, step: "drag-down", visit: "step" },
      scroll(bottom, top),
    );
    const nativeFrames = measureNativeFrames
      ? (yield* readNativeFrames.pipe(
          Effect.flatMap(decodeNativeFrameSample),
          Effect.mapError(
            (cause) =>
              new CaseFailure({ message: "Android native frame metrics were unavailable.", cause }),
          ),
        )).data.metrics.fps
      : undefined;
    if (nativeFrames?.totalFrameCount === 0)
      return yield* new CaseFailure({
        message: "Android recorded no rendered frames for the fling.",
      });
    if (name === "fling-home") {
      const firstInboxRow = (entries: ReadonlyArray<AxNode>) =>
        entries
          .find(
            ({ label, rect }) =>
              label?.startsWith("Bench inbox thread ") &&
              rect !== undefined &&
              rect.x < root.x + root.width &&
              rect.x + rect.width > root.x &&
              rect.y < root.y + root.height &&
              rect.y + rect.height > root.y,
          )
          ?.label?.split(",")[0];
      const before = firstInboxRow(nodes);
      const after = firstInboxRow(yield* ctx.device.nodes);
      if (!before || !after || before === after)
        return yield* new CaseFailure({
          message: "The fling did not advance the visible inbox rows.",
        });
    }
    yield* scroll(top, bottom);
    return [
      nativeFrames
        ? {
            ...step,
            nativeDroppedPct: nativeFrames.droppedFramePercent,
            nativeFrameCount: nativeFrames.totalFrameCount,
          }
        : step,
    ];
  });

export const CASES = {
  startup: Effect.fn("metrics.startup")(function* (ctx: CaseContext) {
    yield* ctx.session.reset;
    let lastError = "";
    const deadline = (yield* Clock.currentTimeMillis) + STEP_TIMEOUT_MS;
    while ((yield* Clock.currentTimeMillis) < deadline) {
      const sample = yield* ctx.device.evaluate("__supatermBehavior.startup()").pipe(
        Effect.flatMap((value) => decodeStartupSample(value)),
        Effect.tapError((error) => Effect.sync(() => (lastError = String(error)))),
        Effect.orElseSucceed(() => null),
      );
      const shown = (name: string) => sample?.marks.some((mark) => mark.name === name) === true;
      if (sample && shown("home-rows") && shown("splash-hidden")) {
        if (ctx.round === 1 && sample.sources)
          yield* Console.error(`[startup] modules by source: ${JSON.stringify(sample.sources)}`);
        return sample.marks.map((mark) =>
          startupStep(ctx.round, mark.name, mark.at - sample.probeLoadedAt, mark.modules),
        );
      }
      yield* Effect.sleep("250 millis");
    }
    return yield* new CaseFailure({
      message: `startup: Home rows or the splash hide never came. ${lastError}`,
    });
  }),

  "switch-short": switchTo("short"),
  "switch-long": switchTo("long"),

  "switch-working": Effect.fn("metrics.switch.working")(function* (ctx: CaseContext) {
    const title = `Bench working ${ctx.round}`;
    const id = yield* ctx.session.env.launch(title, "Write the report. [[eval:stream:3000:120]]");
    const thread = { id, title };
    return yield* Effect.gen(function* () {
      yield* ctx.device.waitFor(
        "the scripted reply to start",
        (state) => state.threads[id] === "working",
      );
      return [
        yield* openFromHome(ctx, "switch-working", thread),
        yield* openFromHome(ctx, "switch-working", thread),
      ];
    }).pipe(Effect.ensuring(ctx.session.env.interruptAll().pipe(Effect.ignore)));
  }),

  "thread-row-settings": Effect.fn("metrics.threadRowSettings")(function* (ctx: CaseContext) {
    yield* toHome(ctx);
    yield* ctx.device.open("settings");
    yield* ctx.device.waitFor(
      "Settings",
      (state) => state.route?.name === "Settings" || state.route?.columns === true,
    );
    const row = yield* findNode(ctx, "Thread rows setting", (label) => label === "Thread rows");
    const step = yield* measure(
      ctx,
      { case: "thread-row-settings", step: "preview", visit: "step" },
      ctx.device.press(row),
    );
    yield* ctx.device.waitFor("Thread rows", (state) => state.route?.name === "SettingsThreadRows");
    yield* findNode(ctx, "thread row preview", (label) => label.includes("Sample threads"));
    yield* ctx.device.open("");
    return [step];
  }),

  tabs: Effect.fn("metrics.tabs")(function* (ctx: CaseContext) {
    yield* toHome(ctx);
    return yield* Effect.forEach(
      [
        ["pulls", pullsTab(ctx)],
        ["usage", "Usage"],
        ["threads", "Threads"],
      ] as const,
      ([step, label]) =>
        measure(
          ctx,
          { case: "tabs", step, visit: "step" },
          ctx.device.press(`role=button label="${label}"`),
        ),
    );
  }),

  "pull-request": Effect.fn("metrics.pullRequest")(function* (ctx: CaseContext) {
    yield* toHome(ctx);
    const steps: Step[] = [];
    steps.push(
      yield* measure(
        ctx,
        { case: "pull-request", step: "list", visit: "step" },
        ctx.device.press(`role=button label="${pullsTab(ctx)}"`),
      ),
    );
    const row = yield* findNode(ctx, "pull request row", (label) =>
      label.includes("Bench change 1"),
    );
    steps.push(
      yield* measure(
        ctx,
        { case: "pull-request", step: "details", visit: "step" },
        ctx.device.press(row),
      ),
    );
    yield* ctx.device.back;
    yield* Effect.sleep("800 millis");
    yield* ctx.device.press('role=button label="Threads"');
    return steps;
  }),

  issues: Effect.fn("metrics.issues")(function* (ctx: CaseContext) {
    yield* toHome(ctx);
    yield* ctx.device.press(`role=button label="${pullsTab(ctx)}"`);
    yield* pressSwitcher(ctx, "Pull requests, switch list");
    const target = yield* findNode(ctx, "Issues menu item", (label) => label === "Issues");
    const step = yield* measure(
      ctx,
      { case: "issues", step: "list", visit: "step" },
      ctx.device.press(target),
    );
    yield* pressSwitcher(ctx, "Issues, switch list");
    yield* ctx.device.press(
      yield* findNode(ctx, "Pull requests menu item", (label) => label === "Pull requests"),
    );
    return [step];
  }),

  diff: Effect.fn("metrics.diff")(function* (ctx: CaseContext) {
    yield* openThread(ctx, ctx.fixtures.short);
    const git = yield* findNode(ctx, "Git controls menu", (label) => label === "Git controls");
    yield* ctx.device.press(git);
    const review = yield* findNode(ctx, "Review changes item", (label) =>
      label.startsWith("Review changes"),
    );
    const step = yield* measure(
      ctx,
      { case: "diff", step: "review", visit: "step" },
      ctx.device.press(review),
    );
    yield* ctx.device.back.pipe(Effect.ignore);
    return [step];
  }),

  "side-chat": Effect.fn("metrics.sideChat")(function* (ctx: CaseContext) {
    yield* openThread(ctx, ctx.fixtures.short);
    const chat = ctx.fixtures.sideChat;
    const visit = ctx.visited.has(chat.id) ? "revisit" : "first";
    ctx.visited.add(chat.id);
    const step = yield* measure(
      ctx,
      { case: "side-chat", step: "open", visit },
      ctx.device.press(
        yield* findNode(ctx, "side chat chip", (label) =>
          label.startsWith(`Open side chat ${chat.title}`),
        ),
      ),
      { thread: chat.id },
    );
    return [step];
  }),

  type: Effect.fn("metrics.type")(function* (ctx: CaseContext) {
    yield* openThread(ctx, ctx.fixtures.short);
    const editor = (yield* ctx.device.nodes).find(
      (node) => node.kind === "text-view" && node.editable === true,
    );
    if (!editor?.rect) return yield* new CaseFailure({ message: "No composer on screen." });
    const { x, y } = ctx.device.center(editor);
    yield* ctx.device.pressAt(x, y);
    yield* ctx.device.waitFor("the keyboard", (state) => state.composer.keyboard, 10_000);
    yield* Effect.sleep("1 second");
    const step = yield* measure(
      ctx,
      { case: "type", step: "keys", visit: "step" },
      ctx.device.type(TYPED),
    );
    yield* ctx.device.run(["fill", String(x), String(y), ""]).pipe(Effect.ignore);
    yield* ctx.device.run(["keyboard", "dismiss"]).pipe(Effect.ignore);
    return [step];
  }),

  "scroll-long": Effect.fn("metrics.scrollLong")(function* (ctx: CaseContext) {
    yield* openThread(ctx, ctx.fixtures.long);
    const root = (yield* ctx.device.nodes)[0]?.rect ?? { x: 0, y: 0, width: 400, height: 870 };
    const x = Math.round(root.width / 2);
    const drag = Effect.gen(function* () {
      for (let swipe = 0; swipe < 4; swipe++)
        yield* ctx.device.swipe(x, Math.round(root.height * 0.3), Math.round(root.height * 0.8));
    });
    return [yield* measure(ctx, { case: "scroll-long", step: "drag-up", visit: "step" }, drag)];
  }),

  // What a thread streaming elsewhere costs the screen in front, which nobody touches.
  "beside-stream": Effect.fn("metrics.besideStream")(function* (ctx: CaseContext) {
    const { device, session } = ctx;
    const id = yield* session.env.launch(
      `Bench beside ${ctx.round}`,
      "Write the report. [[eval:stream:3000:120]]",
    );
    const watch = Effect.fn("metrics.besideStream.watch")(function* (step: string) {
      yield* Effect.sleep("3 seconds");
      yield* device.waitFor("the scripted reply", (state) => state.threads[id] === "working");
      yield* device.evaluate("__supatermBehavior.perfStart()");
      yield* Effect.sleep(BESIDE_STREAM_MS);
      const window = JSON.parse(
        String(yield* device.evaluate("__supatermBehavior.perfStop()")),
      ) as PerfWindow;
      if ((yield* device.state).threads[id] !== "working")
        return yield* new CaseFailure({ message: `The reply ended while ${step} was watched.` });
      return stepOf(window, { case: "beside-stream", step, visit: "step", round: ctx.round }, null);
    });
    return yield* Effect.gen(function* () {
      const steps: Step[] = [];
      yield* toHome(ctx);
      steps.push(yield* watch("home"));
      yield* device.press(`role=button label="${pullsTab(ctx)}"`);
      steps.push(yield* watch("pulls"));
      yield* device.press('role=button label="Usage"');
      steps.push(yield* watch("usage"));
      yield* device.press('role=button label="Threads"');
      yield* openThread(ctx, ctx.fixtures.short);
      steps.push(yield* watch("other-thread"));
      yield* toHome(ctx);
      yield* device.open("new");
      yield* device.press(
        yield* findNode(ctx, "project to start in", (label) => label.startsWith("acme-app")),
      );
      yield* device.waitFor("a new draft", (state) => state.route?.name === "Thread", 10_000);
      steps.push(yield* watch("new-task"));
      yield* toHome(ctx);
      yield* device.press(yield* waitForRow(ctx, `Bench beside ${ctx.round}`));
      yield* device.waitFor("the streaming thread", (state) => isThread(state, id), 10_000);
      steps.push(yield* watch("streaming-thread"));
      yield* toHome(ctx);
      return steps;
    }).pipe(Effect.ensuring(session.env.interruptAll().pipe(Effect.ignore)));
  }),

  "scroll-home": scrollHome("scroll-home"),
  "fling-home": scrollHome("fling-home"),
} satisfies Record<string, CaseRun>;

export type CaseName = keyof typeof CASES;
export const CASE_NAMES = Object.keys(CASES) as ReadonlyArray<CaseName>;
