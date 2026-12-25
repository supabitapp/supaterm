# Built-in browser

Supaterm includes a browser beside your conversation so you and your agents can inspect local dev servers, annotate UI issues, record flows, and test web apps without leaving the thread.

## Open and navigate

- Open the right panel in a thread and choose **Browser**, or click a running dev server in the thread's **Servers** list.
- **Local vs. remote**: In the desktop app, tabs for your local environment run natively. Web and mobile stream tabs from the host's headless Chrome, which downloads on first use (see [Browser host setup](./remote-access.md#browser-host-setup)). In the desktop app, tabs you open for a remote environment load locally (see [Browser on a remote environment](./remote-access.md#browser-on-a-remote-environment)).
- **Passkeys**: Streamed tabs can't use passkeys from the device you're viewing on. If nothing answers a passkey sign-in or registration you start, it fails after about 30 seconds. Use another sign-in method or your own browser.
- **Find on page**: Press `mod+f` inside a desktop browser tab, or choose **Find on page** from the tab's **⋮** menu if the page intercepts `mod+f`.
- **Default browser (macOS)**: You can set the desktop app as your [default web browser](./default-browser.md).
- **From the terminal**: On Linux hosts, pages that commands in a thread's terminal open, like sign-in links, can open as tabs here. On the desktop app this follows **Open links in** ([details](./terminal.md#links-that-open-a-browser)).

## Passkeys on Mac

On macOS 14 or later, choose a website’s passkey option to open the macOS chooser in supported desktop builds.

If a passkey you saved with Touch ID in Supaterm is missing from the chooser, right-click the page, select **Use Device-Bound Touch ID Passkeys**, and try again. This choice applies to that tab. Uncheck it to return to the macOS chooser.

## Profiles, viewports, and settings

Configure defaults in **Settings → Browser**. Profiles, link handling, viewport, zoom, appearance, and recording settings apply to the desktop app.

- **Browser profiles**: Keep separate cookies and logins per profile and set a **Default browser profile**. An incognito profile clears when the app quits. You can copy signed-in cookies from another browser ([Import browser sessions](./browser-import.md)).
- **Viewport, zoom, and appearance**: Set **Default browser viewport** (fill the panel, a responsive size, or a phone or tablet preset you can rotate), **Default browser zoom**, and **Default browser appearance** (system, light, or dark).
- **Links and search**: **Open links in** chooses where chat and terminal links open. ⌘-click (Ctrl-click on Windows and Linux) always uses your default browser. **Search engine** sets what the address bar searches when you type something that isn't a URL, including a custom search URL.

## Annotate and record

- **Annotations**: Use the annotate button in the tab toolbar to pick elements, mark regions, or draw on the page. The capture is attached to your draft.
- **Screenshots and recordings**: Click the camera button to capture a screenshot, or Shift-click it to record. Set **Browser recording frame rate** and **Browser recording overlays** (key presses and mouse presses) in **Settings → Browser**. Key press overlays skip password fields.

## Agent browser access

Agents can open tabs, navigate, click, type, read accessibility snapshots, and take screenshots and recordings with Supaterm's `preview_*` tools.

- Toggle **Agent browser access** in **Settings → Browser** or, on mobile, **Settings → Threads → Preview browser**. Set it per environment or override it for a project. The change applies when the next agent session starts.
- With access on, new Claude sessions can also connect to [Claude in Chrome](./providers-claude.md#claude-in-chrome) on the machine running Claude and use sites where you're signed in. Turning access off stops automatic connections. Explicit Claude settings such as `--chrome` still apply.
- **Where agent tabs appear**: **Settings → Browser → Show agent browsers and devices in** chooses **Floating preview** (the default), **Right panel**, or **In the background**, which adds the tab without opening the right panel.
- **Take control**: On a streamed tab, choose **Take control** before typing into an agent's tab, and **Release control** when you want the agent to continue.
