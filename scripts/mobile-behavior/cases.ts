import type { ProbeState } from "./device.ts";
import type { Check } from "./grade.ts";
import type { ScenarioName } from "./scenarios.ts";

interface MobileBehaviorCase {
  readonly id: string;
  readonly area: "scroll" | "jank" | "composer" | "status" | "wrong-thread";
  readonly kind: "bad" | "guard" | "control";
  readonly experience: string;
  readonly scenario: ScenarioName;
  readonly build?: "release";
  readonly deviceType?: ProbeState["deviceType"];
  readonly key: string;
  readonly checks: ReadonlyArray<Check>;
}

const smooth: ReadonlyArray<Check> = [
  { metric: "uiDroppedPct", max: 5 },
  { metric: "jsDroppedPct", max: 10 },
];

export const CASES: ReadonlyArray<MobileBehaviorCase> = [
  {
    id: "scroll-up-never-moves-backward",
    area: "scroll",
    kind: "guard",
    experience: "Flicking up a long thread, content jerks back down toward the latest message.",
    scenario: "scrollUpLongThread",
    build: "release",
    key: "backwardPx",
    checks: [
      { metric: "movedPx", min: 300 },
      { metric: "backwardPx", max: 24 },
    ],
  },
  {
    id: "scroll-up-never-teleports",
    area: "scroll",
    kind: "guard",
    experience: "Dragging up a little after scroll-to-end, the viewport jumps far away.",
    scenario: "scrollUpLongThread",
    build: "release",
    key: "largestStepPx",
    checks: [
      { metric: "movedPx", min: 300 },
      { metric: "teleports", equals: 0 },
    ],
  },
  {
    id: "scroll-up-loads-earlier-history",
    area: "scroll",
    kind: "guard",
    experience:
      "Scrolling up a long thread stops at its first page instead of loading earlier turns.",
    scenario: "scrollToEarlierHistory",
    build: "release",
    key: "earlierLoaded",
    checks: [{ metric: "earlierLoaded", equals: true }],
  },
  {
    id: "streaming-stays-at-latest",
    area: "scroll",
    kind: "bad",
    experience:
      "While a reply streams at the bottom, the thread jumps far above the latest message.",
    scenario: "streamInView",
    key: "settledFromEndPx",
    checks: [
      { metric: "samples", min: 2 },
      { metric: "settledFromEndPx", max: 64 },
      { metric: "followingAtEnd", equals: true },
    ],
  },
  {
    id: "send-in-long-thread-stays-at-end",
    area: "scroll",
    kind: "guard",
    experience:
      "Sending in a long thread, the timeline jumps far up instead of showing the new message.",
    scenario: "sendInLongThread",
    key: "maxFromEndPx",
    checks: [
      { metric: "maxFromEndPx", max: 1500 },
      { metric: "finalFromEndPx", max: 24 },
    ],
  },
  {
    id: "background-finish-keeps-scroll",
    area: "scroll",
    kind: "guard",
    experience: "Another thread finishing resets the open thread's scroll position.",
    scenario: "backgroundFinish",
    key: "largestStepPx",
    checks: [
      { metric: "samples", min: 2 },
      { metric: "largestStepPx", max: 4 },
    ],
  },
  {
    id: "jank-streaming-long-reply",
    area: "jank",
    kind: "bad",
    experience: "A long reply streaming into a long thread freezes or stutters the app.",
    scenario: "streamInView",
    build: "release",
    key: "jsDroppedPct",
    checks: smooth,
  },
  {
    id: "jank-scrolling-settled-thread",
    area: "jank",
    kind: "control",
    experience: "Scrolling a long settled thread drops frames.",
    scenario: "scrollUpLongThread",
    build: "release",
    key: "jsP99Ms",
    checks: [
      { metric: "movedPx", min: 300 },
      { metric: "jsDroppedPct", max: 10 },
    ],
  },
  {
    id: "jank-scrolling-subagent-thread",
    area: "jank",
    kind: "control",
    experience: "Scrolling a subagent's thread is far less smooth than its parent.",
    scenario: "openSubagentThread",
    build: "release",
    key: "jsP99Ms",
    checks: [
      { metric: "movedPx", min: 300 },
      { metric: "jsDroppedPct", max: 10 },
    ],
  },
  {
    id: "draft-survives-thread-switch",
    area: "composer",
    kind: "guard",
    experience: "A typed draft is gone after switching threads and coming back.",
    scenario: "draftThreadSwitch",
    key: "draftKept",
    checks: [
      { metric: "draftKept", equals: true },
      { metric: "editorShowsDraft", equals: true },
    ],
  },
  {
    id: "draft-never-leaks-to-other-thread",
    area: "composer",
    kind: "guard",
    experience: "Text typed in a streaming thread shows up in another thread's composer.",
    scenario: "draftThreadSwitch",
    key: "leakedIntoOtherEditor",
    checks: [
      { metric: "leakedIntoOtherDraft", equals: false },
      { metric: "leakedIntoOtherEditor", equals: false },
    ],
  },
  {
    id: "draft-survives-background",
    area: "composer",
    kind: "guard",
    experience: "A typed draft is gone after the app goes to the background and back.",
    scenario: "draftBackground",
    key: "draftKept",
    checks: [
      { metric: "draftKept", equals: true },
      { metric: "editorShowsDraft", equals: true },
    ],
  },
  {
    id: "composer-clears-after-send",
    area: "composer",
    kind: "guard",
    experience: "After sending, the message text stays in the composer.",
    scenario: "sendInLongThread",
    key: "editorCleared",
    checks: [
      { metric: "draftCleared", equals: true },
      { metric: "editorCleared", equals: true },
    ],
  },
  {
    id: "send-after-scroll-to-end",
    area: "composer",
    kind: "guard",
    experience: "After tapping Scroll to end, the next tap on Send does nothing.",
    scenario: "scrollToEndThenSend",
    key: "serverMessages",
    checks: [
      { metric: "atEndWithKeyboard", equals: true },
      { metric: "keyboardDismissed", equals: true },
      { metric: "afterDragFromEndPx", min: 1 },
      { metric: "scrolledToEnd", equals: true },
      { metric: "serverMessages", equals: 1 },
    ],
  },
  {
    id: "composer-tap-focuses-text",
    area: "composer",
    kind: "guard",
    experience: "Tapping the composer's text area opens the model picker instead of the keyboard.",
    scenario: "tapComposer",
    key: "editorFocused",
    checks: [
      { metric: "stayedOnThread", equals: true },
      { metric: "editorFocused", equals: true },
    ],
  },
  {
    id: "composer-keeps-focus-after-command-pick",
    area: "composer",
    kind: "guard",
    experience: "Picking a skill or command from the / menu closes the keyboard.",
    scenario: "skillPick",
    key: "editorFocused",
    checks: [{ metric: "editorFocused", equals: true }],
  },
  {
    id: "failed-send-is-never-silent",
    area: "composer",
    kind: "guard",
    experience: "A send the server will reject looks sent, with no error.",
    scenario: "failedSend",
    key: "sendBlocked",
    checks: [{ metric: "silentFailure", equals: false }],
  },
  {
    id: "working-shelf-clears-when-done",
    area: "status",
    kind: "bad",
    experience: "A finished thread stays in the Working shelf.",
    scenario: "workingShelfFinish",
    key: "shelfCountAfter",
    checks: [
      { metric: "shelfShownWhileWorking", equals: true },
      { metric: "shelfCountAfter", equals: 0 },
      { metric: "statusAfter", equals: "ready" },
    ],
  },
  {
    id: "pending-question-shows-input",
    area: "status",
    kind: "guard",
    experience: "A thread waiting on a question shows as Working instead of needing input.",
    scenario: "pendingQuestion",
    key: "status",
    checks: [
      { metric: "status", equals: "input" },
      { metric: "shelfCount", equals: 0 },
    ],
  },
  {
    id: "running-subagents-not-idle",
    area: "status",
    kind: "guard",
    experience: "A thread with subagents still running looks idle in the list and the thread.",
    scenario: "subagentsRunning",
    key: "status",
    checks: [
      { metric: "status", equals: "working" },
      { metric: "threadShowsStatus", equals: true },
    ],
  },
  {
    id: "long-press-pin-pins-that-row",
    area: "wrong-thread",
    kind: "guard",
    experience: "Pin from a row's long-press menu pins a different thread.",
    scenario: "pinFromLongPress",
    key: "targetPinned",
    checks: [
      { metric: "targetPinned", equals: true },
      { metric: "otherPinned", equals: 0 },
    ],
  },
  {
    id: "link-opens-new-thread",
    area: "wrong-thread",
    kind: "guard",
    experience: "A link to a just-created thread redirects to another thread.",
    scenario: "linkToNewThread",
    key: "opensTarget",
    checks: [{ metric: "opensTarget", equals: true }],
  },
  {
    id: "link-opens-archived-thread",
    area: "wrong-thread",
    kind: "guard",
    experience: "A link to an archived thread sends you Home.",
    scenario: "linkToArchivedThread",
    key: "opensTarget",
    checks: [{ metric: "opensTarget", equals: true }],
  },
  {
    id: "visited-failure-clears-row-status",
    area: "status",
    kind: "guard",
    experience:
      "Opening a failed turn clears its unread failure indicator while preserving the failed run.",
    scenario: "readFailure",
    key: "afterVisit",
    checks: [
      { metric: "serverFailed", equals: true },
      { metric: "beforeVisit", equals: "failed" },
      { metric: "afterVisit", equals: "ready" },
      { metric: "failurePreserved", equals: true },
    ],
  },
  {
    id: "folded-duo-back-opens-right-thread",
    area: "wrong-thread",
    kind: "guard",
    experience: "On a folded iPhone Duo, after going back, the next thread opens off screen.",
    scenario: "duoBackThenOpen",
    key: "titleOnScreen",
    deviceType: "duo-folded",
    checks: [
      { metric: "opensTarget", equals: true },
      { metric: "titleOnScreen", equals: true },
    ],
  },
  {
    id: "control-open-thread-from-list",
    area: "wrong-thread",
    kind: "control",
    experience: "Tapping a row opens that thread.",
    scenario: "openFromList",
    key: "opensTarget",
    checks: [{ metric: "opensTarget", equals: true }],
  },
  {
    id: "control-send-reaches-server",
    area: "composer",
    kind: "control",
    experience: "A message sent from the composer reaches the server once.",
    scenario: "sendInLongThread",
    key: "serverMessages",
    checks: [{ metric: "serverMessages", equals: 1 }],
  },
  {
    id: "control-streaming-reply-renders",
    area: "scroll",
    kind: "control",
    experience: "A streaming reply grows in the open thread.",
    scenario: "streamInView",
    key: "contentGrewPx",
    checks: [{ metric: "contentGrewPx", min: 500 }],
  },
];
