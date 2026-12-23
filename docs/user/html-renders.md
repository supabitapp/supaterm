# Visual replies and MCP apps

Agents can render self-contained HTML visuals (charts, diagrams, tables, image collages, mockups) and interactive MCP Apps inline in a thread on web, desktop, and mobile.

## Visual replies (HTML renders)

Ask an agent for a visual, such as "show this as a chart" or "make a collage of these screenshots". It works with every provider. The page appears above the agent's written reply, follows your theme and light or dark mode, and runs sandboxed away from your Supaterm session.

- **Viewing**: Links in a page open in your browser. Use the expand button to open a page full screen. On web and desktop, zoom in there, or open the page in the panel to view its source or save it. Select text in a page to [quote it in your next message](./composer.md#quote-an-assistant-response).
- **Find in thread**: Searches the text saved when a page is published, then jumps to the matching page and outlines it. It cannot search pages published by an older version of Supaterm, or on a server without the headless browser.
- **Local images**: Embedded when published, so the page keeps working after the original files move or are deleted. Only threads with Full access can reference a local image by path; other threads embed it as a `data:` URI. Deleting the thread deletes its pages.
- **Preview browser**: Before publishing, agents check their visual with screenshots from Supaterm's own headless Chrome. The first preview on a machine downloads it (about 120 MB, shared with [remote browser tabs](./remote-access.md#browser-host-setup)). Pages publish without it.
- **Network restrictions**: Previews can load public resources such as CDN scripts, but block names that resolve to private or reserved addresses. If Clash or Mihomo fake-IP DNS makes CDN loads fail, inline the resource, add its host to `fake-ip-filter`, or switch that machine's proxy DNS to `redir-host`.

## MCP apps

MCP servers that support the [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) standard render interactive UIs below their tool calls. Codex and Claude support this for any MCP server you configure for them; Claude needs Claude Code 2.1.301 or newer. Other providers show these calls as ordinary tool calls.

- **Local previews** open directly in Supaterm on mobile when you tap a localhost link and the environment shares its localhost.
- **Safety**: Supaterm asks before an app calls a tool on its server that isn't marked read-only, and before every message it posts to the thread. On mobile, it also asks before opening other links or saving a file an app offers. An app that navigates away from its own page is stopped.
- **Session requirement**: Apps stay viewable after a turn ends, but using one needs the thread's agent running. If the app says it is unavailable, send a message in that thread first.
- **Full screen**: An app can open full screen right after you tap or click in it. Use the button in its top corner, or press `Esc` outside the app, to return it to the thread. On mobile, full screen opens the app again in its own screen, so unsaved app state starts over.
- **Context**: An app can note what you did in it, such as a filter you picked. Supaterm sends the latest note from each app with your next message.
