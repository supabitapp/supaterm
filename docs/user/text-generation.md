# Text generation models

Supaterm uses one of your providers' models for short background text: thread titles, branch names, commit messages, pull request titles and descriptions, and voice transcript cleanup. Choose it in **Settings → Threads → Text generation model**.

The setting belongs to each environment, and a project can override it; see [Settings and project overrides](./project-settings.md). Codex is the default.

## Override it for specific tasks

- **Source control**: **Settings → Source control & issues → Source control writer model** writes branch names, commit messages, and pull request text. Off uses the text generation model.
- **Review guides**: **Settings → Source control & issues → Review guide model** reads the whole change over many steps, so a stronger model helps. It needs a coding agent that can read the checkout, such as Codex, Claude, or Grok Build.
- **Voice**: **Settings → Voice → Cleanup model** cleans up transcripts with a cheaper or faster model. Off uses the text generation model; see [Voice input](./voice-input.md).
- **Thread titles**: **Settings → Threads → Thread title instructions** are added to the prompt for new and regenerated titles, such as "Keep titles to a few words."

## When the model is unavailable

If the chosen provider is turned off, signed out, failing, or out of usage, Supaterm uses another ready provider that can generate text. Turned-off providers include ones disabled for the project in **Settings → Providers**. That can be a different company's model, so check which providers are on before you work with private text. If no provider is ready, generation fails, and a new worktree keeps its temporary branch name.

Text generation runs through your provider accounts like any other request. Codex and Claude Code 2.0.63 and newer save no history for these runs, so they don't appear in [Usage](./usage.md).
