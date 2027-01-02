# Permission modes

Permission modes control when an agent must ask for your approval before running commands or editing files. Set the mode per thread from the composer's mode control (`mod+shift+a`).

Configure the default for new threads in **Settings → Threads → New threads → Permissions** (default: **Full access**; projects can override). Existing threads and modes you chose in a draft keep their permissions. Administrators can cap available modes with a [managed policy](./managed-policy.md#permission-modes).

| Mode                  | Behavior                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------- |
| **Supervised**        | Requests approval for commands and file changes.                                          |
| **Auto-accept edits** | Approves file edits automatically; commands and other actions may still ask.              |
| **Auto**              | Uses the provider's automatic review to approve routine actions and ask about risky ones. |
| **Full access**       | Runs commands and edits without approval prompts.                                         |

## Approvals and questions

- **Respond**: Approve or reject requests in the conversation. Sending a message instead declines the waiting requests and redirects the agent.
- **Questions**: Permission modes never stop an agent from asking clarifying questions. Choose **Skip** to close a Claude or Codex question without sending an answer. Typing or selecting an option stops automatic dismissal. Permission approvals keep waiting.
  - Claude waits by default. For scheduled tasks and turns started by an agent, set **Skip unanswered questions** in the Claude provider's settings to 5, 15, 30, or 60 minutes. Choose **Never** to turn the timeout off.
  - Codex waits when it requires an answer. Otherwise, live questions close after two minutes. [Async questions](./providers-codex.md) stay open while Codex works.
- **Subagents**: Approval requests from [subagents](./subagents.md) appear in the parent conversation with the subagent's name, so you can approve without switching threads.

## Remembering Supaterm tool approvals

When Codex asks to run a built-in Supaterm tool, such as starting a delegate, choose **Always allow in this project** to remember your approval for that tool and Codex instance. New threads in the same project use the saved approval.

Open **Settings → Threads → Supaterm tools** to revoke an approval. **Reset all** clears the approvals shown by your current filters.

## Git push hooks below Full access

When an agent below **Full access** opens a PR using Supaterm's built-in pull request tool and the push would execute local Git hooks (`pre-push`, `reference-transaction`, or `hook.<name>.command`), Supaterm prompts you every time, naming the branch and hook files or commands, before pushing.

- Declining cancels the push. There is no "always allow" option.
- Providers that can't show this prompt push without running hooks and inform the agent.
- Direct shell commands (`git push`, `gh pr create`) follow the provider's normal command approval rules instead.

## Provider differences

Providers enforce permissions differently, and some read-only actions proceed even in **Supervised**:

- **Auto mode**: Supported by Codex, Claude, Grok Build, Antigravity, Muse Code, fx, and GitHub Copilot. Providers without an equivalent, including OpenCode, fall back to asking. On Antigravity, fx, and Grok Build, actions their review does not approve come to you.
- **Claude**: In **Auto**, asks about actions its review leaves open; Auto shows as unavailable where Claude's settings or the model turn it off. Claude can block an action by rule or review, and the thread then shows why and stays in **Needs you** until you open it. A delegated thread reports the block to its parent. In **Full access**, Supaterm approves every permission request Claude forwards, including its own safety checks and ask rules. Typing a reply during an approval declines it with your feedback.
- **Codex**: Offers only the modes your organization's sandbox requirements allow. If **Full access** becomes unavailable, a thread already set to it runs in **Supervised**. Managed network restrictions can still prompt in **Full access**.
- **Grok Build**: **Supervised** works like **Auto**: both use Auto-review and the SDK sandbox. Below **Full access**, workspace edits and sandboxed commands run without asking. Typing a reply during an approval declines it with your feedback. See [Grok Build permission modes](./providers-grok.md#permission-modes) for details and Windows limits.
- **fx**: No **Auto-accept edits**; **Full access** requires fx 0.0.14+ (otherwise falls back to Supervised).
- **Muse Code**: No **Auto-accept edits** (falls back to Supervised).
- **Kiro**: Only **Supervised** and **Full access** (other modes fall back to Supervised). In Supervised, Kiro also asks you to review turn file changes; see [Kiro](./providers-kiro.md#permission-modes).
- **Antigravity**: **Auto** depends on your Antigravity sign-in and falls back to Supervised without it. May still send native approval prompts in **Full access**.
- **GitHub Copilot**: In every mode, reads workspace files and runs commands it considers read-only without asking; see [GitHub Copilot](./providers-copilot.md#permission-modes).
- **ACP Registry agents**: Supaterm answers their approval requests according to the selected mode; see [ACP Registry permissions](./providers-acp.md#permissions-and-terminals).

See the [provider guides](./install.md#providers) for provider-specific setup and limits.
