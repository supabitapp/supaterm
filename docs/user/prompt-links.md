# Prompt links

A prompt link opens Supaterm with a prefilled draft, which is useful for sharing prompts or adding one-click fixes to pull request comments.

Links **never** auto-send or change your permission mode, branch, or worktree. They only open a draft for you to review and send.

## Create a link

- **From the composer**: Open the command palette and choose **Copy prompt link** (or **Copy prompt link with repo and model** in a project with a recognized source control host).
- **From a sent message**: Click **Copy prompt link**.
- **By hand** (URL-encode the prompt, for example with `encodeURIComponent`):

```text
https://app.supaterm.com/new?prompt=Rate%20my%20swearing
https://app.supaterm.com/new?prompt=Fix%20the%20build&repo=owner/name&provider=codex&model=gpt-5.5
https://app.supaterm.com/new?pr=owner/name/123&prompt=Fix%20the%20failing%20check
```

| Parameter  | Description                                                       |
| ---------- | ----------------------------------------------------------------- |
| `prompt`   | Draft text (up to 8,000 characters). Required unless `pr` is set. |
| `repo`     | Repository: `owner/name` on GitHub, or a repository URL.          |
| `provider` | Provider ID (for example `codex` or `claude`).                    |
| `model`    | Model ID or name for that provider.                               |
| `pr`       | Pull request: `owner/name/123` on GitHub, or a pull request URL.  |

## How links open

Opening a link on app.supaterm.com shows the prompt first. Choose **Open in Supaterm** to open it in the desktop or mobile app, or **Get Supaterm** to install it.

- **No `repo`**: Opens a no-project draft on the machine you used last.
- **`repo`**: Opens in your most recent project for that repository (a fork counts only for its own owner), or offers **Clone** and **Use without project**.
- **`provider` / `model`**: Applied if you have that provider set up; otherwise your default model is used and Supaterm tells you.
- **`pr`**: Opens the thread linked to that PR on any connected machine. Without one, it prepares a new worktree draft on the PR branch after you confirm the checkout, because the checkout runs your setup script.
- **Thread prompt link** (`https://app.supaterm.com/<environment>/<thread>?prompt=…`): Prefills that thread's composer, and asks before replacing a draft you already typed.

`repo` and `pr` URLs work on any source control host Supaterm supports, such as GitLab or Bitbucket Cloud. A self-hosted Forgejo, Gitea, or Bitbucket Data Center server at an address like `git.example.com` works once you have a project from it and that project's machine is [signed in to the server](./source-control.md). Links to other hosts are refused, and a repository off GitHub is always shown with its host.

Supaterm strips invisible characters (such as zero-width and hidden tag characters), which can hide instructions for the agent, and warns you if a prompt contained them.
