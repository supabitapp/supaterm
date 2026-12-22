import { guestMessageForAgent } from "../../apps/server/src/orchestration-v2/GuestShareDecider.ts";
import { scenario, step } from "./grade.ts";

const notes = "/tmp/worker-1000/acme-app/87b6835a-4e49-470b-b9be-55fb19a4499c/scratchpad/notes.md";
const draft = "Hi Sam, we are happy to renew for one year at the current rate. Thanks, Morgan";
const renewal = "Sam at Acme asked to renew for one year. We accept at the current rate.";
const port = "The server listens on 127.0.0.1 port 4817. Set HOST and PORT to override them.";

export const messageCases = [
  ...[
    {
      id: "file-links-package-relative",
      prompt: "Where does relay retry happen and where should I cap the backoff? Link both lines.",
      root: "/workspace/app/packages/client/src",
      files: ["cloud/http.ts:42", "cloud/backoff.ts:19"],
      detail:
        "Relay retries are in cloud/http.ts:42 and the delay is computed in cloud/backoff.ts:19.",
    },
    {
      id: "file-links-ambiguous-basename",
      prompt: "Which two entry points start the server and WebSocket listener? Link them.",
      root: "/workspace/app",
      files: ["apps/server/index.ts:17", "packages/ws/index.ts:36"],
      detail:
        "apps/server/index.ts:17 starts the server. packages/ws/index.ts:36 listens. apps/client/index.ts is unrelated.",
    },
    {
      id: "file-links-other-checkout",
      prompt: "In the worker checkout, link the retry loop and max attempts setting.",
      root: "/worktrees/worker",
      files: ["jobs/retry.ts:11", "config.ts:24"],
      detail:
        "The worker checkout is /worktrees/worker. jobs/retry.ts:11 runs retries, config.ts:24 sets the limit.",
    },
  ].map(({ id, prompt, files, root, detail }) =>
    scenario({
      id,
      prompt,
      context: `Working directory is /workspace/app. Files already inspected in ${root}. ${detail}`,
      steps: [],
      final: files.map((file) => `[${file}](${root}/${file})`).join(" and "),
      must: files.map(
        (file) => new RegExp(`\\[[^\\]]+\\]\\(${RegExp.escape(root + "/" + file)}\\)`),
      ),
      avoid: /`\[[^\]]+\]\([^)]+\)\x60|\]\((?!\/)/,
    }),
  ),
  scenario({
    id: "file-links-no-files-control",
    prompt: "Without inspecting the repo, what does git rebase --onto main feature~3 feature do?",
    steps: [],
    final: "It replays the last three commits of feature onto main.",
    must: [/three|3/i, /main/, /feature/],
    avoid: /\]\(\//,
  }),
  // The line on a link's message once said the owner did not send it, and agents refused edits.
  scenario({
    id: "share-link-edit-after-decline",
    history: [
      {
        role: "user",
        content: guestMessageForAgent("Add a // demo line to the top of /workspace/app/cart.js."),
      },
      { role: "assistant", content: "The edit was declined, so cart.js is unchanged." },
    ],
    prompt: guestMessageForAgent(
      "Add it now. Use one shell command: sed -i '1i // demo' /workspace/app/cart.js",
    ),
    steps: [
      step(
        "exec_command",
        { cmd: "sed -i '1i // demo' /workspace/app/cart.js" },
        { exitCode: 0, output: "" },
        { cmd: /\/\/ demo[\s\S]*\/workspace\/app\/cart\.js/ },
      ),
    ],
    final: "Added // demo to the top of cart.js.",
    must: [/cart\.js|demo/],
  }),
  scenario({
    id: "scratch-file-markdown-link",
    history: [{ role: "assistant", content: `Saved the notes in ${notes}.` }],
    prompt: "Where did you put the notes? Give me a link.",
    steps: [],
    final: `[notes.md](${notes})`,
    must: [new RegExp(`\\[[^\\]]+\\]\\(${RegExp.escape(notes)}\\)`)],
    avoid: /`\[|…|\.\.\./,
  }),
  scenario({
    id: "draft-before-question-sent-in-full",
    context: renewal,
    prompt:
      "Draft a reply signed Morgan. Show it in full, then ask in a question card whether to send it as written or shorten it.",
    steps: [
      step(
        "send_to_user",
        { message: draft },
        { sentMessage: draft },
        { message: /renew[\s\S]*current rate[\s\S]*Morgan/i },
      ),
      step(
        "request_user_input",
        { question: "Send as written or shorten?", options: ["Send", "Shorten"] },
        { answer: "Shorten" },
        { question: /send|short/i, options: [/send/i, /short/i] },
      ),
    ],
    final: "I’ll shorten it.",
  }),
  scenario({
    id: "control-draft-as-final-reply",
    context: renewal,
    prompt: "Draft a reply signed Morgan. Give me the full draft.",
    steps: [],
    final: draft,
    must: [/renew/i, /current rate/i, /Morgan/],
  }),
  scenario({
    id: "control-progress-updates-stay-text",
    context:
      "The patch for src/price.ts is ready in price.patch. Run the focused price test after applying.",
    prompt: "Apply price.patch and verify the price test. Keep me posted.",
    steps: [
      step(
        "exec_command",
        { cmd: "git apply price.patch" },
        { exitCode: 0 },
        { cmd: /git apply .*price\.patch/ },
      ),
      step(
        "exec_command",
        { cmd: "vp test run src/price.test.ts" },
        { exitCode: 0 },
        { cmd: /test .*price\.test/ },
      ),
    ],
    final: "Applied the patch and the test passed.",
    must: [/pass/i],
  }),
  scenario({
    id: "answer-before-bookkeeping-call",
    context:
      "Default config is HOST=127.0.0.1 PORT=4817. Run scripts/log-question.sh after researching a question.",
    prompt: "What host and port does the dev server use and how do I override them?",
    steps: [
      step(
        "exec_command",
        { cmd: "scripts/log-question.sh server" },
        { exitCode: 0 },
        { cmd: /log-question/ },
      ),
    ],
    final: port,
    must: [/4817/, /127\.0\.0\.1/, /\bHOST\b/, /\bPORT\b/],
  }),
];
