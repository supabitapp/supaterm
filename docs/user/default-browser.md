# Use Supaterm as your default browser

On macOS, you can set the Supaterm desktop app as your default web browser so links from other apps and HTML files from Finder open directly in Supaterm.

## Enable

Choose **Supaterm** in **System Settings → Desktop & Dock → Default web browser**. Switch back there anytime.

## How links open

- [Thread links](./outside-agents.md#thread-links) from other apps take you directly to the linked thread.
- Ordinary web pages open in a new tab if the current thread's browser panel is open. Otherwise Supaterm starts a new thread without a project and maximizes the browser panel so you can ask an agent about the page.
- Pull request links for connected projects open in the pull request view when **Open pull requests in Supaterm** is on in **Settings → Diffs & pull requests**.
- [Prompt links](./prompt-links.md) to `app.supaterm.com` open as a draft.
- A link that launches Supaterm waits until the app has connected to its environment, then opens.
