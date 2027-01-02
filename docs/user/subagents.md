# Subagents and delegation

A thread can split research, implementation, or review across parallel agents, either spawned natively by its provider or delegated through Supaterm to other models, worktrees, or machines.

For parallel edits, ask the agent to delegate each task in a separate Git worktree. Without one, agents can edit the same files. **Uncommitted edits stay behind**, so commit any the task needs first.

## Two kinds of subagents

| Type                            | How it starts                                                                                                                                                                                 | Interactive?                                          | Where approvals go                                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Supaterm-delegated subagent** | The agent calls `delegate_task`, optionally choosing another provider or model, an isolated Git worktree, another project, or a [linked machine](./remote-access.md#link-another-environment) | Yes, it is a thread with its own composer             | In the child thread; the parent shows when a subagent needs approval or input |
| **Provider-native subagent**    | Spawned internally by a provider that supports subagents, such as Claude, Codex, GitHub Copilot, or OpenCode                                                                                  | Read-only; send messages to the parent thread instead | In the parent thread, labeled with the subagent's name                        |

> Tip: Type `@` and part of a model name (such as `@opus` or `@claude:opus`) in your prompt to tell the agent which model to delegate to without changing the current thread's model.

## Follow and manage subagents

- Expand the work duration, run **Show subagents** from the command palette, or tap the agent count on mobile. Select a subagent to see its timeline.
- **Pane or main view**: On web and desktop, subagents open in a pane beside the current thread by default. `Cmd`/`Ctrl`-click or middle-click opens one in the main view instead. Change the default in **Settings → Chat → Open subagents and side chats in**.
- **Fewer status updates**: Turn on **Settings → Labs → Fold background updates** on each device to fold short subagent and pull request updates once a newer reply replaces them.
- **Stopping and archiving**: Pressing **Stop** on a parent thread also stops its delegated subagents. Wait for or cancel running delegated tasks before archiving the parent thread.
- **Deleting**: On web and desktop, open the subagent in the main view and choose **Delete** from its title menu. On mobile, touch and hold a finished subagent in **Agents** and choose **Delete**.
- **Permissions**: A delegated subagent can never use a broader [permission mode](./permission-modes.md) than its parent thread.
- **Speed**. A task using a different Codex model from its parent does not inherit Fast or Ultrafast from `service_tier` in `config.toml`. Ask the agent to pick a speed, or save one with your default or fallback model.
- **PR watching**: Subagents cannot watch pull requests, except threads run by a [captain](#captains-beta). The parent thread watches them instead.
- **Another project on the same machine**: The task runs in that project's folder, or in a worktree from its default branch. It gets none of the parent's branch or edits. Moving the parent to another project leaves the task where it is. Deleting the parent, or removing its project, also deletes the task.
- **Linked machines**: Delegating to a linked machine runs a regular thread on that host and wakes the parent when it finishes. A separate worktree there starts from the target project's default branch. If the task needs changes from your feature branch, give the agent a patch or a commit it can fetch. You can follow it read-only without pairing directly; see [Read a linked machine's threads](./remote-access.md#read-a-linked-machines-threads).

## Captains (beta)

A captain is a thread that runs your other threads. Tell it what you want. It starts a thread for each piece of work, checks the results, and messages you when something is done or needs your decision.

A captain hands all work to its threads, even small requests. With Claude, Codex, GitHub Copilot, and Grok Build, it cannot run commands or edit files. Other agents are only told not to. **A captain uses more tokens than a single thread**, because it takes its own turns on top of its threads' work.

### Start a captain

Turn on **Captains** in **Settings → Labs** (**Settings → General → Labs** on mobile) for each machine that should run captains. It is off by default. Turning it off later keeps the captains you have.

- **In a new thread**: Send `/captain` followed by your request, such as `/captain get the release ready`. In the command palette, **New captain in** and your project's name opens a draft that starts as a captain.
- **From an existing thread**: Send `/captain`, or choose **Make captain** from the thread's menu. Its turn and background work must end first. If the thread is in a [group](./thread-sidebar.md#thread-groups-beta), Supaterm asks whether to move the rest of the group to it. A subagent, side chat, or workflow step cannot be a captain.
- **Back to a normal thread**: Choose **Stop being captain** from the same menu. Threads you moved to it return to your list. Threads it started keep working as its subagents.

### Move threads in and out

- **Move in**: Choose **Move to captain** from a thread's menu. With only one captain, the entry shows its name. On web and desktop, you can also drag a thread, a selection, or a whole group onto the captain in the sidebar. A running thread keeps going.
- **Take back**: Open the thread and select **Remove** above its composer. You can also right-click it in the captain's thread list and choose **Remove from captain** (touch and hold on mobile).
- You can also ask the captain to take over a thread or give one back.

### Follow a captain

- **Sidebar**: Captains come first in **Needs you** and stay there while their threads work. A captain writes a short status under its title. The threads it runs leave your list.
- **Chat**: You see your messages and what the captain sends you. The rest of its work is hidden. To show it, select the eye button in the thread details card, or choose **Show captain activity** from the thread's title menu on mobile. It hides again when you reload or restart the app.
- **Threads**: The captain's thread details (**Agents** on mobile) list its threads, with those that need you first. Open one to read it or write to it. The captain is told what you wrote.
- **Requests**: Approvals, questions, secret requests, and sign-ins from its threads appear above the captain's composer. The captain may answer a question for you, but never an approval.
- **Permissions**: Threads it starts stay within its [permission mode](./permission-modes.md). Threads you move to it keep their own. In **Supervised** and **Auto-accept edits**, a Codex captain asks before it starts or messages a thread until you choose [**Always allow in this project**](./permission-modes.md#remembering-supaterm-tool-approvals).

### Stop or delete a captain

On web and desktop, **Stop all threads** in the thread details card stops the captain and everything it runs. A captain is never marked Done automatically. Marking it Done or archiving it ends the pull request watches of its threads.

**Deleting a captain also deletes the threads it runs on its own machine**, including the ones you moved to it. Removing its project does the same. The confirmation says how many threads that is. Take back the threads you want to keep first.

### Captains and linked machines

A captain can also start threads on [linked machines](./remote-access.md#link-another-environment). To move a thread on another machine to a captain, turn on **Captains** on both machines. The captain's machine needs a link with full access to the thread's machine. If that link is missing, Supaterm offers **Link and move**. Every agent on the captain's machine can then work on the other machine as you.

The thread keeps running on its own machine. You can take it back while the captain's machine is off, and deleting the captain returns it to your list.

## Committee and advisor

Two optional skills let your agent consult other agents about the task at hand. The agents they consult only analyze; they are told not to edit files or write code.

- **`/supaterm-advisor <question>`** asks one agent for a second opinion. Name a provider or model to choose who answers.
- **`/supaterm-commitee <problem>`** asks two agents, from different providers when possible, to plan a solution in parallel. Use it when you're stuck or facing a hard planning problem. It can take a while.

To add them, turn on **Committee and advisor** in **Settings → Labs** (web and desktop) or **Settings → Threads → Labs** (mobile). Then type `/` at the start of a message, or `$` anywhere, to [pick a skill](./composer.md#commands-and-skills).

- The setting adds both skills to Antigravity, Claude, Codex, Grok Build, OpenCode, and Pi on the selected environments. Turning it on replaces any skill already using one of these names. Turning it off removes only the skills Supaterm added.
- The agents run as Supaterm-delegated subagents and count toward the usage of the providers they run on.
