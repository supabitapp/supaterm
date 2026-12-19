import * as Schema from "effect/Schema";
import {
  RawSnapshotDataSchema,
  resolveViewport,
  type AuditPlatform,
  type AuditRect as Rect,
  type AuditViewport,
} from "../mobile-audit/diff.ts";

export type { Rect };

const rectangle = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});

const NodeSchema = Schema.Struct({
  ...RawSnapshotDataSchema.fields.nodes.value.fields,
  kind: Schema.optional(Schema.String),
  bundleId: Schema.optional(Schema.String),
  editable: Schema.optional(Schema.Boolean),
  clickable: Schema.optional(Schema.Boolean),
  scrollable: Schema.optional(Schema.Boolean),
  focused: Schema.optional(Schema.Boolean),
  value: Schema.optional(Schema.String),
  placeholder: Schema.optional(Schema.String),
  hintShowing: Schema.optional(Schema.Boolean),
});

const SnapshotSchema = Schema.Struct({
  ...RawSnapshotDataSchema.fields,
  nodes: Schema.Array(NodeSchema),
  appBundleId: Schema.optional(Schema.String),
  keyboard: Schema.optional(
    Schema.Struct({
      kind: Schema.optional(Schema.String),
      frame: Schema.optional(rectangle),
      rect: Schema.optional(rectangle),
    }),
  ),
});

export type SnapshotNode = typeof NodeSchema.Type;
export type Snapshot = typeof SnapshotSchema.Type & { readonly viewport: AuditViewport };

const decodeRaw = Schema.decodeUnknownSync(SnapshotSchema);

export function decodeSnapshot(input: unknown): Snapshot {
  const raw = decodeRaw(input);
  const viewport = resolveViewport({}, raw);
  if (!viewport || viewport.width <= 0 || viewport.height <= 0) throw new Error("Missing viewport");
  return {
    ...raw,
    viewport,
    nodes: raw.nodes.map((node) => ({
      ...node,
      label: node.contentDescription || node.label || node.text || "",
      kind: node.kind ?? node.role,
    })),
  };
}

export function density(snapshot: Snapshot, platform: AuditPlatform) {
  if (platform === "ios") return 1;
  const value = snapshot.androidSnapshot?.pixelDensity;
  if (!value || value < 0) throw new Error("Missing Android pixel density");
  return value;
}

export interface Check {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

export const check = (name: string, pass: boolean, detail: string): Check => ({
  name,
  pass,
  detail,
});

const NOT_CONTROLS = new Set([
  "application",
  "text",
  "image",
  "scroll-area",
  "other",
  "toolbar",
  "tab-bar",
  "activity-indicator",
  "composeview",
  "keyboard",
]);

const area = (rect: Rect) => Math.max(0, rect.width) * Math.max(0, rect.height);

const intersection = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

export const describeRect = (rect: Rect | undefined) =>
  rect
    ? `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}×${Math.round(rect.height)}`
    : "absent";

const name = (node: SnapshotNode) => node.label || node.identifier || node.type || "unlabelled";

export const APP_ID = "com.supaterm.mobile.dev";

const appOwned = (node: SnapshotNode, snapshot: Snapshot) =>
  !node.systemBar &&
  !node.keyboardOwned &&
  node.role !== "UIAccessibilityElementKBKey" &&
  node.visibleToUser !== false &&
  (!node.bundleId || node.bundleId === (snapshot.appBundleId ?? APP_ID));

const isControl = (node: SnapshotNode, snapshot: Snapshot) =>
  node.hittable === true &&
  !(node.kind === "group" && node.clickable === false) &&
  !NOT_CONTROLS.has(node.kind ?? "") &&
  visible(node, snapshot);

function ancestors(node: SnapshotNode, byIndex: ReadonlyMap<number, SnapshotNode>): SnapshotNode[] {
  const chain: SnapshotNode[] = [];
  for (let parent = node.parentIndex; parent !== undefined;) {
    const next = byIndex.get(parent);
    if (!next || chain.includes(next)) break;
    chain.push(next);
    parent = next.parentIndex;
  }
  return chain;
}

const viewportRect = (snapshot: Snapshot): Rect => ({ x: 0, y: 0, ...snapshot.viewport });

export function keyboardRect(snapshot: Snapshot): Rect | undefined {
  if (snapshot.keyboard?.kind === "absent") return undefined;
  if (snapshot.keyboard?.frame) return snapshot.keyboard.frame;
  if (snapshot.keyboard?.rect) return snapshot.keyboard.rect;
  return snapshot.nodes.find((node) => node.type === "Keyboard" || node.kind === "keyboard")?.rect;
}

const TAB_LABELS = new Set(["Threads", "Issues", "Pulls", "Pull requests", "Usage", "Settings"]);

export function tabBarRect(snapshot: Snapshot): Rect | undefined {
  const native = snapshot.nodes.find(
    (node) => node.kind === "tab-bar" && visible(node, snapshot),
  )?.rect;
  if (native) return native;
  const tabs = snapshot.nodes.filter(
    (node) =>
      visible(node, snapshot) &&
      TAB_LABELS.has(node.label ?? "") &&
      node.rect.y > snapshot.viewport.height * 0.7,
  );
  if (tabs.length < 2) return undefined;
  const left = Math.min(...tabs.map((tab) => tab.rect!.x));
  const top = Math.min(...tabs.map((tab) => tab.rect!.y));
  const right = Math.max(...tabs.map((tab) => tab.rect!.x + tab.rect!.width));
  const bottom = Math.max(...tabs.map((tab) => tab.rect!.y + tab.rect!.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

const ERROR_TEXT =
  /\b(Render Error|Uncaught Error|Unhandled JS Exception|Syntax Error|keeps stopping|isn't responding)\b/i;

export function layoutChecks(snapshot: Snapshot, bundleId: string): Check[] {
  const viewport = viewportRect(snapshot);
  const byIndex = new Map(snapshot.nodes.map((node) => [node.index, node]));
  const controls = snapshot.nodes.filter((node) => isControl(node, snapshot));
  const errors = snapshot.nodes.filter(
    (node) => node.visibleToUser !== false && ERROR_TEXT.test(node.label ?? ""),
  );

  const clipped = controls.filter((node) => {
    const visible = intersection(node.rect!, viewport);
    if (visible === 0 || visible >= area(node.rect!) * 0.98) return false;
    return !ancestors(node, byIndex).some(
      (parent) =>
        parent.scrollable ||
        ["scroll-area", "list", "table", "collection"].includes(parent.kind ?? ""),
    );
  });

  const siblings = controls.filter(
    (node) => !ancestors(node, byIndex).some((parent) => parent.kind === "tab-bar"),
  );
  const stacked: string[] = [];
  for (const [index, a] of siblings.entries()) {
    for (const b of siblings.slice(index + 1)) {
      if (a.parentIndex !== b.parentIndex) continue;
      const shared = intersection(a.rect!, b.rect!);
      if (shared < Math.min(area(a.rect!), area(b.rect!)) * 0.25) continue;
      const same =
        describeRect(a.rect) === describeRect(b.rect) &&
        (!a.label || !b.label || a.label === b.label);
      if (!same) stacked.push(`"${name(a)}" and "${name(b)}"`);
    }
  }

  const bars = snapshot.nodes.filter((node) => node.systemBar && node.rect);
  const underBars = controls.filter((node) =>
    bars.some((bar) => intersection(node.rect!, bar.rect!) > area(node.rect!) * 0.3),
  );

  const keyboard = keyboardRect(snapshot);
  const coveredInputs = keyboard
    ? snapshot.nodes.filter(
        (node) =>
          isInput(node) &&
          node.rect &&
          appOwned(node, snapshot) &&
          intersection(node.rect, keyboard) > area(node.rect) * 0.3,
      )
    : [];

  const list = (nodes: ReadonlyArray<SnapshotNode>) =>
    nodes.map((node) => `"${name(node)}" at ${describeRect(node.rect)}`).join(", ");
  return [
    check(
      "app in front",
      snapshot.appBundleId === undefined || snapshot.appBundleId === bundleId,
      snapshot.appBundleId ?? "unknown",
    ),
    check("no error screen", errors.length === 0, errors.map(name).join(", ") || "none"),
    check("no control cut off by the screen edge", clipped.length === 0, list(clipped) || "none"),
    check("no controls stacked on each other", stacked.length === 0, stacked.join("; ") || "none"),
    check("no control under a system bar", underBars.length === 0, list(underBars) || "none"),
    check(
      "no input under the keyboard",
      coveredInputs.length === 0,
      keyboard ? list(coveredInputs) || "none" : "no keyboard",
    ),
  ];
}

export function visible(
  node: SnapshotNode,
  snapshot: Snapshot,
): node is SnapshotNode & { rect: Rect } {
  return (
    !!node.rect && appOwned(node, snapshot) && intersection(node.rect, viewportRect(snapshot)) > 0
  );
}

export function findLabel(snapshot: Snapshot, pattern: RegExp) {
  const matches = snapshot.nodes.filter(
    (node) => visible(node, snapshot) && pattern.test(node.label ?? ""),
  );
  return (
    matches.find((node) => node.kind === "button" && node.hittable !== false) ??
    matches.find((node) => node.hittable === true) ??
    matches[0]
  );
}

export const pullRequestsHeading = (snapshot: Snapshot) =>
  snapshot.nodes.find(
    (node) =>
      visible(node, snapshot) &&
      node.label === "Pull requests" &&
      node.kind !== "button" &&
      !node.type?.endsWith("Button"),
  );

const isInput = (node: SnapshotNode) =>
  node.editable === true ||
  node.kind === "text-field" ||
  node.kind === "text-view" ||
  node.type?.endsWith("EditText") === true;

export const composer = (snapshot: Snapshot) =>
  snapshot.nodes
    .filter(
      (node) =>
        visible(node, snapshot) &&
        isInput(node) &&
        !/search/i.test(node.label ?? "") &&
        node.rect.y + node.rect.height > snapshot.viewport.height * 0.25,
    )
    .toSorted((a, b) => b.rect!.y - a.rect!.y)[0];

export function inside(rect: Rect | undefined, snapshot: Snapshot) {
  return (
    !!rect &&
    area(rect) > 0 &&
    rect.x >= -1 &&
    rect.y >= -1 &&
    rect.x + rect.width <= snapshot.viewport.width + 1 &&
    rect.y + rect.height <= snapshot.viewport.height + 1
  );
}

export function composerChecks(snapshot: Snapshot, typing = false) {
  const input = composer(snapshot)?.rect;
  const keyboard = keyboardRect(snapshot);
  const checks = [
    check("composer inside the screen", inside(input, snapshot), describeRect(input)),
  ];
  if (typing)
    checks.push(
      check(
        "composer above the keyboard",
        !!input && !!keyboard && input.y + input.height <= keyboard.y + 1,
        `composer ${describeRect(input)}, keyboard ${describeRect(keyboard)}`,
      ),
    );
  return checks;
}

function orderedControls(
  snapshot: Snapshot,
  title: string,
  nodes: readonly (SnapshotNode | undefined)[],
) {
  const detail = nodes
    .map((node) => `${node?.label ?? "missing"} ${describeRect(node?.rect)}`)
    .join(", ");
  return check(
    title,
    nodes.every((node, index) => {
      const previous = nodes[index - 1]?.rect;
      return (
        node?.rect &&
        inside(node.rect, snapshot) &&
        node.hittable !== false &&
        (!previous ||
          (previous.y + previous.height <= node.rect.y + 1 &&
            previous.x < node.rect.x + node.rect.width &&
            node.rect.x < previous.x + previous.width))
      );
    }),
    detail,
  );
}

export function settingsChecks(snapshot: Snapshot) {
  return [
    orderedControls(snapshot, "Settings rows visible and ordered", [
      findLabel(snapshot, /^Environments(?:,|$)/i),
      findLabel(snapshot, /^General$/i),
      findLabel(snapshot, /^Appearance$/i),
      findLabel(snapshot, /^Thread rows$/i),
    ]),
  ];
}

export function environmentChecks(snapshot: Snapshot) {
  const add = findLabel(snapshot, /^Connect an environment$/i);
  const manage = snapshot.nodes.find(
    (node) =>
      visible(node, snapshot) && /^Manage .+/.test(node.label ?? "") && inside(node.rect, snapshot),
  );
  const label = manage?.label?.slice("Manage ".length);
  const matching = (actions: string[]) =>
    snapshot.nodes.find(
      (node) =>
        visible(node, snapshot) && actions.some((action) => node.label === `${action} ${label}`),
    );
  const controls = [manage, matching(["Pin", "Unpin"]), matching(["Enable"])];
  const rects = controls.flatMap((node) => (node?.rect ? [node.rect] : []));
  return [
    check(
      "Connect an environment action visible",
      inside(add?.rect, snapshot) && add?.hittable !== false,
      describeRect(add?.rect),
    ),
    check(
      "Manage, Pin and Enable share one row without overlap",
      rects.length === 3 &&
        controls.every((node) => node?.hittable !== false) &&
        Math.max(...rects.map((r) => r.y)) < Math.min(...rects.map((r) => r.y + r.height)) &&
        rects.every(
          (r, i) =>
            inside(r, snapshot) &&
            rects.slice(i + 1).every((other) => intersection(r, other) === 0),
        ),
      controls.map((node) => `${node?.label ?? "missing"} ${describeRect(node?.rect)}`).join(", "),
    ),
  ];
}

export function pairingChecks(snapshot: Snapshot) {
  const input = (label: string) =>
    snapshot.nodes.find((node) => visible(node, snapshot) && isInput(node) && node.label === label);
  return [
    orderedControls(snapshot, "Address and Code fields visible and ordered", [
      input("Address"),
      input("Code"),
    ]),
  ];
}
