# Source control

Supaterm works with GitHub, GitLab, Forgejo, Gitea, Bitbucket Cloud and Data Center, Azure DevOps, GitCafe, Cursor Origin, Linear, and Jira Cloud to clone and publish repositories, review and merge pull requests, manage issues, and watch CI.

## Connect an account

Install Git and sign in on the machine running your Supaterm server (for a remote environment, the remote machine), then choose **Rescan Git and hosting integrations** in **Settings → Source control & issues**.

| Host                      | Setup                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GitHub**                | In order of precedence: 1) save a token in **Settings → Source control & issues → GitHub**, 2) set `GH_TOKEN` (`GH_ENTERPRISE_TOKEN` with `GH_HOST` for Enterprise) in the server's environment, or 3) sign in with [GitHub CLI](https://cli.github.com/) 2.81.0 or newer (`gh auth login`, with `--hostname` for Enterprise). When `gh` has several logins, expand **GitHub** in Settings to set a host default, choose an account per owner, or turn a host off.                |
| **GitLab**                | Install [GitLab CLI](https://gitlab.com/gitlab-org/cli) and run `glab auth login`. Images and videos uploaded to a private project's merge requests and issues load through this login on GitLab 17.4+; older versions show them as unavailable.                                                                                                                                                                                                                                  |
| **Forgejo / Gitea**       | Install [`fj`](https://codeberg.org/forgejo-contrib/forgejo-cli) (`fj --host https://your-server auth add-token`) or [`gt`](https://gitea.com/gitea/cli) 2.0 or later (`gt auth login --host https://your-server`). `gt` replaces the archived `tea`, so sign in again if you used `tea`. Supaterm prefers a matching `fj` login and falls back to `gt`; servers hosted under a URL subpath use `gt`. Use a full repository URL when you have several servers.                    |
| **Bitbucket Cloud**       | In **Settings → Source control & issues → Bitbucket**, save an **Access token** for one repository, project, or workspace, or an **Atlassian account email** with an **API token** (see [Bitbucket tokens](#bitbucket-tokens) for the access each needs). Or set `SUPATERM_BITBUCKET_ACCESS_TOKEN`, or `SUPATERM_BITBUCKET_EMAIL` with `SUPATERM_BITBUCKET_API_TOKEN`, in the server's environment or [`service.env`](./background-service.md#configure-the-service-environment). |
| **Bitbucket Data Center** | Save your **Server URL** and an **HTTP access token** in **Settings → Source control & issues → Bitbucket Data Center** (see [Bitbucket Data Center](#bitbucket-data-center)).                                                                                                                                                                                                                                                                                                    |
| **Azure DevOps**          | Install [Azure CLI](https://learn.microsoft.com/en-us/cli/azure/), run `az extension add --name azure-devops`, then `az login`.                                                                                                                                                                                                                                                                                                                                                   |
| **GitCafe**               | Save a token in Settings, set `CAFE_TOKEN` (and `CAFE_HOST` if needed), or run `bun install -g @gitcafe/cli` and `cafe auth login --host https://git.cafe/api`. Line comments are not supported yet; merging a stack lands it through GitCafe.                                                                                                                                                                                                                                    |
| **Cursor Origin**         | Install the [Origin CLI](https://cursor.com/docs/origin/cli) and run `origin auth login` (`origin auth setup-git` if cloning or pushing asks for a username). Origin repositories use HTTPS and are published privately. Repositories mirrored from GitHub keep their pull requests on GitHub.                                                                                                                                                                                    |

### Bitbucket tokens

- **Access token**: Create it in the settings of the repository, project, or workspace it should reach. It reaches nothing else. Give it read and write access to repositories and pull requests. A read-only token can show pull requests but cannot open, comment on, or merge them. For agents to read the logs of a failed pipeline, also give it read access to Pipelines; to run the pipeline again, write access too. To publish new repositories, use a workspace access token and also give it the `repository:admin` scope. A repository or project access token cannot publish.
- **Atlassian account email + API token**: The token reaches every repository your Atlassian account can. Click **Create an API token** under the API token field. It opens Atlassian's token page with the Bitbucket app, every scope Supaterm uses, and a 30-day expiry already selected. You can change the expiry before you create the token. The scopes are `read:user`, `read:workspace`, `read:repository`, `write:repository`, `admin:repository`, `read:pullrequest`, `write:pullrequest`, `read:pipeline`, and `write:pipeline` (each ending in `:bitbucket`). `admin:repository` is only needed to publish new repositories. `read:pipeline` lets agents read the logs of a failed pipeline, and `write:pipeline` lets them run it again; a token created without them keeps working for everything else. Use the same scopes for a token you set in the server's environment. A saved access token wins over the API token, so clear the **Access token** field when you switch to an API token.

> Note: Git `push` and `clone` still need Git SSH or HTTPS credentials on the server, separate from API tokens.

> Note: With several `gt` servers and no `fj` login, `owner/repo` and newly published repositories go to `gt`'s default server (`gt config set default_host https://your-server`). With several `gt` accounts on one server, pick one with `gt auth switch <user> --host https://your-server`. If an SSH remote uses a different host name than the server's web address, run `gt config set ssh_host <ssh-host> --host https://your-server`.

### Several GitHub accounts

If you have multiple `gh` logins, choose one for an organization or repository owner in **Settings → Source control & issues → GitHub**. To override that choice for one repository, open the project's **Source control** settings on web or desktop.

Supaterm uses these choices for its own GitHub reads and writes. A saved token or `GH_TOKEN` takes priority. Otherwise Supaterm tries the repository's login, the owner's login, the host default, then the active `gh` login. It skips logins you have signed out of. Git pushes still use your Git credentials.

On github.com and GHE.com, agents use the login you chose too, so their `gh` commands act as that account. These agents and repositories keep their own credentials.

- Repositories where you chose no login, or the login is no longer signed in.
- Hosts where Supaterm uses a saved token or `GH_TOKEN`.
- Grok Build and OpenCode, where one process serves several threads.
- GitHub Copilot, unless the instance sets `COPILOT_GITHUB_TOKEN`. In that case, `gh` uses the repository login and Copilot uses the token.
- GitHub Enterprise Server, where agents use the `gh` login for that host.
- A provider with its own `GH_TOKEN` or `GITHUB_TOKEN` in Settings.

After you change a login, Claude uses it from its next turn. Other agents keep the old one until their session restarts, so stop the thread first.

To set owner and repository rules, update the server and the client you use to edit them. On an updated server, changing the host default from an older client keeps those rules in place.

### Bitbucket Data Center

For a Bitbucket your company runs itself, version 8 or later. Bitbucket Cloud (`bitbucket.org`) has its own settings, and you can use both.

- **Server URL**: The address you open Bitbucket at, such as `https://git.example.com` or `https://example.com/bitbucket`. Use HTTPS to protect your token. If you enter an `http://` address, the token travels over the network unencrypted. The host can have any name. SSH remotes are recognized too, even when SSH uses another host name.
- **HTTP access token**: In Bitbucket, open **Manage account → HTTP access tokens** and create one with write access to repositories. Everything you do from Supaterm is done as the account the token belongs to. Creating repositories in a project also needs admin access to that project.

Name repositories as `PROJECT/repository`, or `~user/repository` for a personal one. Tasks show as unresolved comments, and resolving one completes the task. Supaterm connects to one Data Center server at a time.

## Show Git actions

Web and desktop hide **Git actions** by default, even after an update if you have no saved preference. To show the row, turn on **Git actions** in the thread details card's right-click menu or in **Settings → Appearance → Thread details**.

Once **Push** or **Commit & push** starts pushing, select **Cancel** to stop it. This keeps any completed commits and won't undo a push the remote already accepted.

## Start, clone, or publish a project

- **New project**: Choose **New project** in the command palette (`Cmd/Ctrl+K`) or under **Add Project** and type a name. Supaterm creates a Git repository in `~/.supaterm/projects` with a README, an icon, and a first commit, then opens a thread in it. Turn on **Create private repository** to also publish it to a host you are signed in to.
- **Clone**: Use **Add Project** to pick a hosting provider or paste a Git URL. A branch or file page copied from GitHub, GitLab, GitCafe, Codeberg, or Bitbucket also works. The project opens right away while the clone runs in the background, so you can draft your first prompt. When the host refuses the machine's SSH key, Supaterm clones over HTTPS instead; when GitHub refuses HTTPS credentials, it retries over SSH.
- **Clone into host folders**: Turn this on in **Settings → Threads** (or **Source control & issues** on mobile) for [ghq](https://github.com/x-motemen/ghq)-style `<host>/<owner>/<repo>` paths under **Add project starts in**.
- **Publish**: For a local repository without a remote, **Publish repository** in [Git actions](#show-git-actions) creates the hosted repository, adds it as `origin`, and pushes your commits.

## Review turn changes

The Diff pane shows each turn's own edits, the uncommitted changes, the whole branch against its base, and individual commits. See [Diffs and workspace files](./diffs.md).

## Create, review, and merge pull requests

- **Create**: Commit, push, and open pull requests from a thread's [Git actions](#show-git-actions). Supaterm can write commit messages, titles, and descriptions; choose **Repository conventions** or **Custom instructions** in **Settings → Source control & issues → Commits & pull requests**.
- **Review**: Open **Pull requests** to read changes, comments, checks, and commits, request reviewers, check out a branch, or merge. GitLab calls these merge requests. Line comments stay as drafts until you submit the review. If someone pushes while you review, choose **Load new commits** before merging or submitting.
- On web and desktop, choose **Approve** in the pull request header and confirm to submit an approval. If you have draft comments, finish the review to submit them together.
- When a GitHub branch requires a merge queue, merging a ready pull request adds it to the queue. Open the pull request to check its position or choose **Remove from queue**.
- **Saved views**: In Pull requests or Issues, choose **Save current view** to name your search, filters, and sort order. On mobile, tap a name above the list to switch views. Tap **…** for all saved views or to save another. On web and desktop, open **Views**. An asterisk marks changes to the selected view. Choose **Update saved view** to keep them, or select the view again to restore it. Views stay in the browser or app where you created them.
- **Mark files viewed**: Tick files off in the **Code** tab to collapse them. A file pushed to after you cleared it comes back as **Changed**. On GitHub these are GitHub's own viewed marks; for other hosts, your Supaterm server keeps them.
- **Mobile**: **Pull requests** lists reviews across your connected environments. Previously loaded lists, details, guides, and diffs stay readable offline. **Work on PR** opens a chat with the review attached and prepares a worktree from its branch when you send.
- **Quick actions and options**:
  - Turn on **Remove agent credits when merging** in **Settings → Source control & issues** to strip recognized agent co-author and generated-by lines from GitHub merge and squash commits. Human co-authors stay credited, and projects can override it.
  - On web and desktop, hold `Shift` in the GitHub pull request list, press **Close**, and drag across rows to close several. `Esc` cancels.
  - GitHub, GitLab, Azure DevOps, Forgejo, and Bitbucket Data Center support auto-merge. GitHub also supports approving waiting fork workflows and opening a revert pull request.
  - Azure DevOps comments must be edited on the host's site. Bitbucket Cloud cannot reopen a declined pull request.

A GitHub checkout with an `upstream` remote lists the upstream repository's pull requests. Run `gh repo set-default` in the checkout to list your own repository's instead.

### Review guides (beta)

Turn on **Review guides (beta)** in **Settings → Source control & issues** to add a **Guide** tab to pull requests. Choose **Write guide** to have Claude or Codex read the pull request in a temporary read-only checkout and write an ordered tour of the change. Stops marked **Look closely** need a maintainer's call, and mechanical changes are grouped at the end.

- Shape emphasis and ordering with **Review guide instructions** in the same settings; projects can override them. **Review guide model** picks the model.
- On web, select lines in a stop to add a review comment or ask an agent about that stop.
- Ask an agent to prepare guides for several pull requests and it starts them for you. After new pushes, choose **Rewrite guide** from the pull request's **⋯** menu.

## Linked pull requests and watching

A thread can link several pull requests, including ones from another repository on the same host. Creating one from Git actions, `gh pr create`, `glab mr create`, or an agent's `link_pull_request` call links it automatically. Manage links in **Linked items** or with **Link pull request to thread** in the command palette. For a custom review URL, give the agent the full URL, repository path, and numeric review ID. Without a supported hosting integration, the link is saved but its status is not tracked.

- **Agent pull request tools**: Agents can read, open, update, reply on, and merge pull requests in the thread's repository with your configured sign-in. A merge is refused if someone pushed since the agent last read the pull request.
- **Watch a pull request**: Ask the agent to watch or babysit a pull request, or turn it on in **Linked items**. The server checks every 2 minutes. For hosts such as Forgejo that report check results separately without live updates, it also polls running checks every 30 seconds. It wakes the agent when a check fails or waits for a maintainer's approval, when required checks pass (or pass again after a rerun it is waiting on), and on comments or reviews from someone else, conflicts, a merge-queue drop on github.com, cancelled auto-merge on GitHub, or a merge or close. A successful merge by the watching agent itself skips the wake-up.
  - A watched thread stays in **Working** while checks run, or until the pull request merges or closes when you asked the agent to act on it. It is never marked Done automatically.
  - Watching ends on merge or close, when you press Stop, when you mark the thread Done or archive it, after 10 comment-only wakes in a row, or after 8 failed reads in a row. In the thread details card, click the eye on a watched pull request to stop watching. Subagents cannot watch pull requests; the thread that delegated to them does.

## GitHub stacks

The Pull requests page shows each pull request's position in its GitHub stack.

- **Merge stack** merges the selected pull request and every open layer below it together, respecting branch rules and merge queues. While checks run, it offers **Auto-merge stack** instead.
- **Rebase stack** updates remote branches from bottom to top without changing your local checkout. It can rewrite history and restart checks.

## Issues

Open **Issues** from the sidebar's utility row or **Open issues** in the command palette to browse, filter, search, save views, comment, edit, and change the state of issues from GitHub, GitLab, Azure DevOps, Forgejo, Linear, and Jira Cloud. GitCafe issues can be browsed and searched but not changed. On mobile, Issues shares its tab with Pull requests; tap the title to switch.

- **Linear**: Connect an API key in **Settings → Source control & issues**, then pick one or more teams for each project. You can add several Linear accounts. Agents file new issues in the first team picked unless you name another. If no project binds Linear, an agent in any thread, including a No project thread, can open and update an issue by its full URL.
- **Jira Cloud**: Connect your site (`yourteam.atlassian.net`), account email, and an [API token](https://id.atlassian.com/manage-profile/security/api-tokens) in **Settings → Source control & issues**, then pick the Jira projects to show. Use **Add account** for another site or user. Issues move along their workflow's transitions; reactions and linked pull requests are not available, and new issues are filed as a Task. On a Jira Service Management issue, a comment starts as an **Internal note**; choose **Reply to customer** to send a public reply.
- **Secret references**: For Linear or Jira, you can pick a configured 1Password provider and enter the token's secret reference instead of the token.
- **Link to threads**: Choose **Link to this thread** on an issue opened beside a thread, or let the agent call `link_issue`, to keep it in **Linked items**.
- Changing issues over a remote connection requires the `source-control:write` scope.

## Troubleshooting

- **Signed out**: Run the host's CLI login on the server and rescan. For Bitbucket or saved tokens, check Settings or the server's environment variables.
- **GitHub sign-in cannot be verified**: Upgrade `gh` to 2.81.0 or newer, or save a token in Settings.
- **Push fails**: Check the Git remote's SSH or HTTPS credentials, which are separate from API access.
- **Fork pull request badge missing**: Set the branch's upstream with `git branch --set-upstream-to=<remote>/<branch>`.
- **A review cannot load**: Open it on the host's site while you resolve connectivity, permissions, or rate limits.
- **Background fetch or start from origin cannot authenticate, but `git fetch` works**: These fetches never prompt, so Supaterm clears `GIT_ASKPASS` for them. If a helper that never opens a dialog or waits for input supplies your credentials, set `SUPATERM_GIT_PRESERVE_ASKPASS=1` in the server's environment (for the background service, in [`service.env`](./background-service.md#configure-the-service-environment)).
