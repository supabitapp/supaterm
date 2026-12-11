# Usage and limits

Track token usage, cache savings, estimated API-equivalent cost, and pooled subscription limits across your connected environments.

- **Open Usage**: Click **Usage** in the sidebar or the command palette, press `mod+u` on web and desktop when the terminal is not focused, or choose **Usage** in the mobile workspace navigation.
- **Shortcuts on Usage** (web and desktop): `C` (Cost), `T` (Tokens), `L` (Limits), `mod+shift+1/2/3/4` (24 hours, 7 days, 30 days, 90 days), and `Escape` to go back. Customize them in **Settings → Keybindings**.

## Understand your usage

Usage combines Codex, Claude Code, Grok, Cursor, OpenCode, Antigravity, Pi, and Muse Code history from your selected environments. Estimates use API-equivalent rates and are not your subscription bill. **Premium** is what Fast and Ultrafast requests cost above standard rates, and **Other** is provider-reported cost that cannot be split. Select a model under **Breakdown** for its trend, cache hit rate, and cost per million tokens.

- **Usage access**: Supaterm reads an agent's local history only for agents you have turned on and allowed. The first time you open Usage, it asks which agents to include; change your answer per agent with **Usage access** in **Settings → Providers** on web and desktop. Grok, OpenCode Go, and Antigravity limits, Claude reset credits, and matching Claude limits to your account read the agent's sign-in, so they also wait for this permission.
- **Environments**: On web and desktop, the environment dropdown filters costs, tokens, and limits. Results appear as each environment responds. Refresh to rescan history when recent work or a new model's cost is missing.
- **Retention**: Servers keep scanned usage history for 92 days by default, which preserves Claude history after Claude Code deletes its own transcripts at 30 days. Set `usageHistoryRetentionDays` in `<Supaterm home>/userdata/settings.json` to a number of days such as `365`, or to `"unlimited"`. Usage views show at most 90 days, and lowering the value prunes history for good.
- **Custom data directories**: Usage follows each account's home setting or its `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, or `GROK_HOME`, plus `PI_CODING_AGENT_DIR` / `PI_CODING_AGENT_SESSION_DIR`, `OPENCODE_DATA_DIR`, `ANTIGRAVITY_DATA_DIR`, and `XDG_DATA_HOME` (Muse Code). Use absolute or `~/` paths. Accounts sharing a history directory count once.
- **Cursor**: Reads account usage from Cursor's API for the account you signed in with or set as `CURSOR_API_KEY`, so the same account counts once across environments.
- **Host identity**: The server saves its usage identity in `<Supaterm home>/usage-host-id`, so a recreated container keeps it when Supaterm home is persisted. Set `SUPATERM_HOST_ID` to choose it explicitly.
- **Exclusions**: Text generation (thread titles, branch names, commit messages, pull request text, and review guides) is not counted for Codex or Claude Code 2.0.63 and newer, because those runs save no session history.

## Custom model prices and filtering

- **Custom prices and model mapping**: On web or desktop, open the environment dropdown on **Usage** and choose **Model prices**, or select an unpriced model under **Breakdown** and choose **Set price**. Enter USD per million input and output tokens; cache read and write rates use the input rate when blank. Set **Map to** to count a preview or alias model ID under a target model. **Apply to** chooses which environments get the change, and **Retry failed saves** finishes it on environments that were offline.
- **Filter models**: Add `usageModelFilter` to `<Supaterm home>/userdata/settings.json`. `include` keeps only the listed models and `exclude` leaves them out. `provider` is one of `claude`, `codex`, `cursor`, `grok`, `opencode`, `antigravity`, `pi`, or `muse`; omit it to match any provider. Filters apply before **Map to**.

```json
{
  "usageModelFilter": {
    "include": [{ "provider": "claude", "model": "orbit-1" }, { "model": "orbit-2" }],
    "exclude": [{ "model": "drift-9" }]
  }
}
```

## Subscription limits

**Usage → Limits** pools subscription quotas per provider across connected environments, counting the same account signed in on several machines once. Each window card shows how much of the pool is left, with one bar segment per account. Opening Limits checks the selected environments at most every five minutes; refresh to check again.

- **In chat**: Run `/usage-limits` in the composer to see the current model's limits without running the agent, or turn on **Usage limits** in **Settings → Appearance → Thread details** on web and desktop. Drag an item on the thread details card to move it.
- **Reset credits**: Select an account segment or row for its plan, where it is signed in, and its reset time. Codex and Claude accounts with banked reset credits offer **Use reset**. Claude resets are not available when the server runs on macOS, where Claude keeps its login in the Keychain.
- **Provider notes**:
  - **OpenCode**: OpenCode 2 servers that report usage show the connected workspace's Go allowances and Console budgets, including external servers. A local OpenCode can also report Go usage from a Go API key, such as `OPENCODE_API_KEY` in the instance's **Environment variables**.
  - **Cursor**: Reports its monthly allowance, with separate Auto and API usage, for `CURSOR_AUTH_TOKEN` when set, otherwise for your sign-in or `CURSOR_API_KEY` on Cursor's default endpoint.
  - **Grok**: Reports the billing period's remaining allowance after `grok login`. `XAI_API_KEY` and custom endpoint connections do not report limits.
  - **Antigravity**: Google sign-ins report the Gemini and Claude/GPT five-hour and weekly limits through `agy usage`, which needs Antigravity 1.5.22 or newer. The same Google account can appear once per environment.
  - **Muse Code**: Reports session and weekly limits once it has run in a thread. Readings are not kept across a server restart.
  - API-key accounts, including Claude through a proxy with `ANTHROPIC_AUTH_TOKEN`, generally do not report subscription limits.

## Mobile widgets

- **Subscription usage**: Shows remaining Codex and Claude quotas on iOS or Android, and opens **Usage → Limits** when tapped. On iOS, **Edit Widget** chooses Session, Weekly, or both per provider.
- **Spending**: Shows what your agents cost compared with the period before, split by provider. On iOS, **Edit Widget** totals today, 7 days, or 30 days; Android shows today.
- **Usage heatmap**: Shows daily spending across the last 90 days.
