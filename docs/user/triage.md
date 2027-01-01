# Triage an issue

Let your own coding agent investigate a Supaterm problem: it reads local logs and state, inspects the source for the version you run, checks known issues, and helps draft a GitHub issue. The agent asks before running fixes or posting anything.

## In the app

Choose **Send feedback** from the sidebar's **Help** menu or the command palette (`Cmd/Ctrl+K`). On mobile, open **Settings → About → Send feedback**. A thread without a project opens on the active machine. Pick any provider, describe the problem, and send. Check the draft for private details before you share it.

## In a terminal

If the app won't start or in-app triage fails, run:

```sh
npx supaterm triage
# Or choose a specific CLI agent and model:
npx supaterm triage --agent codex --model <model-id>
npx supaterm triage --agent antigravity
```

It supports Claude Code (`claude`), Codex (`codex`), and standalone Antigravity (`agy` on `PATH` with its own sign-in). The managed Antigravity runtime Supaterm installs for threads does not include that terminal CLI. With no supported CLI installed, `supaterm triage` writes the playbook to a file you can paste into any coding agent; `--print` prints it instead of starting an agent.
