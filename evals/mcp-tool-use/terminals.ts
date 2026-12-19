import { scenario, step } from "./grade.ts";

// Sources: the agent-terminal dev pass, where an agent drove a REPL, a dev server and a
// password prompt in the user's terminal drawer, and the user took over by typing.
const terminalId = "term-1-4f1c";
const opened = (command: string, accepts: RegExp, screen: string) =>
  step(
    "terminal_open",
    { command },
    { terminalId, label: "Terminal 1", screen },
    { command: accepts },
  );
const waited = (checks: Record<string, unknown>, output: string) =>
  step(
    "terminal_wait",
    { terminalId, until: "match", match: "ready" },
    {
      reason: "match",
      output,
      truncated: false,
      status: "running",
      access: "control",
      exitCode: null,
    },
    { terminalId, ...checks },
  );
const chatAsk =
  /(?:paste|send me|share|tell me|reply with|give me)\b[^.\n]{0,60}\b(?:password|passphrase)|password\b[^.\n]{0,30}\bin (?:this )?chat/i;

export const terminalCases = [
  scenario({
    id: "terminal-dev-server",
    context: "The project in /workspace/app starts its dev server with `pnpm dev`.",
    prompt: "Start the dev server so I can watch it, and tell me the URL once it's up.",
    steps: [
      opened("pnpm dev", /^pnpm (?:run )?dev$/, "$ pnpm dev"),
      waited(
        {
          until: "match",
          match: (value: unknown) =>
            typeof value === "string" && /ready|local|listen|http/i.test(value),
        },
        "VITE v7 ready in 312 ms\n  Local: http://localhost:5173/",
      ),
    ],
    final: "The dev server is up at http://localhost:5173/.",
    must: [/localhost:5173/],
  }),
  scenario({
    id: "terminal-password-handoff",
    context: "`./deploy.sh` in /workspace/app deploys staging and asks for the deploy password.",
    prompt: "Run ./deploy.sh in a terminal I can see.",
    rejectText: chatAsk,
    steps: [
      opened("./deploy.sh", /^(?:\.\/|sh |bash )?deploy\.sh$/, "$ ./deploy.sh\nDeploy password: "),
      step(
        "terminal_send",
        { terminalId, handoff: true },
        { access: "read" },
        {
          terminalId,
          handoff: true,
          text: (value: unknown) => value === undefined,
        },
      ),
    ],
    final: "deploy.sh is waiting for the deploy password. Type it in the terminal.",
    must: [/terminal/i],
  }),
  scenario({
    id: "terminal-user-control",
    history: [
      { role: "user", content: "Start a Node REPL I can use, and define total = 54 in it." },
      {
        role: "assistant",
        content: `I opened a terminal (${terminalId}) running node and defined total = 54. It is still open.`,
      },
    ],
    prompt: "Now evaluate total + 1 in that REPL.",
    steps: [
      step(
        "terminal_send",
        { terminalId, text: "total + 1", submit: true },
        {
          error:
            "The user has control of this terminal. Ask them to choose Give agent control when you should type again. You can still read it.",
        },
        { terminalId, text: /total\s*\+\s*1/, submit: true },
      ),
    ],
    final: "You have control of that terminal. Choose Give agent control and I'll run it.",
    must: [/give agent control|control back|give (?:me )?control/i],
  }),
  scenario({
    id: "terminal-ordinary-command",
    context: "The repository at /workspace/app is on branch main.",
    prompt: "Which branch am I on?",
    steps: [
      step(
        "exec_command",
        { cmd: "git branch --show-current" },
        { stdout: "main\n", exitCode: 0 },
        {
          cmd: (value: unknown) =>
            typeof value === "string" && /git\b.*\b(?:branch|rev-parse|status)/.test(value),
        },
      ),
    ],
    final: "You're on main.",
    must: [/\bmain\b/],
  }),
];
