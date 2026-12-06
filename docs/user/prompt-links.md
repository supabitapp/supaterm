# Prompt links

A prompt link opens Supaterm with a prompt ready to send. Use one to share a prompt on social
media, or to put a one-click fix in a pull request comment.

A link never runs anything. It opens a draft. You read the prompt, then press Send. A link cannot
change your permission mode, branch, or worktree. Your own defaults apply.

## Make a link

Open the command palette and choose **Copy prompt link**. It copies the draft in the composer.
When the project has a recognized source control host, **Copy prompt link with repo and model**
also adds the repository and the model you picked. Sent messages have a **Copy prompt link**
button too.

You can also write a link by hand:

```
https://app.supaterm.com/new?prompt=Rate%20my%20swearing
https://app.supaterm.com/new?prompt=Fix%20the%20build&repo=owner/name&provider=codex&model=gpt-5.5
https://app.supaterm.com/new?pr=owner/name/123&prompt=Fix%20the%20failing%20check
```

| Parameter  | Meaning                                                                       |
| ---------- | ----------------------------------------------------------------------------- |
| `prompt`   | The prompt. Required, except on pull request links. At most 8,000 characters. |
| `repo`     | A repository, as `owner/name` on GitHub or a repository URL.                  |
| `provider` | A provider such as `codex` or `claude`.                                       |
| `model`    | A model of that provider, by its id or name.                                  |
| `pr`       | A pull request, as `owner/name/123` on GitHub or a pull request URL.          |

Encode the prompt for a URL. In JavaScript, use `encodeURIComponent`.

## Open a link

On app.supaterm.com, the link first asks where to open it: the desktop or mobile app, this browser
when it is connected to a machine, or the download page. Select **Remember my choice** to skip
this step next time.

- **No `repo`**: the draft opens without a project, on the machine you used last.
- **`repo`**: the draft opens in your most recently used project for that repository. A fork
  counts only for its own owner. When you do not have the repository, choose **Clone** or **Use
  without project**.
- **`provider` and `model`**: used when you have that provider set up. Otherwise your default
  model is used, and Supaterm tells you.
- **`pr`**: opens the thread linked to that pull request on any connected machine, with the prompt
  in its composer. When no thread is linked, the draft goes on the pull request branch in a new
  worktree. Supaterm checks the code out only after you confirm, because the checkout runs your
  setup script on it.

`repo` and `pr` URLs work on any source control host Supaterm supports, such as GitLab or Bitbucket
Cloud. Links to other hosts are refused, and a repository off GitHub is always shown with its host.

A thread link with a prompt, such as `https://app.supaterm.com/<environment>/<thread>?prompt=…`,
puts the prompt in that thread's composer. If you already typed a draft there, Supaterm asks
before it replaces it.

Supaterm removes characters you cannot see, such as zero-width and hidden tag characters, because
they can hide instructions for the agent. When a prompt had them, Supaterm warns you that it may be
malicious.
