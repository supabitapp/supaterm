# Supaterm docs

## Using Supaterm

### Essentials

- [Install Supaterm](./user/install.md) · [Welcome page](./user/welcome-page.md) · [FAQ](./user/faq.md)
- [Working with threads](./user/thread-sidebar.md) · [Messages and context](./user/composer.md) · [Permission modes](./user/permission-modes.md)
- [Diffs and workspace files](./user/diffs.md) · [Source control](./user/source-control.md) · [Subagents and delegation](./user/subagents.md) · [Captains](./user/subagents.md#captains-beta)
- [Settings and project overrides](./user/project-settings.md) · [Project config (`supaterm.json`)](./user/supaterm-json.md) · [Multi-repo projects](./user/multi-repo-projects.md)

### Workspace tools & automation

- [Built-in browser](./user/browser.md) ([import sessions](./user/browser-import.md) · [default browser](./user/default-browser.md)) · [Devices](./user/devices.md)
- [Terminal](./user/terminal.md) · [Visual replies & MCP apps](./user/html-renders.md) · [Voice input](./user/voice-input.md) · [Codex Micro](./user/codex-micro.md) · [SidePulse](./user/sidepulse.md)
- [Automations](./user/automations.md) · [Workflows](./user/workflows.md) · [Text generation models](./user/text-generation.md) · [Prompt links](./user/prompt-links.md) · [MCP servers and skills](./user/tools.md)
- [Activity log](./user/activity-log.md) · [Appearance and themes](./user/appearance.md) · [Keybindings](./user/keybindings.md) · [Keyboard focus](./user/keyboard-focus.md)

### Remote, security & operations

- [Remote access](./user/remote-access.md) · [Mobile notifications](./user/mobile-notifications.md) · [Open a thread on another device](./user/share-links.md)
- [Outside agents (MCP)](./user/outside-agents.md) · [Secrets](./user/secrets.md) ([1Password service account](./user/secrets-1password-service-account.md) · [1Password Connect](./user/secrets-1password-connect.md))
- [Background service](./user/background-service.md) · [Updating Supaterm](./user/updating.md) · [Usage and limits](./user/usage.md) · [Maintenance & diagnostics](./user/diagnostics.md)
- [CLI reference (`supaterm`)](./user/cli.md) · [Telemetry](./user/telemetry.md) · [Managed policy](./user/managed-policy.md) · [Triage an issue](./user/triage.md) · [Portable handoffs](./user/portable-handoffs.md) · [Question attachments](./user/question-attachments.md) · [Open source licenses](./user/open-source-licenses.md)

### Providers

[Codex](./user/providers-codex.md) · [Claude](./user/providers-claude.md) · [Grok Build](./user/providers-grok.md) · [Antigravity](./user/providers-antigravity.md) · [OpenCode](./user/providers-opencode.md) · [Kiro](./user/providers-kiro.md) · [Pi](./user/providers-pi.md) · [Muse Code](./user/providers-muse.md) · [fx](./user/providers-fx.md) · [GitHub Copilot](./user/providers-copilot.md) · [ACP providers](./user/providers-acp.md)

---

## Working on Supaterm

[Development](./operations/00_development.md) · [Dev container](./operations/01_devcontainer.md) · [Contributing](../CONTRIBUTING.md) · [Documentation policy](../AGENTS.md#documentation)

`apps/docs` publishes `docs/user/` at supaterm.com/docs. Each page starts with its `# Title`, and its
first paragraph becomes the page description. List a new page in
[`apps/docs/sidebar.ts`](../apps/docs/sidebar.ts); the docs build fails on a page missing from it.

### Internals

- [Glossary](./internals/00_glossary.md) · [Architecture](./internals/01_architecture.md) · [Effect services](./internals/02_effect-services.md) · [Providers](./internals/03_providers.md) · [Scripts](./internals/17_scripts.md)
- [Environment auth](./internals/04_environment-auth.md) · [Remote environments](./internals/05_remote.md) · [Encrypted Relay](./internals/06_encrypted-relay.md) · [Server updates](./internals/07_server-updates.md)
- [Connection runtime](./internals/09_connection-runtime.md) · [Web UI](./internals/10_web-ui.md) · [Translation](./internals/14_i18n.md) · [Client parity](./internals/18_client-parity.md)
- Mobile: [layout](./internals/11_mobile-layout.md) · [navigation](./internals/12_mobile-navigation.md) · [development lifecycle](./internals/13_mobile-development.md)
- [Testing](./internals/15_testing.md) · [Performance](./internals/16_performance-regressions.md)

### Runbooks

[Relay infrastructure](./operations/02_infrastructure.md) · [Release](./operations/03_release.md) · [Server diagnostics](./operations/04_observability.md) · [Mobile push gateway](./operations/05_push.md)
