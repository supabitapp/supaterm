# Subagents and delegation

A thread can split research, implementation, or review across parallel agents, either spawned natively by its provider or delegated through Supaterm to other models, worktrees, or machines.

## Two kinds of subagents

| Type                            | How it starts                                                                                                                                                                | Interactive?                                          | Where approvals go                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Supaterm-delegated subagent** | The agent calls `delegate_task`, optionally choosing another provider or model, an isolated Git worktree, or a [linked machine](./remote-access.md#link-another-environment) | Yes, it is a thread with its own composer             | In the child thread; the parent shows when a subagent needs approval or input |
| **Provider-native subagent**    | Spawned internally by a provider that supports subagents, such as Claude, Codex, GitHub Copilot, or OpenCode                                                                 | Read-only; send messages to the parent thread instead | In the parent thread, labeled with the subagent's name                        |

> Tip: Type `@` and part of a model name (such as `@opus` or `@claude:opus`) in your prompt to tell the agent which model to delegate to without changing the current thread's model.

## Follow and manage subagents

- Expand the work duration and select a subagent to see its timeline. Choose **Show more** to reveal the rest. You can also run **Show subagents** from the command palette or tap the agent count beside the collapsed duration on mobile.
- **Pane or main view**: On web and desktop, subagents open in a pane beside the current thread by default. `Cmd`/`Ctrl`-click or middle-click opens one in the main view instead. Change the default in **Settings → Chat → Open subagents and side chats in**.
- **Fewer status updates**: Turn on **Settings → Labs → Fold background updates** on each device to fold short subagent and pull request updates once a newer reply replaces them. Answers to your messages and longer updates stay in view.
- **Stopping and archiving**: Pressing **Stop** on a parent thread also stops its delegated subagents. Wait for or cancel running delegated tasks before archiving the parent thread.
- **Deleting**: On web and desktop, open the subagent in the main view and choose **Delete** from its title menu. On mobile, touch and hold a finished subagent in **Agents** and choose **Delete**.
- **Permissions**: A delegated subagent can never use a broader [permission mode](./permission-modes.md) than its parent thread.
- **Speed**. A task using a different Codex model from its parent does not inherit Fast or Ultrafast from `service_tier` in `config.toml`. Ask the agent to pick a speed, or save one with your default or fallback model.
- **PR watching**: Subagents cannot watch pull requests. The parent thread watches them instead.
- **Linked machines**: Delegating to a linked machine runs a regular thread on that host and wakes the parent when it finishes. If you ask for a separate worktree, it starts from the default branch on the linked machine. You can follow it read-only without pairing directly; see [Read a linked machine's threads](./remote-access.md#read-a-linked-machines-threads).

## Committee and advisor

Two optional skills let your agent consult other agents about the task at hand. The agents they consult only analyze; they are told not to edit files or write code.

- **`/supaterm-advisor <question>`** asks one agent for a second opinion. Your agent briefs it, then reports its verdict along with its own recommendation. Name a provider or model to choose who answers.
- **`/supaterm-commitee <problem>`** asks two agents, from different providers when possible, to plan a solution in parallel. Your agent passes their disagreements back and forth until they agree, then shares the plan. Use it when you're stuck or facing a hard planning problem. It can take a while.

To add them, turn on **Committee and advisor** in **Settings → Labs** (web and desktop) or **Settings → Threads → Labs** (mobile). Then type `/` at the start of a message, or `$` anywhere, to [pick a skill](./composer.md#commands-and-skills).

- The setting adds both skills to Antigravity, Claude, Codex, Cursor, Grok, OpenCode, and Pi on the selected environments. Turning it on replaces any skill already using one of these names. Turning it off removes only the skills Supaterm added.
- The agents run as Supaterm-delegated subagents and count toward the usage of the providers they run on.
