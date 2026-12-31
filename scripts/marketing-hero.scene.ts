// Content of the marketing hero screenshot; `marketing-hero.ts` turns it into git repos and app
// state. The projects, pull request titles, and code are real and merged. The chats are invented:
// agents here review that work and never claim to have written it.

interface SceneProject {
  readonly title: string;
  /** GitHub repository, for a project whose pull request the shot opens. */
  readonly repository?: string;
  /** The project's own icon, as a path in this repository. */
  readonly icon: string;
}

interface SceneTurn {
  readonly prompt: string;
  readonly reply: string;
  readonly startedMinutesAgo: number;
  /** Shown as "Worked for …" above the reply. */
  readonly workedSeconds: number;
  /** The folded work log. A turn needs one entry to show its "Worked for …" row. */
  readonly commands: ReadonlyArray<string>;
  readonly images?: ReadonlyArray<string>;
}

interface SceneHeroThread {
  readonly id: string;
  readonly project: string;
  readonly title: string;
  readonly branch: string;
  /** Linked in a reply; the right panel shows it. */
  readonly pullRequest: number;
  readonly turns: ReadonlyArray<SceneTurn>;
}

export interface SceneSidebarThread {
  readonly project: string;
  readonly title: string;
  readonly minutesAgo: number;
  /** "running" counts toward the folded Working section; "approval" shows a shield on the row. */
  readonly live?: "running" | "approval";
}

export const SCENE_MODEL = { instanceId: "claudeAgent", model: "claude-opus-5-5" };

export const SCENE_PROJECTS: ReadonlyArray<SceneProject> = [
  { title: "react", repository: "react/react", icon: "scripts/marketing-hero-icons/react.png" },
  { title: "expo", icon: "scripts/marketing-hero-icons/expo.png" },
  { title: "codex", icon: "apps/marketing/public/harnesses/openai_dark.svg" },
  { title: "pi", icon: "scripts/marketing-hero-icons/pi.svg" },
  { title: "openclaw", icon: "scripts/marketing-hero-icons/openclaw.svg" },
  { title: "blood", icon: "scripts/marketing-hero-icons/blood.svg" },
];

/** https://github.com/react/react/pull/37262 (MIT) */
export const HERO_THREAD: SceneHeroThread = {
  id: "5b2f7c1e-8a4d-4c1b-9e3f-6d0a2b7c9e41",
  project: "react",
  title: "Fix onToggle not called on a hydrated dialog",
  branch: "pr-37262",
  pullRequest: 37262,
  turns: [
    {
      prompt:
        "Our image preview dialog opens, but onToggle never fires after hydration. Is that us or React?",
      reply:
        "It was React. `toggle` and `beforetoggle` do not bubble up to the root, so React has to listen on each `<dialog>` itself. It did that for dialogs rendered on the client, but not for hydrated ones.\n\nThis is already fixed in [#37262](https://github.com/react/react/pull/37262).",
      startedMinutesAgo: 14,
      workedSeconds: 96,
      images: [
        "assets/dev/blueprint-universal-1024.png",
        "assets/nightly/nightly-universal-1024.png",
        "assets/prod/black-universal-1024.png",
        "apps/marketing/public/og.jpg",
      ],
      commands: ['gh search prs --repo react/react "onToggle dialog"'],
    },
    {
      prompt:
        "Nice find. Check it out here, walk me through the fix, and tell me how it was tested.",
      reply:
        "The fix is two lines in `packages/react-dom-bindings/src/client/ReactDOMComponent.js`. Hydration now registers the two events it was missing.\n\nThe author tested it with:\n\n- A new test that hydrates a dialog and fires all four events\n- The same test on `main`, where `onToggle` and `onBeforeToggle` got 0 calls\n- 1,602 server integration tests\n- 223 streaming server tests\n\n`onCancel` and `onClose` already worked in both cases.",
      startedMinutesAgo: 5,
      workedSeconds: 41,
      commands: ["gh pr checkout 37262"],
    },
  ],
};

const pullRequestActor = (login: string) => ({
  login,
  name: null,
  avatarUrl: `scripts/marketing-hero-icons/avatars/${login}.png`,
});

/**
 * The hero thread's pull request, saved here because the live one can be edited by its author and
 * loses its checks after some months. Avatar paths are in this repository.
 */
export const HERO_PULL_REQUEST = {
  repository: "react/react",
  number: HERO_THREAD.pullRequest,
  title: "[DOM] Fix onToggle not called on a hydrated dialog",
  body: "## Summary\n\nFixes #37261.\n\n`toggle` and `beforetoggle` are in `nonDelegatedEvents`, so React only receives them through the per-element `listenToNonDelegatedEvent` call. #32479 added those calls for `dialog` to `setInitialProperties` but not to `hydrateProperties`, so a hydrated `<dialog>` never fires `onToggle` or `onBeforeToggle` while a client-rendered one does. `onCancel` and `onClose` work in both modes, and `details` and the `popover` attribute register the same events in both paths.\n\nThis adds the two missing registrations to the hydration path.\n\n## How did you test this change?\n\n- Added a test that hydrates a `<dialog>` with all four handlers and dispatches the four events. It fails on `main` (`onBeforeToggle` and `onToggle` receive 0 calls) and passes with this change.\n- `yarn test ReactDOMEventListener ReactDOMEventPropagation` (115 tests) — pass.\n- `yarn test ReactDOMEventListener --prod` (24 tests) — pass.\n- `yarn test ReactDOMServerIntegration` (1602 tests) — pass.\n- `yarn test ReactDOMFizzServer` (223 tests) — pass.\n- `yarn prettier`, `yarn linc`, `yarn flow dom-node` — clean.",
  author: pullRequestActor("SidiEyel"),
  additions: 39,
  deletions: 0,
  changedFiles: 2,
  headBranch: "hydrate-dialog-toggle-events",
  updatedDaysAgo: 4,
  successfulChecks: 247,
  labels: ["CLA Signed", "Resolution: Stale"],
  reviews: [
    {
      author: pullRequestActor("dianatofficial"),
      state: "COMMENTED",
      body: "Good refactor. Readability is much improved.",
    },
    { author: pullRequestActor("gaearon"), state: "APPROVED", body: "" },
  ],
};

/**
 * Active threads around the hero thread. The app lists the project with the latest activity first,
 * and that includes its running threads, which only show in the folded Working count.
 */
export const SIDEBAR_THREADS: ReadonlyArray<SceneSidebarThread> = [
  {
    project: "codex",
    title: "Restore Win32 key reporting based on the original input reader",
    minutesAgo: 3,
    live: "running",
  },
  {
    project: "codex",
    title: "Let Windows choose the microphone buffer size for voice capture",
    minutesAgo: 5 * 60,
  },
  {
    project: "pi",
    title: "Start the daemon, ssh and ssh-keygen without a console window on Windows",
    minutesAgo: 6 * 60,
  },
  {
    project: "pi",
    title: "Rank a model word followed by its version at that word in fuzzy search",
    minutesAgo: 12,
    live: "approval",
  },
  {
    project: "expo",
    title: "Don't report the DatePicker placeholder date before the selection is applied",
    minutesAgo: 26,
  },
  {
    project: "react",
    title: "Save the permanent key when reusing an optimistic list item",
    minutesAgo: 48,
  },
  {
    project: "blood",
    title: "Say why main can't build a default layer",
    minutesAgo: 70,
  },
  {
    project: "openclaw",
    title: "Keep an agent's corrections to a busy worker in the order they were sent",
    minutesAgo: 130,
  },
  {
    project: "expo",
    title: "Fix sitemap without a location origin",
    minutesAgo: 200,
  },
  {
    project: "openclaw",
    title: "Motion activity entries all report the query end as their end time",
    minutesAgo: 26 * 60,
  },
  {
    project: "pi",
    title: "Don't send when Enter confirms input method text",
    minutesAgo: 31 * 60,
  },
  {
    project: "blood",
    title: "Say break/continue can only be used inside a loop",
    minutesAgo: 4,
    live: "running",
  },
  {
    project: "openclaw",
    title: "Save a setting restored while Save is pending",
    minutesAgo: 2,
    live: "running",
  },
  {
    project: "react",
    title: "Fix Activity reveal not waiting for a re-rendered image",
    minutesAgo: 1,
    live: "running",
  },
  {
    project: "pi",
    title: "Queued message's Cancel puts it back in the composer",
    minutesAgo: 6,
    live: "running",
  },
  {
    project: "expo",
    title: "Make lock screen seek options optional",
    minutesAgo: 8,
    live: "running",
  },
];

/** Done threads only show up as the "Done" count below the active list. */
export const DONE_COUNT = 12;
