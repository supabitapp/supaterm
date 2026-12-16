# Use Supaterm as your default browser

On macOS, you can set the Supaterm desktop app as your default web browser so links from other apps and HTML files from Finder open directly in Supaterm.

## Enable

Choose **Supaterm** in **System Settings → Desktop & Dock → Default web browser**. Switch back there anytime.

## How links open

- If the thread on screen has its browser panel open, the link opens there as a new tab. Otherwise Supaterm starts a new thread without a project, with the browser panel maximized on the page, so you can ask an agent about it right away.
- Pull request links for connected projects open in the pull request view when **Open pull requests in Supaterm** is on in **Settings → Chat → Diffs & pull requests**.
- [Prompt links](./prompt-links.md) to `app.supaterm.com` open as a draft.
- A link that launches Supaterm waits until the app has connected to its environment, then opens.
