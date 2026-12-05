# Devices

The Device panel shows a live iOS Simulator or Android device next to a
thread, so you can watch an agent verify mobile work and tap the device
yourself. Agents get the same device through `device_*` tools and the
`agent-device` command line, which Supaterm sets up for them.

## Open a device

Open the right panel in a project thread and choose **Device**. On first use,
the panel walks through three steps: starting the device hub, checking iOS and
Android support, and reviewing agent access. Enabling the hub also enables agent
access; turn off **Agent device access** to keep manual control only. Opening the
panel alone does not download or start anything. If the hub is already
installed, the setup screen says so and reuses it.

Choose a running device to watch it, or choose **Start** next to a stopped
device to boot it. The panel shows when you or an agent starts a device.
Each device opens in its own tab. Use **+ → Device** to open another, and
double-click a tab name or choose **Rename** from its context menu to rename it.
Only the visible tab streams video; switching tabs keeps both devices running.
Choose **Float device over chat** under **More device actions** to keep watching
and tapping the device in a small window while the right panel shows something
else; drag the window by its handle, resize it from any edge, and use **Open
preview in right panel** to bring it back.
Turn off the device hub in **Settings → Devices** to stop the
helper processes; simulators and emulators keep running until you power them
off.

Simulators run on the machine that hosts the environment server. iOS needs
macOS with Xcode. Android needs the SDK Platform-Tools, Android Emulator,
and Command-line Tools (latest), plus a virtual device created in Android
Studio's Device Manager. Supaterm detects standard SDK locations; set
`ANDROID_HOME` for a custom location. The panel explains missing dependencies.
After installing SDK tools, restart the environment server and refresh devices.

Physical Android devices connected to the machine that hosts the environment
server need only SDK Platform-Tools. Turn on **USB debugging** in the phone's
Developer options, connect it over USB, and approve the prompt on the phone. For
wireless debugging, turn on **Wireless debugging** instead. Once, choose **Pair
device with pairing code** and run `adb pair <address>:<pairing port>` on that
machine with the code it shows. Then run `adb connect <address>:<port>` with the
address and port shown on the **Wireless debugging** screen, which differ from
the pairing ones. Refresh devices afterward.

Android emulator video also needs `ffmpeg` with the libx264 encoder on the device
host's PATH, or an executable selected by `SERVE_EMU_FFMPEG` on that host. If
opening an emulator reports an ffmpeg problem, install or fix the executable
and retry opening it. After changing PATH or `SERVE_EMU_FFMPEG`, restart the
environment server for local devices, or turn device support off and on for SSH
devices, so the running tools inherit the new environment. Physical Android
devices and iOS do not need ffmpeg.

The screen is interactive: click and drag to touch, type while the screen is
focused, and use the toolbar for Home, Back, and Recents on Android, rotate on
iOS, and power off. Some Xiaomi phones ignore touch and keys until **USB
debugging (Security settings)** is on in Developer options. Close the tab to stop
watching; the device keeps running unless you power it off. Closed tabs stay closed after a reload. To watch the
device again, choose it from **+ → Device**.

Choose **3D view** to inspect supported devices while the live screen stays
interactive. On iPhone Duo, use the fold and stance controls to change its
physical pose, or pinch over the device to adjust the hinge. Turning the model
to the other screen switches the live display and touch input to that screen.
**Restore 3D view** returns the device to a screen-facing position.
On supported Android foldables, use **Fold device** and **Unfold device** beside
the screen to change its posture in either view.

## Tools

The toolbar's **Tools** button opens a drawer for the open device. It shows the
foreground app, and lets you switch light and dark mode, change text size,
flip accessibility settings, overlay the accessibility element frames on the
screen, set a fake location, and grant or revoke app permissions. iOS also
exposes Liquid Glass, color filters, VoiceOver, and sending a test push
notification; Android adds orientation and toggling the network. The drawer
only shows what the platform can do, and every control reflects the value read
back from the device after a change.

## Agents and devices

When an agent opens a device, it floats over the chat in web and desktop clients
connected to the thread, the same way an agent-driven browser does. Under
**Settings → Browser**, set **Show agent browsers and devices in** to **Right
panel** to open a right-panel tab instead, or to **In the background** to add
the tab without opening the panel. In a narrow window the device gets a tab
without opening the panel. In the mobile app, open the agent's thread and tap the
device button above the composer to watch the live screen and control it.
On iOS layouts with an inspector, the device opens beside the thread. Maximize
it to fill the screen; closing the full-screen view returns to the inspector.
If the thread has several devices open, choose one in the viewer. Closing the
viewer stops streaming and leaves the device available to the agent. Device
activity also appears in the thread timeline.

Agents drive the device through the `agent-device` command line. Supaterm
installs and starts it only after **Agent device access** is enabled. iOS
taps build a small test runner on first use, which takes a couple of minutes
once per server. After enabling the device hub or agent access, restart existing
agent sessions so they receive the device CLI environment.

To keep agents away from simulators, turn off **Agent device access** in
**Settings → Devices**. This hides the device tools from agents
started from then on; your own Device panel is unaffected.

## Remote connections

The device stream goes through the environment server, so it works over any
connection to that environment, including the local network and Tailscale. Live
video needs a secure page (HTTPS or localhost); on a plain-HTTP remote origin iOS
falls back to a slower still-image stream and Android cannot show video, except on
Expo Simulators.

## SSH device hosts

In Settings → Devices, choose the environments that should use
the host and add it under **Device hosts**. Enter an SSH alias or `user@host`, with
an optional identity file and port. These resolve on the environment server,
so use the SSH configuration and keys available there. Password prompts are
not supported.

**Test connection** checks SSH, Node, npm, and platform tools without installing
anything, with a result for each selected environment. Targets that resolve to
the environment’s own machine are skipped, since its devices are already local.
The first device listing installs pinned device tools on the host.
SSH device hosts currently need macOS or Linux. To use devices on a Windows
machine, run Supaterm on that machine and connect to its environment.
Node 22.12 or newer and npm must be available to non-interactive SSH commands.
Supaterm checks common Homebrew and Android SDK locations; custom installations need
the appropriate PATH and `ANDROID_HOME` or `ANDROID_SDK_ROOT` on the host.
Android on an SSH host needs the SDK Platform-Tools, Android Emulator, and
Command-line Tools (latest), even for physical devices; adb on the PATH alone
does not enable it. Android emulator video needs
`ffmpeg` with libx264 on that host; physical Android devices use scrcpy and do
not need ffmpeg.

The picker identifies devices by host when several hosts are configured.
Connections recover after interruptions. Removing a host closes its device
sessions and stops its Supaterm helpers when reachable; simulators keep running.

Supaterm provides discovery, streaming, and control. Arrange app builds,
installation, and connectivity to development servers such as Metro separately.
A simulator on another machine cannot reach Metro through your environment's
localhost without forwarding or another reachable address.

## Device tool updates

The connected Supaterm server manages the device hub and agent tools on its own machine and configured SSH hosts. Required versions install automatically the next time those tools are used. Settings → Devices → Check versions reads installed versions without installing tools or starting devices.

To receive newer tool versions on a remote environment, update that environment's Supaterm server. Updating only the browser or mobile app does not update the remote server. An offline host keeps its installed files, but an update needs network access before device support can start; Supaterm does not fall back to an older version. Reconnect the host and use Retry if installation fails. Existing device and agent-access settings are preserved.
