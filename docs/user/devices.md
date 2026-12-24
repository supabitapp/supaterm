# Devices

Stream and control live iOS Simulators, Android Emulators, and physical Android devices beside a thread. Agents drive the same devices through `device_*` tools and the `agent-device` command line.

## Open a device

Open the right panel in a project thread and choose **Device**. First-time setup starts the device hub, checks iOS and Android support, and asks whether agents may control devices. Opening the panel alone downloads and starts nothing.

- Choose **Open** on a running device to watch it, or select a stopped one to start it. Search by name, OS version, or host. Open more devices with **+ → Device**; each gets its own tab, and only the visible tab streams video.
- Click, drag, and type on the live screen. The toolbar has Home, Back, and Recents on Android, rotate on iOS, power off, **3D view** (with fold controls on foldables), **Tools**, and **Float device over chat** under **More device actions**.
- **Tools** opens a drawer for the foreground app, light and dark mode, text size, accessibility settings and element overlays, a fake location, and app permissions. iOS adds Liquid Glass, color filters, VoiceOver, and test push notifications; Android adds orientation and network toggles.
- Closing a tab stops streaming without powering off the device. Turn off **Device hub** in **Settings → Devices** to stop the helper processes; simulators and emulators keep running.

## Host prerequisites

For local and [SSH devices](#ssh-device-hosts), install the tools on the machine that runs the devices. [Simlock pools](#simlock-pools-alpha) and [Expo Simulators](#expo-simulators) provide their own device infrastructure.

- **iOS Simulators**: macOS with Xcode.
- **Android Emulators**: Android SDK Platform-Tools, Android Emulator, Command-line Tools (latest), a virtual device created in Android Studio, and `ffmpeg` with libx264 on `PATH` (or an executable set by `SERVE_EMU_FFMPEG`). Set `ANDROID_HOME` for a custom SDK location.
- **Physical Android devices**: SDK Platform-Tools only, no `ffmpeg`. Turn on **USB debugging** in Developer options (and **USB debugging (Security settings)** on some Xiaomi phones), or pair wirelessly with `adb pair <address>:<pairing port>` and then `adb connect <address>:<port>`.

Restart the environment server after installing SDK tools or changing `PATH` or `SERVE_EMU_FFMPEG`, then refresh devices.

On macOS and Windows, Supaterm requests the host GPU for smoother Android emulator graphics. If the emulator fails to start or shows a black screen, set `EXPO_DEVICE_HUB_EMULATOR_EXTRA_ARGS="-gpu auto"` on the host to restore automatic selection. Restart the environment server (for SSH devices, turn device support off and on), then power off and restart any running emulator.

## Agents and devices

**Agent device access** in **Settings → Devices** lets agents drive devices through `agent-device`. Restart existing agent sessions after enabling it or the device hub. The first iOS tap builds a small test runner, which takes a couple of minutes once per server. Turning agent access off hides the device tools from agents started afterward and leaves your own Device panel alone.

When an agent opens a device, it floats over the chat. Set **Settings → Browser → Show agent browsers and devices in** to **Right panel** or **In the background** to change that. In the mobile app, tap the device button above the composer to watch and control the agent's device.

## Remote connections

You can view devices over your local network or Tailscale. Use HTTPS or `localhost` for the widest browser support. On plain HTTP, live video works when the host offers WebRTC and your network allows the media connection. iOS simulators can also fall back to a sequence of still images.

## SSH device hosts

Use simulators and emulators on another macOS or Linux machine, such as a Mac build host from Linux or Windows.

1. In **Settings → Devices → Device hosts**, choose the environments that should use the host and add an SSH alias or `user@host`, with an optional identity file and port. These resolve with the environment server's SSH config and keys; password prompts are not supported.
2. Choose **Test connection** to check SSH, Node.js 22.12 or newer, npm, and platform tools without installing anything. Android on an SSH host needs the full SDK tools, even for physical devices, plus `ffmpeg` for emulator video.
3. The first device listing installs pinned device tools on the host.

Supaterm provides discovery, streaming, and control. A simulator on another machine cannot reach a dev server such as Metro on your environment's `localhost` without port forwarding or another reachable address.

## Expo Simulators

When the environment supports it, **Settings → Devices → Expo Simulators** runs iOS Simulators in Expo's cloud. Choose **Add Expo host** and sign in with an Expo access token, `EXPO_TOKEN` on the server, or the server's `eas login`. Sessions bill the Expo account until they stop, so each host caps how many sessions run and for how long. Editing or removing a host stops its sessions.

## Simlock pools

Use a [Simlock](https://incubator.callstack.com/simlock/) pool to borrow a simulator, emulator, or enrolled phone or tablet for a thread. You need Simlock 0.9.0 or later with `capabilities.stream.enabled` and `capabilities.input.enabled` turned on.

1. Turn on **Device hub** in **Settings → Devices**.
2. Under **Simlock pool**, choose **Add Simlock host**. Enter the gateway's HTTPS origin and an agent token. Create a separate token for each environment with `simlock --gateway token create --role agent`. Treat the token like shell access to the worker. During a lease, agent-device reads it from a private file on the environment server. Agents running under the same account can read it, even when a secret provider supplied it.
3. Open **Device** in a thread and choose a device from the pool. The lease ends at the configured time limit even if you're still using the device. Choose **Return device to the pool** to release it early.

Simlock wipes virtual devices when you return them. **Physical devices keep personal data**, including accounts, files, settings, and keychain items. Simlock removes apps added after enrollment, except App Store and TestFlight apps on iPhones. Use a dedicated test device and sign out before returning it.

Pool video needs a browser with WebCodecs and H.264 support over HTTPS or localhost. The panel has no rotation, screenshot, or device tools for pool devices. Agents can use `agent-device` for supported actions. A physical iPhone requires iOS 27 and Xcode 27 or later for video. Only agents can control it.

## Device tool updates

The Supaterm server installs and updates the device hub and `agent-device` on its own machine and on SSH device hosts the next time they are used. **Settings → Devices → Check versions** reads installed versions without installing anything or starting devices. To get newer device tools on a remote environment, update that environment's Supaterm server.
