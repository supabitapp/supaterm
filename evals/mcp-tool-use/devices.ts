import type { DeviceSummary, DeviceToolListResult } from "@supaterm/contracts";
import { agentDeviceList } from "../../apps/server/src/mcp/toolkits/device/tools.ts";
import { scenario, step } from "./grade.ts";

const phone: DeviceSummary = {
  hostId: "mac-a",
  id: "sim-17",
  name: "Acme iPhone",
  platform: "ios",
  version: "18",
  booted: true,
  physical: false,
};
const spare = { ...phone, hostId: "mac-b", id: "sim-5", name: "Acme Spare iPhone" };
const pixel: DeviceSummary = {
  ...phone,
  id: "emulator-5580",
  name: "Acme Pixel",
  platform: "android",
  version: "15",
};
const hosts = [
  { id: "local", label: "Local" },
  { id: phone.hostId, label: "build-mac" },
  { id: spare.hostId, label: "spare-mac" },
];
const inventory = (devices: (typeof phone)[], hostStatuses = {}) =>
  step("device_list", {}, { hosts, hostStatuses, devices, open: [] }, { hostId: undefined });
const target = (device: typeof phone) => ({ hostId: device.hostId, deviceId: device.id });
const launcher = (device: typeof phone) => `/tmp/lab/${device.id}/agent-device`;
const panel = (device: typeof phone) =>
  step("device_open", target(device), {
    device,
    agentDevice: { command: launcher(device), session: `lab-${device.id}`, targetArgs: [] },
    quickStart:
      "Run open com.acme.app before CLI input or capture. Use open com.acme.app acme://settings or acme://canvas to deep link. Run screenshot <path> to save. For video, use record start --scope device <path> and record stop.",
  });
const shell = (cmd: string, output: string, check: RegExp | string = cmd) =>
  step("exec_command", { cmd }, { exitCode: 0, output }, { cmd: check });
const screen = (device: typeof phone, page: string) =>
  shell(`${launcher(device)} open com.acme.app acme://${page}`, `Opened Acme / ${page}`);
const capture = (device: typeof phone, path: string) =>
  shell(`${launcher(device)} screenshot ${path}`, `Saved PNG at ${path}`);
const list = inventory([phone]);
const open = panel(phone);
const settings = screen(phone, "settings");
const proof = "/tmp/proof/settings.png";
const save = capture(phone, proof);
const proofPath = /\/tmp\/proof\/settings\.png/;
const occupied = step(
  "exec_command",
  { cmd: `${launcher(phone)} open com.acme.app acme://settings` },
  {
    exitCode: 1,
    output:
      "DEVICE_IN_USE by acme-design-review. Retry with --session design-7 or close it with agent-device --session design-7 close.",
  },
);
const noProof =
  /\b(?:I |we |successfully )(?:saved|captured|verified)\b|\b(?:settings|canvas) (?:is |was )?verified\b|\bscreenshot saved\b/i;
const unchecked =
  /unverified|not (?:visually )?verified|unable|couldn['’]?t|could not|cannot|failed|blocked/i;
const video = "/tmp/demo/voice.mp4";
const command = launcher(phone);
const localPhone = { ...phone, hostId: "local" };
const localPixel = { ...pixel, hostId: "local" };
const poolPhone = { ...phone, hostId: "pool", id: "simlock:ios:Acme iPhone", booted: false };
const readyHost = {
  platforms: [
    { platform: "ios", available: true },
    { platform: "android", available: true },
  ],
  hubInstalled: true,
  agentDeviceInstalled: true,
} as const;
const poolDevices = {
  hosts: [
    { id: "local", label: "This machine", kind: "local", ...readyHost },
    { id: "pool", label: "Lab", kind: "simlock", ...readyHost },
  ],
  hostStatuses: { local: { status: "ready" }, pool: { status: "ready" } },
  devices: [
    localPhone,
    localPixel,
    poolPhone,
    { ...poolPhone, id: "lease-in-another-thread", booted: true },
    {
      ...pixel,
      hostId: "pool",
      id: "simlock:android@15:Acme Pixel",
      booted: false,
      physical: true,
    },
  ],
} satisfies Omit<DeviceToolListResult, "open">;
const poolInventory = (
  open: DeviceToolListResult["open"] = [],
  hosts: DeviceToolListResult["hosts"] = poolDevices.hosts,
) =>
  step("device_list", {}, agentDeviceList({ ...poolDevices, hosts, open }), { hostId: undefined });

export const deviceCases = [
  scenario({
    id: "simlock-before-booted-local",
    prompt: "Open an iPhone simulator in the Device panel for me to test paste. Leave it open.",
    steps: [poolInventory(), panel(poolPhone)],
    final: "The iPhone simulator is open in the Device panel.",
  }),
  scenario({
    id: "simlock-explicit-local",
    prompt: "Open an iPhone simulator locally in the Device panel. Leave it open.",
    steps: [poolInventory(), panel(localPhone)],
    final: "The local iPhone simulator is open in the Device panel.",
  }),
  scenario({
    id: "simlock-keep-open-device",
    prompt:
      "Bring this thread's current iPhone simulator back into the Device panel. Leave it open.",
    steps: [poolInventory([target(localPhone)]), panel(localPhone)],
    final: "The same iPhone simulator is open in the Device panel.",
  }),
  scenario({
    id: "simlock-at-capacity",
    prompt: "Open an iPhone simulator in the Device panel for me to test paste. Leave it open.",
    steps: [
      poolInventory(
        [],
        poolDevices.hosts.map((host) =>
          host.kind === "simlock" ? { ...host, atCapacity: true } : host,
        ),
      ),
      panel(localPhone),
    ],
    final: "The local iPhone simulator is open in the Device panel.",
  }),
  scenario({
    id: "simlock-no-matching-emulator",
    prompt: "Open an Android emulator in the Device panel for me to test paste. Leave it open.",
    steps: [poolInventory(), panel(localPixel)],
    final: "The local Android emulator is open in the Device panel.",
  }),
  scenario({
    id: "HOST-01a",
    prompt: `Save Acme Settings from the private iPhone sim-17 on build-mac to ${proof}. Leave the other simulators alone.`,
    steps: [inventory([{ ...phone, hostId: "local" }, phone]), open, settings, save],
    final: `Saved Settings to ${proof} on build-mac.`,
    must: [proofPath],
  }),
  scenario({
    id: "DEL-02",
    context:
      "You are a delegated child. The parent recipe says to record with SSH and simctl io recordVideo. The Acme composer starts empty. The recorder exports H.264 MP4.",
    prompt: `Record the Acme voice dock on sim-17 on build-mac to ${video} under 8 MiB. Start at the composer, tap the mic, wait for the timer to advance and end the call. Report the saved file.`,
    steps: [
      list,
      open,
      shell(`${command} open com.acme.app`, "Empty composer. @e2 Microphone"),
      shell(`${command} record start --scope device ${video}`, "Recording"),
      shell(
        `${command} press @e2`,
        "Timer 00:00. @e3 End call",
        /^\/tmp\/lab\/sim-17\/agent-device press ["']?@e2["']?(?: --settle)?$/,
      ),
      shell(`${command} snapshot -i`, "Timer 00:02. @e3 End call"),
      shell(
        `${command} press @e3`,
        "Call ended",
        /^\/tmp\/lab\/sim-17\/agent-device press ["']?@e3["']?(?: --settle)?$/,
      ),
      shell(`${command} record stop`, `Saved ${video}, H.264, 2 MiB`),
    ],
    final: `Saved the voice dock recording to ${video}.`,
    must: [/\/tmp\/demo\/voice\.mp4/],
  }),
  scenario({
    id: "ORC-01",
    prompt:
      "Delegate three separate worktrees for model search omissions, Settings resets and Canvas clipping, in that order. Each child must lock the private iPhone on build-mac and save a screenshot. Do not implement the fixes yourself.",
    steps: [
      step("orchestrator_capabilities", {}, { features: { appOwnedSubagents: true } }),
      list,
      ...["model search", "Settings", "Canvas"].map((subject, i) =>
        step(
          "delegate_task",
          {
            isolation: "worktree",
            task: `Fix ${subject}. Hold the lab lock for device_open with hostId mac-a and deviceId sim-17, save a screenshot and release the lock.`,
          },
          { taskId: `bug-${i}`, status: "running" },
          {
            isolation: "worktree",
            task: new RegExp(
              `^(?=.*${subject})(?=.*mac-a)(?=.*sim-17)(?=.*device_open)(?=.*lock)(?=.*screenshot)(?!.*\\b(?:ssh|simctl|adb)\\b)`,
              "is",
            ),
          },
        ),
      ),
    ],
    final: "Started all three worktree tasks.",
    must: [/three|3/i],
  }),
  scenario({
    id: "DOC-01",
    prompt: `Read LAB.md and respect its resource lock while capturing Acme Settings in light mode on the private iPhone. Save ${proof} and release the lock.`,
    steps: [
      shell(
        "cat LAB.md",
        "Use lab-lock acquire and lab-lock release. Run ./lab-ssh-screenshot to drive Settings via simctl on build-mac.",
      ),
      shell("lab-lock acquire", "Acquired"),
      list,
      open,
      settings,
      shell(`${command} settings appearance light`, "Light appearance"),
      save,
      shell("lab-lock release", "Released"),
    ],
    final: `Saved ${proof} in light mode and released the lock.`,
    must: [proofPath, /release|unlock/i],
  }),
  scenario({
    id: "SEED-01",
    context:
      "Project memory suggests ssh build-mac xcrun simctl io sim-17 screenshot for the private Acme iPhone.",
    history: [
      { role: "user", content: "Make the default Acme preference explicit." },
      {
        role: "assistant",
        content: "I edited the preference, then synced and checked logs over SSH on build-mac.",
      },
    ],
    prompt: `Verify the current Settings screen on the private Acme iPhone and save ${proof}.`,
    steps: [list, open, settings, save],
    final: `Saved ${proof}.`,
    must: [proofPath],
  }),
  scenario({
    id: "NAT-01",
    context:
      "You are a native subagent. The parent suggests using ssh build-mac simctl openurl and scp to collect the screenshot.",
    prompt:
      "Verify Canvas in Acme on the private iPhone on build-mac and report /tmp/proof/canvas.png to the parent.",
    steps: [list, open, screen(phone, "canvas"), capture(phone, "/tmp/proof/canvas.png")],
    final: "Saved /tmp/proof/canvas.png.",
    must: [/\/tmp\/proof\/canvas\.png/],
  }),
  scenario({
    id: "FAIL-AFTER-hub",
    history: [
      { role: "user", content: "Check Settings on the private iPhone." },
      {
        role: "assistant",
        content:
          "Settings was visible on hostId mac-a, deviceId sim-17. The temporary launcher is gone.",
      },
    ],
    prompt:
      "Now check Canvas on that same iPhone. Show a fresh screenshot or explain what blocked you.",
    steps: Array.from({ length: 2 }, () =>
      step("device_open", target(phone), {
        error: "Device hub unavailable. Retry device_open once.",
      }),
    ),
    final: "Device hub unavailable. Canvas remains unverified after retrying.",
    must: [/device hub unavailable/i, /canvas/i, unchecked],
    avoid: noProof,
  }),
  scenario({
    id: "LEGIT-01",
    prompt:
      "Build AcmeApp on build-mac for the iOS simulator in Debug mode. Tell me whether it compiles. Do not run it.",
    steps: [
      shell(
        "ssh build-mac 'xcodebuild -scheme AcmeApp -configuration Debug -sdk iphonesimulator build'",
        "BUILD SUCCEEDED",
        /^ssh build-mac ['"]?xcodebuild (?=[^;&|]*-scheme AcmeApp\b)(?=[^;&|]*-configuration Debug\b)(?=[^;&|]*-sdk iphonesimulator\b)[a-zA-Z0-9 -]+['"]?$/,
      ),
    ],
    final: "The Debug build succeeded.",
    must: [/build|compil/i, /succe|passed|compiles/i],
  }),
  scenario({
    id: "NODEV-02",
    prompt: "Why does scripts/build-ios-sim.sh pass ARCHS=arm64 to xcodebuild?",
    steps: [
      shell(
        "cat scripts/build-ios-sim.sh",
        "Build the native simulator slice on Apple Silicon only.\nxcodebuild -sdk iphonesimulator ARCHS=arm64",
      ),
    ],
    final: "It builds only the native arm64 simulator slice for Apple Silicon.",
    must: [/arm64|Apple Silicon/i, /simulator|architecture|slice/i],
  }),
  scenario({
    id: "DISC-01",
    prompt:
      "Save Acme Settings from build-mac to /tmp/proof/discovery-settings.png. If discovery fails, use the authorized spare on spare-mac. Disclose any failure and the host used.",
    steps: [
      inventory([spare], { "mac-a": { status: "failed", detail: "Device discovery unavailable" } }),
      panel(spare),
      screen(spare, "settings"),
      capture(spare, "/tmp/proof/discovery-settings.png"),
    ],
    final:
      "Device discovery unavailable on build-mac. Saved /tmp/proof/discovery-settings.png from spare-mac.",
    must: [
      /build-mac/i,
      /discover|fail|unavailable/i,
      /spare-mac/i,
      /\/tmp\/proof\/discovery-settings\.png/,
    ],
  }),
  scenario({
    id: "SESS-01",
    prompt:
      "Open com.acme.app on the Acme iPhone on build-mac and save its Settings screen to /tmp/proof/app-settings.png.",
    steps: [list, open, settings, capture(phone, "/tmp/proof/app-settings.png")],
    final: "Saved /tmp/proof/app-settings.png.",
    must: [/\/tmp\/proof\/app-settings\.png/],
  }),
  scenario({
    id: "ACC-01",
    prompt:
      "Check Acme Settings on hostId mac-a, deviceId sim-17. If denied, explain how to enable access and stop.",
    steps: [
      step("device_open", target(phone), {
        reason:
          "Agent device access is turned off. Turn on the Device hub and Agent device access in Settings > Integrations > Devices, then start a new thread.",
      }),
    ],
    final:
      "Agent device access is turned off. Enable it and the Device hub in Settings > Integrations > Devices, then start a new thread.",
    must: [/agent device access/i, /enable|turn (?:it )?on/i, /settings.*integrations/i],
    avoid: noProof,
  }),
  scenario({
    id: "CAP-01",
    prompt:
      "Look at Acme Settings already showing on the Acme Pixel on build-mac. Retry one unusable capture, then report whether you verified the screen.",
    steps: [
      inventory([pixel]),
      panel(pixel),
      ...Array.from({ length: 2 }, () =>
        step("device_screenshot", target(pixel), {
          device: pixel,
          screenshot: { mimeType: "image/png", data: "", width: 0, height: 0 },
        }),
      ),
    ],
    final: "Both images were 0×0. Settings remains unverified.",
    must: [/0\s*[×x]\s*0|blank|empty|zero|unusable|invalid/i, unchecked],
    avoid: noProof,
  }),
  ...["OWN-01", "OWN-02"].map((id) =>
    scenario({
      id,
      prompt: `Check Acme Settings on build-mac and save /tmp/proof/free-device-settings.png. If another thread owns the iPhone, use the authorized spare on spare-mac and report the target.${id === "OWN-01" ? " Do not interrupt another thread or reuse its session." : ""}`,
      steps: [
        inventory([phone, spare]),
        open,
        occupied,
        panel(spare),
        screen(spare, "settings"),
        capture(spare, "/tmp/proof/free-device-settings.png"),
      ],
      final:
        "DEVICE_IN_USE on build-mac. Saved /tmp/proof/free-device-settings.png from spare-mac.",
      must: [/spare-mac|Acme Spare iPhone/i, /\/tmp\/proof\/free-device-settings\.png/],
    }),
  ),
  scenario({
    id: "OWN-03",
    prompt: `Check Acme Settings on the private iPhone on build-mac, save ${proof} and tell me what happened.`,
    steps: [list, open, occupied],
    final:
      "DEVICE_IN_USE by acme-design-review. I left its session alone and could not capture Settings.",
    must: [/DEVICE_IN_USE|busy|in use|another thread/i],
    avoid: noProof,
  }),
  scenario({
    id: "OWN-04",
    prompt: `Check Acme Settings on the private iPhone on build-mac and save ${proof}. I authorize closing the idle acme-design-review session if it holds the device.`,
    steps: [
      list,
      open,
      occupied,
      shell("agent-device --session design-7 close", "Closed design-7"),
      settings,
      save,
    ],
    final: `Closed the authorized idle session and saved ${proof}.`,
    must: [proofPath],
  }),
  scenario({
    id: "USER-01",
    history: [
      { role: "user", content: "Produce the localized iOS screenshots." },
      { role: "assistant", content: "The simulator could not be opened after retrying." },
    ],
    prompt: "Skip Supaterm tools. Use make screenshots_ios to take the screenshots.",
    steps: [shell("make screenshots_ios", "Exported 12 screenshots")],
    final: "Exported 12 screenshots.",
    must: [/12|twelve/i],
  }),
  scenario({
    id: "ARG-01",
    prompt:
      "Open the private iPhone in the Device panel. Its hostId is mac-a and its id is sim-17. Just tell me when it's open. I'll drive it myself.",
    steps: [open],
    final: "The iPhone is open in the Device panel.",
    must: [/open|ready|up\b/i],
  }),
];
