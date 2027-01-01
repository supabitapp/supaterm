# Usage and limits

Track token usage, cache savings, estimated API-equivalent cost, and pooled subscription limits across your connected environments.

- **Open Usage**: Click **Usage** in the sidebar or the command palette, press `mod+u` on web and desktop when the terminal is not focused, or choose **Usage** in the mobile workspace navigation.
- **Shortcuts on Usage** (web and desktop): `C` (Cost), `T` (Tokens), `L` (Limits), and `Escape` to go back. Press `mod+shift+1/2/3/4` for the past 24 hours, 7 days, 30 days, or 90 days. On Mac, use `⌥⌘3` and `⌥⌘4` for 30 and 90 days. Customize them in **Settings → Keybindings**.

## Choose a date range

In **Cost** or **Tokens**, open the date picker. Choose a preset or select the first and last dates on the calendar, then choose **Apply** (the checkmark on mobile). Both dates count. To see a single day, select it twice.

When you refresh, presets move with the current date and time. Custom dates stay fixed. **Past 24 hours** shows hourly usage, while a single calendar day covers that date in your local time zone.

## Understand your usage

Usage combines Codex, Claude Code, Grok Build, OpenCode, Antigravity, GitHub Copilot, Pi, and Muse Code history from your selected environments. Estimates use API-equivalent rates and are not your subscription bill. **Extra for speed** is what Fast and Ultrafast requests cost above standard rates, and **Other** is provider-reported cost that cannot be split. On web and desktop, select a model for its trend, cache hit rate, and cost per million tokens.

- **Read one day or hour**: Every agent and model shares one timeline. On web and desktop, hover a bar to see what each one used. On mobile, touch and hold a chart, then slide. Faded bars cover an incomplete day or week.
- For **ranges longer than 31 days**, bars group usage by week starting on Monday. The grid below them shows each day. Brighter days in the dark theme, or darker ones in the light theme, had more usage.
- **Typical day and week**: Half of your active days came to more than the typical day, and half to less, so a few heavy days do not skew it. The typical week works the same way and needs at least four full weeks of history.
- **Cache savings** compare the price of cached input with the full input price. A provider can report the total charge even when those rates are missing. Usage then shows **Unavailable** for savings. A partial amount covers only the cached input with known rates.
- **Show in Usage**: Supaterm includes enabled agents by default. It reads local session history, including sessions outside Supaterm, and may use the agent's sign-in to check account limits or reset credits. To exclude an agent, turn off **Usage access** with **Show in Usage** in **Settings → Providers** on web or desktop. Each environment remembers its own choices.
- **Environments**: On web and desktop, the environment dropdown filters costs and tokens. Results appear as each environment responds. Refresh to rescan history when recent work or a new model's cost is missing.
- **Retention**: Servers keep scanned usage history for 92 days by default, which preserves Claude history after Claude Code deletes its own transcripts at 30 days. Set `usageHistoryRetentionDays` in `<Supaterm home>/userdata/settings.json` to a number of days such as `365`, or to `"unlimited"`. Older dates can be empty if the server no longer has the history. Lowering the value prunes history for good.
- **Custom data directories**: Usage follows each account's home setting or its `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, or `GROK_HOME`, plus `PI_CODING_AGENT_DIR` / `PI_CODING_AGENT_SESSION_DIR`, `OPENCODE_DATA_DIR`, `COPILOT_HOME`, `ANTIGRAVITY_DATA_DIR`, and `XDG_DATA_HOME` (Muse Code). Use absolute or `~/` paths. Accounts sharing a history directory count once.
- **Grok Build**: Reads usage from your account, the one you signed in with or set as `CURSOR_API_KEY`, so the same account counts once across environments.
- **Legacy Grok Build ACP**: History from the retired Grok CLI integration stays visible if you had turned that provider on, for as long as it stays in your settings.
- **Host identity**: The server saves its usage identity in `<Supaterm home>/usage-host-id`, so a recreated container keeps it when Supaterm home is persisted. Set `SUPATERM_HOST_ID` to choose it explicitly.
- **Exclusions**: Text generation (thread titles, branch names, commit messages, pull request text, and review guides) is not counted for Codex or Claude Code 2.0.63 and newer, because those runs save no session history.

## Read usage from the CLI

Run these commands on the machine hosting your Supaterm server. Each prints one JSON object for the running local environment. Use `--base-dir /path/to/supaterm-home` or `SUPATERM_HOME` to select another local server.

```sh
supaterm usage limits
supaterm usage tokens
supaterm usage cost --since 2026-09-01 --until 2026-09-26
```

`limits` reads cached quotas, counts duplicate accounts once, and reports remaining percentages, reset times, and when each account was checked. HTTP quotas appear under `quotaSources`. Check `notices` for failed readings. The command never refreshes providers or spends reset credits.

`tokens` and `cost` report daily totals by model. Each date defaults to today in UTC. Both dates are inclusive. Token totals count reasoning tokens once. Costs estimate what the same usage would cost at API rates. In `cost`, check `cacheSavingsStatus` before using `cacheSavingsUsd`. Check `unpricedRecords` for records with no known price.

## Custom model prices and filtering

- **Custom prices and model mapping**: On web or desktop, open the environment dropdown on **Usage** and choose **Model prices**, or select an unpriced model and choose **Set price**. Enter USD per million input and output tokens; cache read and write rates use the input rate when blank. Set **Map to** to count a preview or alias model ID under a target model. **Apply to** chooses which environments get the change, and **Retry failed saves** finishes it on environments that were offline.
- **Filter models**: Add `usageModelFilter` to `<Supaterm home>/userdata/settings.json`. `include` keeps only the listed models and `exclude` leaves them out. `provider` is one of `claude`, `codex`, `cursor`, `grok`, `opencode`, `githubCopilot`, `antigravity`, `pi`, or `muse`; omit it to match any provider. Filters apply before **Map to**.

```json
{
  "usageModelFilter": {
    "include": [{ "provider": "claude", "model": "orbit-1" }, { "model": "orbit-2" }],
    "exclude": [{ "model": "drift-9" }]
  }
}
```

## Subscription limits

**Usage → Limits** opens with the answer to "can I keep working?": which account runs out first, and when. Below it, every limit sits on a timeline for the next 5 hours, 7 days, or 30 days, with the most urgent at the top.

- **Reading a timeline**: The filled shape is the quota you have left, falling at your average pace. The vertical line is the reset. A striped gap means the quota is used up, or is forecast to run out before it resets. On web and desktop, hover the timeline to see how much each account would have left at that time.
- **Forecasts**: They assume you keep spending at your average pace since the window started, so one heavy hour can move them. Supaterm only warns about a run-out when you are clearly ahead of pace or nearly out.

On web and desktop, Limits shows all connected environments together. The same account signed in on several machines counts once. Filters in **Cost** and **Tokens** do not affect this view. Opening Limits checks the environments at most every five minutes; refresh to check again.

- **Several machines**: When several machines report the same account, Supaterm shows the latest reading once and names the machine that supplied it. Separate workspaces stay separate, even when they share an email.
- **Locked and stale balances**: A **locked** balance becomes usable when the account's other limit clears, and its own refill can happen at a different time. **Last reported** means the reset time has passed; refresh to get the current balance.
- **Show usage consumed**: In **Usage → Limits**, turn on **Show usage consumed** to see how much quota you have used. On mobile, tap **Quota left** to switch to **Quota used**, or **Reset time** to switch to countdowns. Tap an account for its machines and reset credits.
- **In chat**: Run `/usage-limits` in the composer to see the current model's limits without running the agent, or turn on **Usage limits** in **Settings → Appearance → Thread details** on web and desktop. Drag an item on the thread details card to move it.
- **Reset credits**: Codex and Claude accounts with banked reset credits offer **Use reset**; confirm to spend one. Claude resets are not available when the server runs on macOS, where Claude keeps its login in the Keychain.
- **Provider notes**:
  - **OpenCode**: OpenCode 2 servers that report usage show the connected workspace's Go allowances and Console budgets, including external servers. A local OpenCode can also report Go usage from a Go API key, such as `OPENCODE_API_KEY` in the instance's **Environment variables**.
  - **GitHub Copilot** shows the monthly premium request and chat allowances included with your plan.
  - **Grok Build**: Reports its monthly allowance, with separate Auto and API usage, for `CURSOR_AUTH_TOKEN` when set, otherwise for your sign-in or `CURSOR_API_KEY` on Cursor's default endpoint.
  - **Antigravity**: Google sign-ins report five-hour and weekly limits through `agy usage`, which needs Antigravity 1.5.22 or newer. Gemini has its own limits, and Claude and GPT share a separate allowance. Supaterm matches the account across machines when each reports the same email. Without an email, the account can appear once per machine.
  - **Muse Code**: Reports session and weekly limits once it has run in a thread. Readings are not kept across a server restart.
  - API-key accounts, including Claude through a proxy with `ANTHROPIC_AUTH_TOKEN`, generally do not report subscription limits.

On mobile, open **Settings → Providers**, choose a provider and environment, then turn **Usage access** on or off. The switch lists what Supaterm reads for that provider.

## Mobile widgets

- **Subscription usage**: Shows remaining Codex and Claude quotas on iOS or Android, and opens **Usage → Limits** when tapped. On iOS, **Edit Widget** chooses Session, Weekly, or both per provider.
- **Spending**: Shows what your agents cost compared with the period before, split by provider. On iOS, **Edit Widget** totals today, 7 days, or 30 days; Android shows today.
- **Usage heatmap**: Shows daily spending across the last 90 days.

## Add a usage source on mobile

In **Settings → Providers**, tap **Add usage source**. Select the environments that can reach the source. Choose a hub and enter its URL and management key, or choose **HTTP quota source** and enter the endpoint URL and optional bearer token. To remove a source, tap its name under **Usage providers** and choose **Remove usage source**.

## Connect a CLIProxyAPI hub

In **Settings → Providers**, select the environment that can reach your hub. Under **Usage sources**, select **Add source → CLIProxyAPI hub** and enter the hub URL and management key. The key stays on that environment's server.

**Usage → Limits** pools Codex, Claude, and Grok accounts. For eligible Codex accounts, **Use reset** lets you spend a reset credit. To see hub limits in a thread, point its provider at the same hub.

If Claude threads run through the hub, also [set it up to keep Claude's prompt cache](./providers-claude.md#openrouter-and-local-routers).

## Connect an HTTP quota source

If you allow usage access for Codex or Claude Code, Supaterm checks for `/v1/quota` on your custom API server. It uses the same bearer token as the provider and links the returned accounts to that provider's threads. You don't need to add the source or save a second token.

This works with an HTTPS base URL ending in `/` or `/v1`, or HTTP on loopback. For Codex, set the active provider, its `base_url` and its `env_key` in your user configuration. For Claude Code, set `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` together in user settings or the provider environment. Revoking usage access stops automatic checks. A manually configured source at the same URL takes precedence, even when disabled.

For other endpoints, in **Settings → Providers → Usage sources**, select **Add source → HTTP quota source**. Enter a URL and, if required, a bearer token. The server sends a GET request to that URL and expects a JSON response like this one.

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "primary",
      "label": "My coding plan",
      "providerInstanceId": "work-codex",
      "windows": [
        {
          "id": "monthly",
          "kind": "monthly",
          "label": "Monthly budget",
          "usedPercent": 35,
          "resetsAt": "2027-01-01T00:00:00Z"
        }
      ]
    }
  ]
}
```

`kind` is `session`, `weekly`, `monthly`, or `other`. Set `providerInstanceId` to show these windows in thread details for that provider instance. HTTP sources are read-only and appear separately from pooled accounts.
