# Remote access

Connect a phone, browser, or another desktop app to Supaterm running on a different
machine. That machine must stay running and reachable while you work.

## Pair through the Encrypted Relay

Connect across networks without opening a port on the host. On the machine
running your agents, open **Settings → Sharing & access** and create a pairing link.
**Encrypted Relay** is enabled by default. If you turned it off, enable it first.
The relay connects when you create the first link;
the app waits until it is ready before making the link available. Paste that link into
**Add environment** on another desktop or mobile client, or scan it with the
mobile app. The host can keep **Network access** off. Clients show a relay
connection by a three-word name, such as `amber-falcon-river`, and the host's
**Sharing & access** settings show the same name once it connects.

On a host you reach only over SSH, print a relay pairing link there:

```bash
supaterm pair
```

The command activates the relay before printing the link. Pass `--no-relay` to
pair directly, or `--tailscale` to pair through [built-in Tailscale](#built-in-tailscale) or,
when that is off, [Tailscale app HTTPS](#tailscale-app-https). Run the `supaterm` CLI from the
same Supaterm release as the server.

If Encrypted Relay is off, enable it from the terminal before creating the link:

```bash
supaterm settings set publicRelayEnabled true
```

Use `supaterm settings set publicRelayUrl <relay-url>` when the host should use a
different `ws://` or `wss://` relay service. Run `supaterm settings list` to see
the supported settings and accepted values, or `supaterm settings get publicRelayEnabled` to
check the effective value. On a machine with a
[managed policy](./managed-policy.md#clients-and-the-encrypted-relay), the
administrator can lock these settings or turn the relay off. Pass
`--base-dir <path>` when the server uses a custom Supaterm home. When no home is configured, a linked worktree uses its
own `.supaterm` directory.

For browser access, install the [Supaterm command line](./install.md) on the
computer running the browser, then start its companion:

```bash
supaterm relay-client
```

Open the local URL it prints and paste your relay pairing link. Keep the
companion running while you work. It serves the browser client without starting
agents or an environment on that computer. Browser previews, media, downloads,
and WebSockets use the same encrypted tunnel. A relay address must be paired
inside the app; opening it as a website does not load Supaterm.

The host and client encrypt the connection end to end. The relay forwards
encrypted bytes, including HTTP requests. When the host has **Network access**
on and both devices share a network or tailnet, a relay pairing connects to the
host directly over the same encrypted connection and skips the relay. A relay
pairing never connects over plain HTTP; pair with `supaterm pair --no-relay`
when you want that.

Pairing permissions and authorized client revocation work as they do for direct
connections. Turning off **Encrypted Relay** closes relay connections; turning it
back on lets already authorized clients reconnect. The host must stay running
and have internet access. After the first activation, the host reconnects
automatically when Supaterm starts while **Encrypted Relay** is enabled.

New pairing links carry the configured relay server to the clients that pair
with them. Automatically learned relay routes follow a server change through a
working connection; routes paired explicitly through relay need a new link. If **Sharing & access** reports that
another host is using the relay identity, the same Supaterm data is running on a
second machine. Turn **Encrypted Relay** off and on to bring the relay back to this
host.

## Add a connection from a terminal

With the desktop app running on your receiving Mac or Linux machine, run:

```bash
supaterm app connection add "<pairing-link>"
```

Replace `<pairing-link>` with the full URL created in **Settings → Sharing & access** or by `supaterm pair` on the host.
The command pairs and saves the connection in your local desktop app. Run it
on the receiving machine, outside an SSH session. Manage or remove the saved
connection in **Settings → Environments**.

## Name your environments

Environments use their machine's name. To rename one on every device, choose **Rename…** from its menu in **Settings → Environments** (for the machine you are on, its menu in **Settings → Sharing & access**), run `supaterm environment name "Big Box"` on the host, or set `"environmentName"` in its `userdata/settings.json`. On mobile, edit **Name** in the environment's details. Connected devices show the new name right away. Run `supaterm environment name --reset` to use the machine's name again.

## Pair over a LAN or private network

Use direct pairing when the other device can reach the host's network address.

On a desktop host, open **Settings → Sharing & access**, enable **Network access**,
then create a pairing link using an address the other device can reach. Changing
network access restarts the desktop app. You can turn it off in the same place.

For a command-line host, replace `<private-ip>` with the host's LAN or tailnet
address:

```bash
supaterm serve --host <private-ip>
```

If a server is already running, generate a fresh link without restarting it:

```bash
supaterm pair --no-relay
```

Scan the QR code on your phone or paste the pairing URL into **Add environment**
in the receiving app. Connection settings are under **Settings → Environments**
on web and desktop and **Settings → Environments** on mobile. A loopback address
such as `127.0.0.1` reaches only the device opening the link.

On a computer with the desktop app, you can open the printed `supaterm://pair`
app link instead. The desktop app asks you to confirm the server address, then
adds it.

If your HTTPS endpoint uses a certificate from your own certificate authority,
install that CA on Android as a **CA certificate** in its security settings; the
Android app then trusts it.

Pairing links include alternative host addresses when available. The in-app
scanner and **Add environment** can use a reachable alternative when the main
address is unavailable, including when pairing a new device away from the LAN.
Older links can use another saved route when the main address belongs to one
saved machine. Each alternative must identify the intended environment before
receiving the token. A phone camera opening an unreachable LAN URL in a browser
cannot load the app to try those alternatives; use the in-app scanner or paste
the link instead.

Pairing authorizes that device for future connections. Use a fresh one-time link
for each new device; you do not need the original token to reconnect. An app
paired with a link or `supaterm pair` stays signed in while you keep using it,
until you revoke it in **Settings → Sharing & access** on the host. One unused
for 30 days has to pair again. A browser, or an app paired with the link the host
prints when it starts, signs in again every 30 days. Links
created in Settings can only be copied from the client that created them while
its **Sharing & access** page stays open. If you leave or reload that page, create
another link to share.

### Reach one machine several ways

A saved machine can keep several routes, including LAN, Tailscale, a public URL,
and SSH. To add one, choose **Add route** from its route list. A pairing link for
a saved machine is refused when it comes from an address that machine does not
have yet, unless one of its saved routes confirms the machine during pairing.
Pairing again over an address the machine already has still works.

Supaterm also learns the LAN and Tailscale addresses reported by a paired
machine. A relay pairing doesn't use plain HTTP addresses; it reaches the host
directly through its encrypted connection instead. The route list marks a saved
route your client won't use as **Not used**, with the reason. Desktop, mobile,
and browser clients using the local companion also learn its relay address once
relay is activated, without rescanning. On a fresh
host, create the first relay pairing link to activate it;
clients already connected directly do not need to scan that link.
Enable **Network access** on the host to make its LAN address available.
Learned routes use the existing pairing and disappear when the host withdraws
them or you remove the pairing they came from.

Your client needs a working connection to receive new addresses. If its only
route is relay and the host moves to another relay server, pair again or connect
through another saved route to learn the change.

Routes are tried in your saved preference order. Relay is last by default;
moving it higher makes it take priority over the routes below it.
Supaterm checks every route at once, including relay, and prefers the
highest-priority route that answers.
Supaterm checks for a preferred route when your network changes, when you return
to the app, and periodically while using a fallback.
A route whose machine refused this device's sign-in is marked **Sign-in
refused**; pair that address again with **Add route** to use it.
A browser opened over HTTPS needs HTTPS routes; it cannot connect to plain HTTP
LAN addresses.

On web and desktop, open the machine's routes in **Settings → Environments** to
reorder or remove them. On mobile, open the machine under
**Settings → Environments** and choose **Edit**. Learned routes can be reordered,
but removing their saved pairing also removes the addresses learned through it.

Tailscale shares its `100.64.0.0/10` address range with other VPNs. An address
in that range shows as VPN unless the machine confirms it belongs to Tailscale.

Open **Permissions** next to **Routes** in web or desktop, or **Your permissions**
in the mobile route details, to see what your current connection can do on that
environment. For a remote environment, this is in its route details. Permissions
shown there apply only to the route marked **In use**; other routes are not
checked. Direct pairing and Supaterm Connect have separate sessions and may grant
different permissions.

### Balance new threads across machines

Auto balance is off by default. On web and desktop, enable it in
**Settings → Environments → Load balancing** to automatically choose a machine for
new threads in projects grouped across connected environments. The section
appears once two or more machines are switched on.
Each machine starts at **Normal**. Choose **Prefer** to favor it when it has CPU and
memory available, **Less often** to reduce its share, or **Manual only** to exclude
it from automatic selection. These are preferences, not fixed traffic percentages.
Preferences are saved separately in each client.

The composer checks eligible machines when choosing a draft's environment, then keeps
that choice stable. Choose **Auto balance** again to check current resources, or choose
a specific machine to override it. Choosing a branch or worktree also keeps the draft
on that machine. Existing threads stay where they started. Auto balance selects an eligible
machine even when all are busy and prefers machines with spare capacity. If no usable
resource readings are available, machine preferences determine the selection. A machine
set to **Manual only** remains excluded. Mobile keeps its manual environment selection.

### Built-in Tailscale

Supaterm can join your tailnet itself, so the machine running it doesn't need
the Tailscale app. It appears in your tailnet as its own device, named
`supaterm-<machine>` unless you choose another name.

1. Open **Settings → Sharing & access → Built-in Tailscale** for the machine you
   want to reach, check **Machine name**, and turn on **Serve over Tailscale**.
2. Choose **Sign in…** and sign in with the account the machine should belong to.
   If your tailnet requires device approval, approve it in the Tailscale admin
   console.
3. On your phone or another computer, sign in to the Tailscale app with an account
   that can reach this machine, then pair it with a pairing link as usual. The
   **Address** row shows where to find it, such as
   `https://supaterm-machine.tailnet.ts.net/`.

Devices you connect from still need the Tailscale app. Pairing still decides what
each device can do; Tailscale only decides who can reach the machine. **Limit
access to your Tailscale account** is on by default, so only that account can
reach the machine. Turn it off to let your tailnet's access rules decide. To let
other accounts in too, add their logins to `tailnet.allowedLogins` in the server's
`settings.json`; **Limit access** lists them, and you can remove them there.

To use your own control server, such as Headscale, run
`supaterm tailscale on --control-url <url>`. Run it with `--control-url ""` to go
back to Tailscale's.

HTTPS needs MagicDNS and HTTPS certificates turned on for your tailnet; see
[Tailscale's HTTPS setup](https://tailscale.com/docs/how-to/set-up-https-certificates).
Turning them on publishes the machine's name in public certificate logs. Without
them, apps paired through the Encrypted Relay can still connect directly over the
tailnet, but browsers can't.

Tailscale app HTTPS, an older option, is gone. A route it or an older
`supaterm pair --tailscale` added stays in the Tailscale app until you remove it with
`tailscale serve reset`.

Turning **Serve over Tailscale** off keeps the sign-in for next time. **Sign out…**
removes this machine's sign-in. Renaming the machine gives it a new address, so
routes saved under the old name stop working.

Tailscale signs a machine out when its key expires, every 180 days by default. To
keep this machine signed in, choose **Turn off key expiry in Tailscale**, find the
machine on the Machines page, and choose **Disable key expiry**. Only a tailnet
admin can do that. Supaterm also tells you when built-in Tailscale needs you to
sign in, is waiting for an admin to approve the machine, or has stopped. It shows
the alert in the app, and as a system notification too when notifications are on
for threads.

On a machine with a [managed policy](./managed-policy.md#clients-and-the-encrypted-relay),
built-in Tailscale runs only when the policy allows remote clients, and the policy
can lock any of these settings.

From a terminal:

```bash
supaterm tailscale on --hostname studio
supaterm tailscale login
supaterm tailscale status
```

### Tailscale app HTTPS

This older option uses the Tailscale app already installed on this machine.
Join both devices to the same tailnet. In the desktop app, enable **Tailscale
app HTTPS** in **Settings → Sharing & access**. **Network access** can stay off; Tailscale
reaches the backend on this machine. Turn it off there to remove that route.
When the desktop app runs only its WSL backend, sign in to Tailscale on Windows and keep WSL
localhost forwarding enabled.

Your tailnet needs MagicDNS and HTTPS certificates enabled; see
[Tailscale's HTTPS setup](https://tailscale.com/docs/how-to/set-up-https-certificates).
On Linux, Supaterm also needs permission to manage Tailscale; see
[operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission)
for non-root users. If any of these is missing, Supaterm still starts but can't
add the HTTPS route.

To start a command-line server with Tailscale HTTPS:

```bash
supaterm serve --tailscale-serve
```

For an already-running server:

```bash
supaterm pair --tailscale
```

The pairing link uses an address such as `https://machine.tailnet.ts.net/`.
The mapping created by `pair --tailscale` persists across restarts. Remove its
default-port mapping with:

```bash
tailscale serve --https=443 --set-path=/ off
```

If that port is already in use, choose another with
`--tailscale-serve-port`. See `supaterm pair --help` for other pairing options.

### Pairing links in a browser

A pairing link opens the server's own web app, so the browser must reach that address. For an
Encrypted Relay connection in a browser, use the [local companion](#pair-through-the-encrypted-relay).
Older `app.supaterm.com/pair` links open the desktop app instead. On mobile, paste them into
**Add environment**. An IP address entered there without a scheme uses HTTP, so include `https://`
when your server uses HTTPS.

## Desktop-managed SSH

In the desktop app, open **Settings → Environments → Add environment**, choose
**SSH**, and enter a host or SSH alias such as `user@example.com`. Supaterm starts
or reuses a server there and opens the port forward for you. Projects, provider
credentials, and agent work stay on the remote machine.

The remote host must be Linux or an Apple Silicon Mac with `curl` or `wget`,
`tar`, `sha256sum` or `shasum`, and [provider setup](./install.md#providers).
The first launch downloads Supaterm's server to `~/.supaterm/runtime` on the host, so
it takes longer than later ones.
Provider CLIs must be on the `PATH` of a non-interactive login shell there;
check with:

```bash
ssh user@example.com 'sh -lc "command -v claude codex"'
```

Supaterm cannot answer a second sign-in prompt such as a Duo code. On macOS and
Linux it can reuse a connection you signed in to in a terminal instead: turn on
connection sharing for the host in `~/.ssh/config`, run `ssh <alias>`, then
connect. When that connection closes, sign in again in a terminal and retry.

```ssh-config
Host <alias>
  ControlMaster auto
  ControlPath ~/.ssh/cm-%C
  ControlPersist 8h
```

If SSH reconnecting fails after an app update, retry the launch once. Removing
the connection stops a server that Supaterm launched; a server that was already
running is left alone.

If you open the Supaterm app on the host itself while a server started over SSH
is using the host's default Supaterm home, the app stops that server and takes
over the home, and the SSH environment reconnects to the app's server. Work
running on the stopped server is interrupted. A server from a newer Supaterm
version keeps running, and the app explains how to stop it.

Each desktop app keeps one session on the host for its SSH connection and reuses
it when it reconnects. Revoke sessions you no longer use in **Settings →
Sharing & access** on the host, or on a headless host with `supaterm auth session list` and
`supaterm auth session revoke <id>`. A desktop that can still sign in over SSH pairs
again on its next connect.

For Antigravity's Google callback on a remote host, see
[remote sign-in](./providers-antigravity.md#sign-in-from-a-remote-device).

## Browser on a remote environment

Browser tabs belong to the environment, so you and your agents see the same
tabs from any device. The desktop app shows its own environment's tabs
directly. Every other device, and the desktop app for other environments,
streams them from the host. Agents keep using them while no device is
connected, and `localhost` addresses reach servers on the host.

A tab you open yourself in the desktop app for another environment loads on
your computer instead, so the element picker, screenshots, and annotations work
as they do locally. Its `localhost` addresses still reach servers on the host,
over the connection the app already has, whichever way you connected. If the
host cannot be reached, the tab shows a connection error; a `localhost`,
`127.0.0.1`, or `[::1]` address never opens a server on your own computer.
Other names that point at your computer, such as `/etc/hosts` entries, still
do. These tabs ignore your system proxy settings, so they can't reach a host
you connect to only through a proxy or over HTTPS with a privately issued
certificate. The web app keeps streaming.

The desktop app can also forward a port on the host to your computer, so any
app there, such as your own browser, `curl`, or a database client, reaches it
at `localhost`. Use the forward button on a server in the thread's **Servers**
list, or **Forwarded ports** in the command palette, where you can also type
any port number and stop forwards. A forward keeps the host's port number
unless that port is taken on your computer, in which case it uses a free one
and shows it. Forwards end when you stop them or quit the app. ⌘-click
(Ctrl-click on Windows and Linux) on a remote server forwards it and opens it
in your browser.

A forwarded port behaves like a server running on your computer: anything on
your computer can reach it, including web pages open in your browser, so a
forwarded service is exposed the same way a local dev server is. Forwards
listen only on your computer's loopback, never on your network. On Linux they
accept only apps running as your user; on macOS and Windows, other users signed
in to the same computer can reach them too.

Opening a remote `localhost` link from chat or a terminal in the desktop system
browser starts or reuses a port forward. In the web app, the link uses the
host’s private network address when reachable. Over Encrypted Relay, these
links open in the host’s browser.

On iPhone, iPad, and Android, a tab showing one of the host's `localhost` pages
has **Open on this device** in its menu. So does a long press on a `localhost`
link in a chat. It opens the page in the phone's own browser view, at the same
`localhost` address, so it scrolls and responds to touch natively. Like the
desktop app, it never opens a server on the phone itself. The streamed tab
stays where it was, and agents keep using it. Each host keeps its own cookies
and site data on the phone. On iPhone and iPad the page runs under a stand-in
address while the address bar shows `localhost`, so browser features that need
a secure page, such as the clipboard or service workers, aren't available there.

All of this rides the host's preview tunnel. Turn off **Settings → Sharing &
access → Preview tunnel** on the host to stop other devices from loading its
`localhost` pages themselves: port forwarding and **Open on this device** go
away, and open tunnels close. Tabs keep working by streaming from the host, so
anyone who can use the host's browser tabs can still view its `localhost` pages
there. An administrator can also turn it off with a
[managed policy](./managed-policy.md#preview-tunnel).

The first tab downloads a headless Chrome, about 120 MB, into the Supaterm home. It
is the same browser [HTML renders](html-renders.md) use, so a host downloads it
only once. Some Linux hosts need [setup](#browser-host-setup) before it can
start.

Agent tabs have separate storage and share a Chromium process. Take control before
typing into an agent's tab, then release control when you want the agent to
continue. Read-only connections can watch without changing the page.

While you have control, the tab works with your device: text the page copies or
cuts goes to your clipboard, a file picker on the page opens your device's
picker, a dropdown on the page shows its options on your device, and a finished
download is offered for you to save. Popups such as sign-in windows open as
their own tabs. Downloads stay on the host until the tab closes. Audio does not
play on your device.

On a phone, choose **Open separate preview window** from the tab's **More**
menu to keep watching in picture-in-picture over other apps.

### Local servers

The browser lists ports held by processes your terminals and agents started.
Supaterm reads which process holds each port and never connects to it, so a
listed port opens as `http://localhost:<port>` and might not be a web page. For
an HTTPS server or a specific path, set the **Preview URL** on the project
script that starts it; Supaterm checks that address and opens it as written.

To stop listing ports, set `SUPATERM_PORT_DISCOVERY=0` in the environment that
starts the Supaterm server, such as
[`service.env`](./background-service.md#configure-the-service-environment) for
the background service, and restart it. Script preview URLs still appear.

### Browser host setup

macOS, Windows, and Linux desktops run the browser as is. Some Linux hosts need
one-time setup: Ubuntu 23.10 and later block the sandbox the browser runs in,
and minimal images and containers lack libraries it loads. When that happens,
the server says so at startup, and browser tabs and HTML previews show the
command to run on the host:

```sh
sudo supaterm browser setup
```

The server shows the exact line for how you started it, and keeps your `PATH`
when you started it with `npx` and Node is installed only for your user. Where `supaterm` is not on your `PATH`, such as with only the
desktop app installed, it names the full path of the app's own `supaterm` instead. It allows Chrome's sandbox with an AppArmor profile and installs
any missing libraries and system fonts with apt; pages that load without text
can mean the host has no fonts. It is safe to run again, and each run reloads
the AppArmor profile: run it again if the browser reports a blocked sandbox on a
host restored from an image or snapshot, where the profile can be on disk
without being loaded. Without `sudo`, it only reports what it would change.

The browser runs in Chrome's sandbox by default. Chrome cannot start that sandbox
as root. If your Supaterm server runs as root, run it as a nonroot user to keep
sandboxing enabled. `supaterm browser setup` does not fix this root restriction.

If you need to run as root, or cannot enable the sandbox on your host, set
`SUPATERM_SERVER_BROWSER_SANDBOX=0` in the **Supaterm server's environment** and restart
the server. This disables Chrome's sandbox. For a manual launch:

```sh
SUPATERM_SERVER_BROWSER_SANDBOX=0 supaterm serve
```

For a systemd service, add `Environment=SUPATERM_SERVER_BROWSER_SANDBOX=0` under
`[Service]` in its configuration, run `sudo systemctl daemon-reload`, then restart
your Supaterm service. Setting the variable in an agent's terminal does not change the
environment of an already running Supaterm server.

## Connect an outside agent

Claude Code, Codex, ChatGPT and other agents Supaterm did not start can drive
threads on an environment through its MCP server. See
[outside agents](./outside-agents.md) for setup.

## Link another environment

Link two machines, such as your laptop and a VPS, and agents on one can work on
the other: launch, message, wait on and stop its threads, answer their
questions, and manage its queues, projects and scheduled tasks.

Each link goes one way. Linking your laptop to a VPS lets agents on the laptop
work on the VPS; the VPS's agents cannot reach the laptop unless you also link
from the VPS. The pairing code the link uses is the VPS's consent, so only
someone who can create pairing links there can set one up.

The quickest way, on web and desktop, is on the machine being worked on: in
**Settings → Environments**, open that saved environment's **Permissions** and
pick what agents on each of your other connected machines may do there, or
**Off** to forget that link. This app makes the pairing code itself when it is
connected to that machine with a session that manages access there. Picking
another level links again with a new code; the old session stays in that
machine's **Sharing & access** until you revoke it there.

When this app cannot make the code there, because it is not connected to that
machine or may not manage access on it, another of your connected machines that
links to it at full access gets the code instead, and **Permissions** names
that machine. Your session on that machine must manage access there and already
have the access you pick. The source machine then connects to the target
itself. You can revoke the new link on either end.

Enable **Settings → Labs → Linked environments** on the machines you link from
to see their linking controls. On web and desktop, **Settings → Environments**
shows your machines on a map
when the window is wide enough. Select a machine to see its saved routes,
outgoing links, and the machines that link to it. Drag from a machine's **+**
to another machine to link them, or switch to **List** and choose **Link**.
Choose **Also link back** if agents need access in both directions.

Choose a machine by name to use a pairing code from it or from an intermediary
with a full-access link. For an address you enter yourself, paste a code from
that machine's **Settings → Sharing & access**. An Encrypted Relay address works
even when the machine has no public address. If this app connects over SSH,
the source machine needs an address it can reach itself. For a tunnel you
opened on the source machine, use its forwarded loopback address in the CLI.

Choose **Link several…** to link multiple connected machines from one source.
Each result shows which machines linked and which need another attempt. On
mobile, open **Linked environments** and choose **Link several machines**.

To run a project on another connected machine, open the project's **Run on**
menu and choose **Add to another machine**. Pick the destination and any ignored files
you want to copy to its checkout.

From a terminal, use
`supaterm environment link <address> --pairing-code <code> --access <mode>`.
For a batch, use `supaterm environment link --from <file> --access <mode>` with
one `<address> <pairing-code>` per line. Use `--from -` to read from standard
input. You can rerun the file after correcting a failed entry. Existing links
keep their access. For a self-hosted relay, add `--relay-url <relay-url>`.

You can also ask an agent to link a machine by name, such as "delegate this to
my vps", or mention the machine with `@` in the composer. The agent shows a card
in the thread where you pick the machine the same way and the access, then
approve. An address the agent gives that this app does not know for one of your
machines also needs a pasted code. Paste one only for an address you trust,
since Supaterm sends the code there.

- The access you pick is the most agents from this machine may do there. An
  agent also never gets more there than its own mode here.
- Threads a link starts are marked **From** and this machine's name there.
- A full-access link works there like that machine's own agents. Below full
  access, the link's agents can change only threads it started, not that
  machine's own threads, projects or settings, and they skip its project setup
  scripts.
- The link shows up in that machine's **Settings → Sharing & access** like any
  outside agent, and can be revoked there. **Forget** on this machine also ends
  it there when that machine confirms it. If it can't, such as when it is
  offline or on an older Supaterm, Forget says so; revoke it in that machine's
  Sharing & access.
- A link stays valid while agents use it. One unused for 30 days expires, as
  does one to a machine on an older Supaterm after 30 days; pick its access
  again in that machine's **Permissions**, or link again with a new pairing
  code.

An agent can also hand a task to a linked machine with `delegate_task`: it runs
there as an ordinary thread, in the project with the same repository (or the
one `target.projectId` names), and this thread wakes with its result when it
ends, as for any delegated task. It keeps following the task across restarts.
If the other machine revokes the link, or the link is removed here, the task
fails with that reason. Marking this thread Done marks the task's thread there
Done too, unless that thread is in use there, and reopening this thread reopens
it.

### Read a linked machine's threads

You can read a thread on a linked machine without connecting this app to it. Open
a task that was delegated there from the thread's agents, or a thread link that
points there, and the thread opens read-only, streamed through the machine you
are connected to over its link. It follows the thread live. On web and desktop it follows your
**Settings → Chat → Subagents and side chats** preference. On mobile it opens in
the inspector when the layout has room, or on its own screen. You can maximize
an inspector thread and close it to return to the parent.

- The view is marked **Read-only** with both machines' names. To reply, approve
  or stop the thread, choose **Connect to interact**. When the link has full
  access, this app pairs with that machine in one step and opens the thread
  there; you need permission to manage access on the machine you are connected
  to. Otherwise the add-environment form opens for that machine and asks for a
  pairing code you create on it.
- This app connects to that machine directly, so it must be able to reach one of
  the addresses the link uses. If it cannot, the view says so and stays
  read-only. The new connection appears in that machine's **Settings → Sharing &
  access**, named after this device and the machine it came through, and is
  revoked there like any other.
- Files, images and published visuals stay on that machine and do not load
  here. A command's output shows as of when you open its row.
- If this app is already connected to that machine, the thread opens there as
  usual instead.
- You need permission to read threads on the machine you are connected to.
  Both machines need a version of Supaterm that has this view.

### Continue a thread on another machine

Choose **Continue on another machine** from an idle thread’s menu or the command palette. On mobile, press and hold the thread to open its menu. Pick the destination machine. If several projects there use the same repository, choose the checkout to use. If the project is missing, choose **Add project and move** to clone it there.

The destination continues the conversation in a new worktree with your unpushed commits, uncommitted edits, and new files. The source copy becomes read-only and links to the destination thread. Over the Encrypted Relay, the conversation and Git bundle use the same encrypted link.

An agent can also ask to move its thread. The request card lets you choose a machine, set up a link if needed, and accept or decline. An accepted move starts when the agent finishes its reply. Sending a message before then cancels the move.

Long conversations carry their most recent messages. Scheduled tasks that send to the thread stay on this machine and turn off the next time they run, so create them again on the destination. Ignored files such as `.env` stay behind. If the bundle exceeds 50 MiB, push the branch and retry. The move stops if the destination branch has diverged or the thread's folder is not a Git repository with at least one commit. Submodules are checked out on the other machine from their remotes according to its worktree submodule setting (a move with uncommitted submodule or parent gitlink changes is refused if that setting is **Skip**—commit the parent gitlink change or choose another submodule setting on the other machine), so commit and push any changes inside a submodule first; run `git submodule init -- <path>` there if you later run Git submodule commands in the moved worktree.

Update Supaterm on both machines before moving a thread with Git LFS files or subagent branches. Stage any renames, copies, or deletions of LFS files, and commit and push new or changed LFS content first. LFS files inside a submodule cannot move.

Git LFS files arrive as pointers. To download their contents, the destination needs Git LFS installed and a trusted LFS endpoint. If the agent cannot verify the endpoint, it asks you to confirm it before downloading.

Let subagents finish or stop them before moving. Their threads stay on this machine. The conversation brings their tasks and last reports, with shorter summaries for older tasks when space is limited.

If a subagent's separate checkout has only pushed commits that the thread's branch lacks, the move report gives the remote commit. Unpushed work travels as a branch named `supaterm/moved/…`. Its last commit includes any uncommitted changes; if the staged version differed, the commit before it preserves that version. These branches travel with the thread on later moves. The report lists work left behind, for example when a checkout has unpushed LFS files or the bundle would exceed 50 MiB.

On a limited link, the moved thread waits for you to adopt it. Open it on the destination and choose **Make it a normal thread** to start the continuation. The app can also do this as part of the move when you’re connected to the destination with the required access.

## Manage or revoke access

On the host, **Settings → Sharing & access** lets authorized administrators create
pairing links and revoke client sessions. Revoking an unused link prevents new
pairings; revoke a device's session to remove its existing access. Command-line
management is available through `supaterm auth --help`.

To restore a device whose session was revoked, pair it again with a fresh link.
If the link's address is one the device already uses for that machine but cannot
reach right now, such as a LAN address while on cellular, it pairs through the
machine's other saved routes instead.

When the app connects to more than one environment, choose one at the top of the
page. A desktop app with **Local environment** off can manage a background
service on the same machine this way.

A session with an open connection stays listed after its access credential
expires.

To choose a token's permissions, pass `--scope` once for each scope you want:

```sh
supaterm pair --scope orchestration:read --scope terminal:read
```

The selected scopes replace the default permissions. The same option works with
`supaterm auth pairing create` and `supaterm auth session issue`; each command's
`--help` lists the available scopes. Without `--scope`, pairing tokens and issued
bearer sessions get every permission, including managing access. A terminal or a
full-access agent on the host can reach that as well, so a client that should
not manage access also needs to go without `terminal:operate` and
`orchestration:operate`.

To change an existing client's permissions, create a fresh pairing link with the
scopes it needs. In a browser opened directly on the environment, open that link
to replace the browser's current grant. For mobile or a saved remote environment
in web or desktop, use **Add Environment** with the fresh link or code; pairing
the same environment replaces its saved grant. Reconnecting alone does not change
permissions.

Grouping checkouts does not combine their permissions. Shared project settings
require `orchestration:operate` on every member environment; actions on one
checkout use that checkout's permissions.

`source-control:write` covers direct Git and pull request changes made from the
client: pushing, switching or creating branches, cloning, and removing
worktrees. It does not restrict what a task does. Starting a task in a new
worktree still creates that branch and worktree with `orchestration:operate`,
and the agent it runs can use Git however the environment allows. A project
that [lays out its worktrees with its own command](multi-repo-projects.md#lay-the-folder-out-yourself)
runs that command on the host, so creating a worktree there from the client also
needs `orchestration:operate` or `terminal:operate`; without one of them,
removing a worktree skips the project's `remove` command. Both commands also need
[approval of their exact text](multi-repo-projects.md#approve-the-commands)
from a client with `terminal:operate`.

Settings changes, provider management, environment maintenance, and access
management can each be granted separately. New pairings without `--scope`
include all of them. Existing clients keep the
permissions they paired with and can stay connected after an update, but newly
separated features may require pairing again with the permissions they need.
Older clients may show controls that the server denies. Create a fresh pairing
link to change a client's permissions.

`filesystem:read` allows browsing host files, opening workspace files, and viewing
local changes. Add `filesystem:write` to allow editing files or saving plans to
the workspace. These scopes control direct file access from the client.

Treat pairing URLs and pairing codes as passwords. Do not include them in
screenshots, logs, or bug reports.

## Using the Desktop App as a Remote Only

If a computer should only drive work running elsewhere, turn off its local environment. In the
desktop app, open **Settings → Environments** and switch off **Local
environment**. Supaterm restarts without a local server: no local agents or terminals run, WSL
backends stay off, and other devices can no longer connect to this computer. Your projects,
history, and saved connections are kept, and you keep working through paired environments or SSH.
If a [background service](./background-service.md) on this computer uses the same Supaterm home, the
app still treats it as this computer: **Open in** and file reveal for its projects run here,
whichever connection you reach it through.

Switch **Local environment** back on in the same place to restart with your previous local
settings.
