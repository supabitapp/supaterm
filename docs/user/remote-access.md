# Remote access

Drive Supaterm from your phone, a browser, or another desktop app while your agents run on a host computer or server. The host must stay running and reachable while you work.

If you use more than one computer, put them in a [fleet](#fleet) so you pair each app once.

## Set up a host from the terminal

Run `supaterm up` on the machine where your agents will run. Encrypted Relay is on by default. Choose **Local network** only on networks you trust: direct LAN connections use plain HTTP, so someone on the network could read a pairing code or session token. Clear both to turn off remote access.

Supaterm installs or updates the [background service](./background-service.md) and shows the pairing command for each route. Run `supaterm pair` for Encrypted Relay or `supaterm pair --no-relay` for a direct link. Run `supaterm status` to see the configured choices, or `supaterm up` again to change them. A restart interrupts running turns.

On Windows and Linux, turn on **Settings → Labs → Keep running in tray** to keep the host available after you close the last window. On Linux, the desktop also needs a system tray.

## Pair through the Encrypted Relay

The recommended way to connect. It reaches your devices across networks without opening a port on the host.

- **Desktop host**: Open **Settings → Sharing & access → Pair a device**, choose permissions, and select **Create invitation**. Scan the QR code, copy the link, or enter the four words. All three share one invitation that works once and expires after five minutes. Quitting the desktop app stops its local server, so use the [background service](./background-service.md) for unattended access.
- **CLI / headless host**: Run `supaterm pair`. It activates the relay and prints a QR code, a link, and four words when available. Use `--words` to show only the words or `--ttl 5m` to create an independent link and QR code without replacing an open word invitation. Pass `--no-relay` to pair directly or `--tailscale` to pair through [Tailscale HTTPS](#tailscale-https). Run the `supaterm` CLI from the same release as the server, and pass `--base-dir <path>` when the server uses a custom Supaterm home.
- **Other devices**: Open **Connect an environment** in Supaterm. Scan the QR code in the mobile app or enter the four words on desktop or mobile. You can also paste an invitation copied from Supaterm or the CLI. For a separate server address and pairing code, choose **Address and code** on web, **Address or SSH** on desktop, or **Advanced** on mobile.
- **Pairing words**: Creating new words replaces the previous word invitation, including its QR code and link. A failed word check also ends that invitation. If the host cannot publish words, use the QR code or paste the invitation into Supaterm.
- **Browser**: Install the [Supaterm command line](./install.md) on the computer running the browser and run `supaterm relay-client`. Open the local URL it prints, paste the invitation from **Authorized clients → Copy for Supaterm** or from `supaterm pair` on the host, and keep the companion running while you work. It serves the browser client without starting agents on that computer.

The connection is encrypted end to end; the relay only forwards encrypted bytes, and a relay pairing never uses plain HTTP. Whenever the two devices can reach each other, they connect directly over the same encrypted connection, even with **Network access** off. A phone on the host's Wi-Fi needs the local network permission for that.

Anyone with one of the host's relay pairing links, even a used one, can learn the host's network addresses, but cannot sign in or read anything else. Turn **Encrypted Relay** off if those addresses must stay private.

If the relay is off, turn it on in **Settings → Sharing & access** or run `supaterm settings set publicRelayEnabled true`. To use your own iroh relay instead of Supaterm's, run `supaterm settings set irohRelayUrls <relay-url>` with its `https://` address. List several separated by commas; paired devices find the host on any of them, so it stays reachable while one is down. A [managed policy](./managed-policy.md#clients-and-the-encrypted-relay) can lock these settings or turn the relay off. If **Sharing & access** reports that another host is using the relay identity, the same Supaterm data is running on a second machine; turn **Encrypted Relay** off and on to bring it back to this host.

### Use your own pairing lookup service

If you run your own iroh relay, you can also host the pkarr service that lets a device find your computer from four words. On the host, set both addresses and create a new invitation.

```sh
supaterm settings set irohRelayUrls https://relay.example.com/
supaterm settings set irohLookupUrl https://lookup.example.com/pkarr
supaterm pair
```

On desktop or mobile, paste the entire invitation into the pairing words field, including the address after `@`. For example, `violin garden tiger lamp @https://lookup.example.com/pkarr`. **Copy words** includes the address. The device uses it for this invitation only. Older clients can scan the QR code or use the pairing link.

Use a lookup service that supports Supaterm’s WebSocket protocol for signed pkarr records. **Upgrade your service before updating your clients.** An HTTP-only pkarr service cannot handle new invitations. Keep HTTP PUT and GET enabled for older clients.

Enter an HTTPS address outside local development. Supaterm opens a secure WebSocket at `<lookup-url>/<key>?role=publish` on the host and `<lookup-url>/<key>?role=watch` on the joining device. If you use a reverse proxy, allow WebSocket upgrades on both routes.

To restore the default pairing service, run `supaterm settings set irohLookupUrl ""`. Hosts using Supaterm's relays still use Supaterm's directory to advertise their current relay. Hosts with custom relays skip that directory.

## Fleet

A fleet is a group of your own computers that trust each other. Pair an app once and it reaches every computer in the fleet, including ones you add later. Agents on any of the computers can work on the others, so you don't need to [link them](#link-another-environment) yourself.

Every computer and every paired app gets **full access to the whole fleet**. Add only computers and apps you would trust with all of them. A computer can be in one fleet at a time. Only you can change a fleet, in Settings or with the command line. Agents have no tool for it.

### Create a fleet and add computers

- **In Settings**: Open **Settings → Environments → Fleet** on web, desktop, or mobile and create a fleet on one computer. Invite another computer from there, then join with that invitation on the other one.
- **In a terminal**, such as on a headless server: Run `supaterm fleet create` on the first computer and `supaterm fleet invite` to add another. On the computer you are adding, run `supaterm fleet join` with the link or the four words. It shows which computers are in the fleet and asks before it joins. In a script, pass `--yes`.

```sh
supaterm fleet create
supaterm fleet invite
supaterm fleet join "violin garden tiger lamp"
```

Creating or joining a fleet starts Encrypted Relay if it is enabled. Any computer in the fleet can invite the next one. An invitation works once and expires after five minutes. Supaterm must be running on both computers, and they must reach each other over Encrypted Relay, Tailscale, or HTTPS. Computers don't join over a plain HTTP address on your local network.

Run `supaterm fleet list` to see the computers and apps and whether each one has access. Add `--json` for scripts.

### Pair an app with the fleet

Create an app invitation in **Settings → Sharing & access** on any computer in the fleet, or run `supaterm fleet invite --app` there. Scan the QR code, open the link, or enter the four words as you would for a single computer. The other computers then appear in the app by themselves.

An app that is too old for fleets pairs with only the computer that made the invitation. In a browser, a computer that is reachable only through Encrypted Relay needs [`supaterm relay-client`](#pair-through-the-encrypted-relay) running on the browser's computer.

### Sign out, remove, or hide

| To                                 | Do this                                                                                                                                                                                       |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign one app out of every computer | Remove the app in **Settings → Environments → Fleet**, or run `supaterm fleet remove <name>`. Your other apps stay signed in.                                                                 |
| Keep an app off one computer       | Revoke it in **Settings → Sharing & access → Authorized clients** on that computer. It keeps the rest of the fleet. Run `supaterm fleet allow <name>` on that computer to let it back in.     |
| Take a computer out                | Remove it from another computer in the fleet, or run `supaterm fleet leave` on the computer itself. It loses access to the others, and they lose access to it. Its projects and threads stay. |
| Stop showing a computer in one app | Hide it in that app. It stays in the fleet, and your other apps and agents still reach it.                                                                                                    |
| Reuse a computer that was removed  | Run `supaterm fleet forget` on it, then join again with a new invitation.                                                                                                                     |

If two members have the same name, use the ID from `supaterm fleet list`.

### When a computer is asleep or removals conflict

A computer that is asleep or offline learns about changes when it is back and reaches another computer or one of your apps. Until then it can still accept an app or computer you removed elsewhere. If you lose a device, check that the computers it could reach are awake.

When two computers remove each other, both lose fleet access. If they were the only computers, create a new fleet and pair again. Other conflicting decisions can put the affected members on hold while the rest of the fleet keeps working. Access comes back by itself if later changes settle the conflict. If it doesn't, leave the fleet on the computer that is on hold and join again, or pair the app again. Work on the computer itself isn't affected.

### What stays the same

Pairings with a single computer, limited invitations, guests, and SSH connections work as before and never gain fleet access. Removing a device from the fleet doesn't end a separate pairing it has with one computer, so revoke that under **Authorized clients** too.

If you already linked two computers, agents keep that link's limits even after both are in the fleet. To give them the fleet's access, forget the link in **Settings → Environments → Linked environments**.

A [managed policy](./managed-policy.md) that turns off linked environments or remote clients also keeps a computer out of fleets.

## Add a connection from a terminal

With the desktop app running on the receiving Mac or Linux machine, run either command in a local terminal on that machine, outside SSH. Put the entire link or all four words in quotes:

```sh
supaterm app connection add "<pairing-link>"
supaterm app connection add "violin garden tiger lamp"
```

The connection is saved in the desktop app. Manage or remove it in **Settings → Environments**.

## Name your environments

Environments use their machine's name. To rename one on every device, including the machine you are using, open **Settings → Environments** and choose **Rename…** from its menu. On mobile, open the machine in **Settings → Environments** and tap its name to rename it or its icon to change the icon. On the host, run `supaterm environment name "Big Box"` or set `"environmentName"` in its `userdata/settings.json`. Run `supaterm environment name --reset` to use the machine's name again.

## Get thread notifications on your phone

After pairing, see [Mobile notifications](./mobile-notifications.md) to turn on alerts, test delivery from each environment, and follow work on the lock screen.

## Pair over a LAN or private network

- **Desktop host**: Enable **Settings → Sharing & access → Network & server → Network access** (restarts the desktop app) and create an invitation. If you also use the relay, open **Other addresses** under **Authorized clients** to copy a direct link.
- **CLI host**: Run `supaterm up --lan` for background access, `supaterm serve --lan` for this terminal, or `supaterm serve --host <private-ip>` for a specific interface, then `supaterm pair --no-relay` to print a fresh link without restarting. A loopback address such as `127.0.0.1` only reaches the host itself. On a computer with the desktop app, the printed `supaterm://pair` link opens the app directly.
- **Browsers**: A pairing link opens the server's own web app, so the browser must reach that address. A browser opened over HTTPS cannot connect to plain HTTP addresses.
- **Custom certificate authority on Android**: Install the CA as a **CA certificate** in Android's security settings.
- **Session lifetime**: Apps paired with a link stay signed in while active; one unused for 30 days has to pair again. Browsers sign in again every 30 days.

Use a fresh one-time link for each new device. Copy the link before you leave **Settings → Sharing & access** on the device that created it.

### Reach one machine several ways

After pairing through the Encrypted Relay, you don't need to add a route for each network. Supaterm switches between **Direct** and **Relayed** automatically.

A machine can also have separate LAN, Tailscale, public URL, or SSH routes. Supaterm reconnects over the route that worked last, then moves to one higher in your list once it is connected. The Encrypted Relay comes last by default. To let other devices discover a separate LAN route, enable **Network access** on the host.

On web and desktop, open **Settings → Environments → Routes** on the machine to add, reorder, or remove routes. On mobile, open the machine under **Settings → Environments**. Hold a route to drag it, or tap it to see its address or remove it. A route your client will not use is marked **Not used** with the reason. If you see **Sign-in refused**, pair that address again with **Add route**. **Permissions** (**Your permissions** on mobile) shows what the route in use can do.

### Tailscale HTTPS

Supaterm can ask the Tailscale app on the host to serve it over HTTPS on your tailnet. Install Tailscale and sign in on the host and on the device you connect from. A relay pairing already connects directly over your tailnet when both devices have joined it, so Tailscale HTTPS is for browsers and for pairing without the relay.

- **Desktop host**: Enable **Settings → Sharing & access → Network & server → Tailscale HTTPS**. **Network access** can stay off. Turn Tailscale HTTPS off there to remove the route. It belongs to the tailnet you turned it on for: on another tailnet it pauses, and it returns when you switch back. To use it on the other tailnet, turn it off and on while you are there. The first tailnet keeps its route until you switch back and remove it with the command below. When the desktop app runs only its WSL backend, sign in to Tailscale on Windows and keep WSL localhost forwarding enabled.
- **CLI host**: Start the server with `supaterm serve --tailscale-serve`, or run `supaterm pair --tailscale` for a server that is already running. The link uses an address such as `https://machine.tailnet.ts.net/`. The route `pair --tailscale` adds persists across restarts; remove it with `tailscale serve --https=443 --set-path=/ off`. If port 443 is taken, choose another with `--tailscale-serve-port`.
- **Requirements**: Your tailnet needs [MagicDNS and HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates). On Linux, a non-root user needs Tailscale's [operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission). Without them, Supaterm still starts but cannot add the HTTPS route.

If your tailnet still lists an old `supaterm-<machine>` device from built-in Tailscale, remove it in the Tailscale admin console.

### Balance new threads across machines

On web and desktop with two or more machines switched on, enable **Settings → Environments → Load balancing** to choose a machine for new threads in projects grouped across environments. Set each machine to **Prefer**, **Normal**, **Less often**, or **Manual only**. Preferences are saved per client, existing threads stay where they started, and choosing a specific machine, branch, or worktree in the composer overrides **Auto balance**. Mobile keeps its manual environment selection.

### Machines that are often offline

A machine counts as often offline when its Supaterm server runs for less than 22 hours in two of the last three days. Between two machines with spare capacity, **Auto balance** favors the one that stays online, even if you set the other to **Prefer**. You can always pick a connected machine yourself.

When a laptop sleeps, threads and issues from your other machines still load. The laptop reconnects when it wakes.

## Desktop-managed SSH

In the desktop app, open **Settings → Environments → Connect an environment → Address or SSH → SSH** and enter a host or SSH alias such as `user@example.com`. Supaterm downloads its server to `~/.supaterm/runtime` on the Linux or Apple Silicon macOS host, starts or reuses a server, and manages the port forward. Projects, credentials, and agent work stay on the remote machine.

- The host needs `curl` or `wget`, `tar`, `sha256sum` or `shasum`, and [provider setup](./install.md#providers). Provider CLIs must be on a non-interactive login shell's `PATH` (check with `ssh user@example.com 'sh -lc "command -v claude codex"'`).
- Supaterm cannot answer a second sign-in prompt such as Duo. On macOS and Linux, enable `ControlMaster auto` with a `ControlPath` for the host in `~/.ssh/config`, run `ssh <alias>` in a terminal, then connect.
- Removing the connection stops a server Supaterm launched; a server that was already running is left alone. Revoke unused SSH sessions in **Settings → Sharing & access → Authorized clients** or with `supaterm auth session revoke <id>`.
- If you open the Supaterm app on the host while a server started over SSH uses the host's default Supaterm home, the app stops that server and takes over the home, and the SSH environment reconnects to the app's server. Running work is interrupted. A server from a newer Supaterm version is left running, and the app explains how to stop it.
- For Antigravity's Google callback on a remote host, see [remote sign-in](./providers-antigravity.md#set-up-antigravity).

## Browser on a remote environment

Browser tabs belong to the host, so you and your agents share them from any device.

- **Streaming and local loading**: Web and mobile stream tabs from the host. In the desktop app, tabs you open for a remote environment load locally and route `localhost` to the host, so the element picker, screenshots, and annotations work as they do locally. These tabs ignore your system proxy settings.
- **Port forwarding (desktop)**: Forward a host port to your computer's `localhost` with the forward button in the thread's **Servers** list or **Forwarded ports** in the command palette. ⌘-click (Ctrl-click on Windows and Linux) forwards and opens it in your browser. Forwards listen only on loopback, and anything on your computer can reach them.
- **Open on this device (mobile)**: Choose **Open on this device** on a streamed `localhost` tab, or long-press a `localhost` link in chat, to open the page in the phone's own browser view.
- In **Settings → Sharing & access**, select the environment you want to change and turn off **Preview tunnel** to disable port forwarding and **Open on this device**. A [managed policy](./managed-policy.md) can also disable it. Streamed tabs keep working.
- **Take control**: Choose **Take control** before typing into an agent's tab, and release it when you want the agent to continue. While you have control, clipboard, file pickers, dropdowns, and downloads work with your device.
- **Local servers**: The browser lists ports held by processes your terminals and agents started, as `http://localhost:<port>`. Set a project script's **Preview URL** for HTTPS or a specific path. Set `SUPATERM_PORT_DISCOVERY=0` in the server's environment (for example [`service.env`](./background-service.md#configure-the-service-environment)) to stop listing ports.

### Browser host setup

The first browser tab downloads a headless Chrome (about 120 MB, shared with [HTML renders](./html-renders.md)). Ubuntu 23.10 and later block its sandbox, and minimal images lack libraries and fonts. When that happens, the server says so and shows the command to run on the host:

```sh
sudo supaterm browser setup
```

It installs an AppArmor profile for Chrome's sandbox plus missing libraries and fonts, and is safe to run again (for example on a host restored from an image). Chrome cannot sandbox as root, so run the server as a non-root user. If you cannot, set `SUPATERM_SERVER_BROWSER_SANDBOX=0` in the server's environment and restart it; setting it in an agent's terminal does not change a running server.

## Link another environment

Computers in the same [fleet](#fleet) don't need links. Link environments when you want access in one direction only, or with limits.

When you pair a new server with full access in the desktop app or a local browser, Supaterm links it automatically. The server needs an HTTPS, Tailscale, or Encrypted Relay address.

Agents on your computer can start threads on the server and keep working after you close the app. Agents on the server don't get access to your computer.

If you connect over SSH, with limited access, or through `supaterm app connection add`, [link the machines manually](#link-machines-manually) to give agents access.

On web and desktop, open **Settings → Environments → Linked environments** to see where your agents can work. Links are one-way and don't chain. To change or revoke access, open the destination's **Permissions**. On mobile, open the source machine under **Settings → Environments**, choose **Linked environments**, and tap the destination. Choose **Link again** to change access or **Forget** to revoke it. Reconnecting or adding a route keeps the same permissions.

### Link machines manually

- On **web and desktop**, go to **Settings → Environments → Linked environments → Link**. Choose where the agents run, where they can work, and how much access they get. Select **Also link back** for access in both directions. To link several computers at once, choose **Link several…**. In **Map**, drag from one computer's **+** to another.
- On **mobile**, go to **Settings → Environments → Link several environments**. Choose the computer running the agents, select one or more destinations, then pick an access level. For two-way access, repeat with the computers reversed.
- In a **terminal**, run `supaterm environment link <address> --pairing-code <code> --access <mode>`. For multiple destinations, use `--from <file>` with one `<address> <pairing-code>` per line. Add `--relay-url <relay-url>` for each self-hosted relay the destination uses.

If you need a pairing code, get it from the destination. On older versions, turn on **Labs → Linked environments** on both computers first. Links expire after 30 days without use.

### What linked agents can do

Both the link's access level and the agent's thread mode limit what it can do. Below full access, agents can change only threads they started through the link. They also skip project setup scripts. Look for **From** and the source computer's name on those threads.

Agents can hand off work with `delegate_task` or ask you to link a computer in the thread. Marking the thread Done also marks the delegated thread Done unless someone is using it.

To run a project elsewhere, choose **Add to another machine** from the project's **Run on** menu. Pick the destination and any ignored files to copy to its checkout.

To revoke a link on the destination, go to **Settings → Sharing & access → Authorized clients**. Choosing **Forget** on the source also ends the session on the destination once it confirms.

### Read a linked machine's threads

Open a delegated task or a thread link that points to a linked machine to follow it live, read-only, without connecting to that machine. Choose **Connect to interact** to reply, approve, or stop it; with a full-access link this pairs in one step. Files, images, and published visuals stay on that machine until you connect directly.

### Continue a thread on another machine

Choose **Continue on another machine** from an idle thread's menu or the command palette (press and hold the thread on mobile), then pick the destination. If the project is missing there, choose **Add project and move** to clone it. An agent can also ask to move its thread. Pick the machine on the card and choose **Move** or **Not now**.

On a full-access link, check **Always allow moves to** before choosing **Move** to let agents on the source machine move threads to that destination without asking again. Supaterm still asks when it needs you to choose a machine or project. The move waits for the current turn to finish. Send a message before it starts to keep the thread here.

To change this permission, open **Settings → Environments** and expand the destination’s **Permissions**. If the destination has no Permissions row, use **Linked environments**. On mobile, open the source machine, choose **Linked environments**, tap the destination, and change **Automatic thread moves**. Linking the machines again resets the permission.

When both machines are up to date, review comments, terminal excerpts and page annotations move with the thread.

A **No project** thread continues in its own new folder under **No project** on the other machine. Update Supaterm on both machines first. The folder can hold up to 10,000 files and folders and 50 MiB. Files excluded by `.gitignore`, `.env` files and their variants, and `node_modules` stay behind. Links, special files, nested Git repositories, and names the other machine cannot store stop the move, and the original thread stays active.

A Git checkout continues in a new worktree with your unpushed commits, uncommitted edits, and new files. After either kind of move, the copy here becomes read-only and links to the destination thread.

- Ignored files such as `.env` stay behind, and scheduled tasks that send to the thread turn off; create them again on the destination. A long conversation arrives with its most recent messages.
- In a multi-repository project, commit and push changes in the other repositories before moving. The move carries only the main repository’s checkout.
- If the bundle exceeds 50 MiB, push the branch and retry. Moving a Git repository requires at least one commit.
- If the branch is already checked out on the destination, the new worktree starts at the incoming commit with a detached HEAD. The existing checkout stays intact. A diverged branch that is free to check out blocks the move.
- Commit and push changes inside submodules first; the destination checks them out from their remotes. Stage renames or deletions of Git LFS files and push new LFS content first; LFS files arrive as pointers.
- Let subagents finish or stop them first. If one that hit a usage limit resumes after the move, its result goes to the moved thread. While that machine is off, Supaterm keeps trying for about a week, then says so in the copy left behind. Unpushed subagent work travels as `supaterm/moved/…` branches. If the destination has one of those branches checked out at a different commit, switch that checkout to another branch before retrying.
- Over a link with less than full access, open the moved thread on the destination and choose **Make it a normal thread** to continue.
- If the connection drops mid-move, the thread stays locked while Supaterm keeps checking whether it arrived. If a check fails, choose **Release anyway** to continue here. The thread may then also be running on the destination.

## Manage or revoke access

Manage pairing links and client sessions in **Settings → Sharing & access → Authorized clients** on the host, or with `supaterm auth --help`. Revoking an unused link prevents new pairings. Revoking a paired device’s session disconnects it until you pair it again with a fresh link. If the device is in your [fleet](#sign-out-remove-or-hide), it loses only this computer until you allow it again. The desktop app on the host can sign back in to its own server automatically.

- **Scoped tokens**: Pass `--scope <scope>` (repeatable) to `supaterm pair`, `supaterm auth pairing create`, or `supaterm auth session issue`. The selected scopes replace the default permissions; each command's `--help` lists them. Without `--scope`, tokens get every permission, including managing access.
- A client that should not manage access must also go without `terminal:operate` and `orchestration:operate`, since a terminal or full-access agent on the host can reach it.
- `filesystem:read` allows browsing host files and viewing local changes; add `filesystem:write` to edit files. `source-control:write` covers Git and pull request changes made from the client, not what agents do.
- To change an existing client's permissions, pair it again with a fresh link carrying the scopes it needs. Reconnecting alone does not change them.
- Treat pairing URLs and codes as passwords. Keep them out of screenshots, logs, and bug reports.

## Desktop app as a remote only

Switch off **Settings → Environments → Local environment** in the desktop app to run with no local server, agents, terminals, WSL backend, or incoming connections while you keep driving paired environments and SSH hosts. Your projects, history, and saved connections are kept. Switch it back on to restart with your previous local settings. If a [background service](./background-service.md) on this computer uses the same Supaterm home, **Open in** and file reveal still run here.

## Connect an outside agent

Claude Code, Codex, and other agents Supaterm did not start can drive threads on an environment through its MCP server. See [Outside agents](./outside-agents.md).
