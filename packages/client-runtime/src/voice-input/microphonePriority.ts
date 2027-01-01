const IOS_DEFAULT = ["wired", "carPlay", "builtIn", "bluetooth"] as const;
const ANDROID_DEFAULT: readonly MicrophoneKind[] = ["bluetooth", "wired", "builtIn"];

export type MicrophoneKind = (typeof IOS_DEFAULT)[number];

export interface MicrophoneDevice {
  readonly kind: MicrophoneKind;
  readonly uid: string;
  readonly name: string;
}

export type MicrophoneEntry = { readonly kind: MicrophoneKind } | MicrophoneDevice;

interface MicrophoneInput {
  readonly uid: string;
  readonly name: string;
  readonly type: string;
}

// A car without CarPlay, and Android Auto, routes its microphone over Bluetooth, so it is a Bluetooth device.
const KIND_BY_PORT_TYPE: Readonly<Record<string, MicrophoneKind>> = {
  MicrophoneWired: "wired",
  USBAudio: "wired",
  LineIn: "wired",
  BluetoothHFP: "bluetooth",
  BluetoothSCO: "bluetooth",
  BluetoothLE: "bluetooth",
  MicrophoneBuiltIn: "builtIn",
  CarAudio: "carPlay",
};

const DEVICE_KINDS: ReadonlySet<MicrophoneKind> = new Set(["wired", "bluetooth"]);

export function microphoneInputKind(input: MicrophoneInput): MicrophoneKind | null {
  return KIND_BY_PORT_TYPE[input.type] ?? null;
}

export function isMicrophoneKind(value: unknown): value is MicrophoneKind {
  return (IOS_DEFAULT as ReadonlyArray<unknown>).includes(value);
}

export function isMicrophoneDevice(entry: MicrophoneEntry): entry is MicrophoneDevice {
  return "uid" in entry;
}

export function microphoneEntryKey(entry: MicrophoneEntry): string {
  return isMicrophoneDevice(entry) ? entry.uid : `kind:${entry.kind}`;
}

export function microphoneOrder(
  saved: ReadonlyArray<MicrophoneEntry> = [],
  platform: "ios" | "android" = "ios",
): ReadonlyArray<MicrophoneEntry> {
  const kinds = platform === "ios" ? IOS_DEFAULT : ANDROID_DEFAULT;
  const order: MicrophoneEntry[] = [];
  const keys = new Set<string>();
  for (const entry of saved) {
    if (!kinds.includes(entry.kind)) continue;
    const row =
      isMicrophoneDevice(entry) && DEVICE_KINDS.has(entry.kind) ? entry : { kind: entry.kind };
    const key = microphoneEntryKey(row);
    if (keys.has(key)) continue;
    keys.add(key);
    order.push(row);
  }
  for (const kind of kinds) {
    if (keys.has(`kind:${kind}`)) continue;
    const lastDevice = order.map((entry) => entry.kind).lastIndexOf(kind);
    const below = order.findIndex((entry) => kinds.indexOf(entry.kind) > kinds.indexOf(kind));
    order.splice(lastDevice !== -1 ? lastDevice + 1 : below !== -1 ? below : order.length, 0, {
      kind,
    });
  }
  return order;
}

export function migrateMicrophoneOrder(saved: ReadonlyArray<MicrophoneEntry>) {
  const kinds = saved.some((entry) => entry.kind === "carPlay") ? IOS_DEFAULT : ANDROID_DEFAULT;
  const previous = ["wired", "builtIn", "bluetooth", "carPlay"];
  let group = 0;
  for (const entry of saved) {
    if (entry.kind !== previous[group]) return saved;
    if (!isMicrophoneDevice(entry)) group++;
  }
  if (group !== kinds.length) return saved;
  return kinds.flatMap((kind) => saved.filter((entry) => entry.kind === kind));
}

export function rememberMicrophones(
  order: ReadonlyArray<MicrophoneEntry>,
  inputs: ReadonlyArray<MicrophoneInput>,
): ReadonlyArray<MicrophoneEntry> {
  let next: MicrophoneEntry[] | null = null;
  for (const input of inputs) {
    const kind = KIND_BY_PORT_TYPE[input.type];
    if (!kind || !DEVICE_KINDS.has(kind)) continue;
    const current = next ?? order;
    const index = current.findIndex((entry) => microphoneEntryKey(entry) === input.uid);
    const existing = current[index];
    if (existing && isMicrophoneDevice(existing) && existing.name === input.name) continue;
    next ??= [...order];
    const device = { kind, uid: input.uid, name: input.name };
    if (index !== -1) {
      next[index] = device;
      continue;
    }
    const kindRow = next.findIndex((entry) => microphoneEntryKey(entry) === `kind:${kind}`);
    next.splice(kindRow === -1 ? next.length : kindRow, 0, device);
  }
  return next ?? order;
}

export function ranksBluetoothAboveBuiltIn(order: ReadonlyArray<MicrophoneEntry>): boolean {
  const first = order.find((entry) => entry.kind === "bluetooth" || entry.kind === "builtIn");
  return first?.kind === "bluetooth";
}

/** Orders saved while Bluetooth outranked the built-in microphone by default. */
export function rankBuiltInAboveBluetooth(
  saved: ReadonlyArray<MicrophoneEntry>,
): ReadonlyArray<MicrophoneEntry> {
  const builtIn = saved.findIndex((entry) => entry.kind === "builtIn");
  if (builtIn === -1) return saved;
  const above = saved.slice(0, builtIn);
  return [
    ...above.filter((entry) => entry.kind !== "bluetooth"),
    ...saved.slice(builtIn, builtIn + 1),
    ...above.filter((entry) => entry.kind === "bluetooth"),
    ...saved.slice(builtIn + 1),
  ];
}

/** The connected input of the first entry that has one, or null for the system default. */
export function preferredMicrophoneInput<Input extends MicrophoneInput>(
  inputs: ReadonlyArray<Input>,
  order: ReadonlyArray<MicrophoneEntry>,
): Input | null {
  const listed = new Set(order.flatMap((entry) => (isMicrophoneDevice(entry) ? [entry.uid] : [])));
  for (const entry of order) {
    const input = inputs.find((candidate) =>
      isMicrophoneDevice(entry)
        ? candidate.uid === entry.uid
        : KIND_BY_PORT_TYPE[candidate.type] === entry.kind && !listed.has(candidate.uid),
    );
    if (input) return input;
  }
  return null;
}
