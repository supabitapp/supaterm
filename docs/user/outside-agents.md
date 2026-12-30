# Outside agents

Connect agents that Supaterm did not start, such as Claude Code or Codex in your terminal, ChatGPT, or any OAuth-capable MCP client, to an environment over MCP. They can read projects and threads, start and message threads, and follow their progress.

## Quick setup

In **Settings → Sharing & access → Network & server**, choose **Use in another app (MCP)**, pick what the app may do, and choose **Get code**. Add the MCP URL to the app and enter the code on the sign-in page it opens.

- **MCP URL**: the environment's address followed by `/mcp`, such as `https://<environment-address>/mcp`. The **MCP URL** row in **Settings → Sharing & access → Network & server** shows it for the machine you are on. For a saved environment, open its menu in **Settings → Environments** and choose **Copy MCP URL**. On a headless host, run `supaterm mcp url` to print the running server's MCP URL.
- **Agents on your own computers** can use `localhost` on the host or any `https` address, such as [Tailscale HTTPS](./remote-access.md#tailscale-https). Sign-in only completes over `https` or `localhost`; a plain-`http` LAN or Tailscale address lets an agent find the environment but not sign in.
- **Hosted agents** such as ChatGPT must reach the environment from the internet, through an HTTPS address exposed by your host or a reverse proxy.
- To reach your other machines through the same connection, [link them](./remote-access.md#link-another-environment). A call forwarded over a link keeps the lower of the app's level and the link's.

### CLI clients and ChatGPT

- **Claude Code**:
  ```sh
  claude mcp add --transport http supaterm https://<environment-address>/mcp
  claude mcp login supaterm   # add --no-browser on headless hosts
  ```
- **Codex**:
  ```sh
  codex mcp add supaterm --url https://<environment-address>/mcp
  codex mcp login supaterm    # add --no-browser on headless hosts
  ```
- **ChatGPT and other OAuth MCP clients**: add a custom remote MCP server pointing to `https://<environment-address>/mcp` with **OAuth** authentication. No client ID or secret is needed. Clients without OAuth support cannot connect.

## Approve access and permissions

The first time an outside agent connects, it opens a sign-in page on the environment that names the agent and where its access goes. Only approve a sign-in you just started. Approve with a code from **Use in another app (MCP)**, a pairing code from **Settings → Sharing & access** or `supaterm auth pairing create`, or a browser already signed in with permission to manage access.

- **Read only** (default): read projects, threads, providers, and models.
- **Supervised** through **Full access**: also start, message, and stop threads in every project, never with more permissions than the mode you chose. Provider modes that skip approvals need **Full access**.
- Sign-ins last 30 days. Revoke one anytime in **Settings → Sharing & access → Authorized clients**.

## Available tools and limits

Tools that act as a running Supaterm thread (`delegate_task`, `create_threads`, `request_secret`, `html_render`, `preview_*`, `device_*`, `supaterm_worktree_handoff`) only work for agents running inside Supaterm.

- Use `supaterm_thread_launch` with `supaterm_thread_wait` or `supaterm_thread_read` to run and follow work.
- Supaterm can't wake an outside agent when a run ends. The launch reply tells the agent how to wait for the run and any work it delegated. If you only want the thread started, or want the agent to stop waiting after a set time, say so.
- If a launch reply is lost, call `supaterm_thread_list` from the same session with the original `clientRequestId`, project and environment. Use `allProjects: true` for Scratch. An empty list can mean the launch is still in flight. Retrying `supaterm_thread_launch` can start work if the first request never arrived.
- Pass `projectId` or `threadId` explicitly, or `allProjects: true` on `supaterm_thread_list`.
- **MCP Events (`io.modelcontextprotocol/events`)**: bots can poll or stream turn completions, questions, approvals, and pull request watch updates, or subscribe with a public HTTPS webhook renewed within an hour. The environment buffers the latest 1,000 milestones in memory; after a restart or expired cursor, reread the threads you follow. For a receiver on your own machine or network, set `SUPATERM_MCP_WEBHOOK_ALLOWED_HOSTS` to its host names or IP addresses on the server.

## Thread links

When an outside agent mentions a thread, it gets a link on `app.supaterm.com`, because most agent apps only make web addresses clickable.

- On a Mac with Supaterm as your [default browser](./default-browser.md), thread links from other apps open directly in Supaterm.
- If another browser is your Mac's default, the link opens a web page. On any computer, choose **Open in Supaterm** there if the app doesn't open automatically.
- On iPhone, iPad and Android, the installed app can open the thread directly.
- Without the app, choose **Get Supaterm** or, if the link includes your server address, **Open in browser**.

When the page shows a server address, select **Remember for this server** before choosing how to open the thread. On a computer, the page tries your choice automatically for later links to that address. Your browser may still ask for permission. To undo the choice, select **Stop opening in the app** or **Stop opening in the browser**.

The app must already be connected to the environment the thread is on. A link never connects or pairs anything.

Your environment's address travels after the `#` in the link, which browsers do not send, so `app.supaterm.com` does not see it. Anyone you give the link to does.

To hand out your environment's own web address instead, turn off **Settings → Sharing & access → Open thread links in the app**. Do that if your network has no internet access.

## Host scripts (`supaterm thread`)

On the server machine itself, drive threads directly without a sign-in:

```sh
id=$(supaterm thread start . "Find why the tests are slow")
supaterm thread send "$id" "Now fix it" --wait
supaterm thread send "$id" "Start over: review the diff" --fresh
supaterm thread show "$id"
supaterm thread configure "$id" --provider codex --model gpt-5.5
supaterm thread done "$id"
supaterm thread list
```

- `.` means the project containing the current folder; a project id also works. Pass `-` as the message to read it from stdin.
- Pass `--worktree <base-branch>`, `--title` or `--generate-title`, `--provider <instance-id> --model <slug>`, and `--option id=value` (for example `reasoningEffort=high` for Codex, `effort=high` for Claude).
- Without `--worktree`, a thread starts where the project's new threads do by default. Pass `--local` to start it in the project folder even when that default is a new worktree.
- `--wait` prints the reply and exits `1` when the run fails or stops, or `2` when the agent waits for input. Add `--json` for structured output including the thread id, and `--output-schema <file>` to request a validated JSON result.
- `supaterm thread list` shows a thread that asked a question as `needs input`; `supaterm thread send` answers that question instead of queuing a new turn.
- Pass `--fresh` to `supaterm thread send` to start a new provider session in the same thread. It exits with an error while the thread waits on a question. The composer's `/clear` does not work here: the provider receives it as ordinary text.
- `supaterm thread configure <id>` shows the current provider and model. Pass `--provider` and `--model` together to change them, with optional `--option id=value` settings. A running turn keeps its model. Wait for it to finish before switching providers.
- `supaterm thread done <id>` moves a finished thread out of the active list, as **Mark done** does in the app. A new message brings it back, or run `supaterm thread reopen <id>`.
- `supaterm thread show --json` gives each message `createdBy` (`user`, `agent`, or `system`), `creationSource`, and `senderThreadId`. `creationSource` records how the message reached the thread (`web`, `mobile`, `mcp`, `provider`, or `server`). For messages sent from the composer, the web and desktop apps use `web` and the mobile app uses `mobile`. `mcp` covers sends from another thread, an outside agent, or a `supaterm thread` command. A person's answer to an agent's question can have `creationSource` set to `server`. A `null` `createdBy` or `creationSource` means that detail is unknown. A `null` `senderThreadId` means no thread on this machine is recorded as the sender. A sender on a linked machine is not shown.
- The CLI must come from the same Supaterm release as the running server.

See the [CLI reference](./cli.md) for the other `supaterm` commands.
