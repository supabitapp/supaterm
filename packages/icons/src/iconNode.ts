interface FilledPath {
  readonly d: string;
  readonly fill: "currentColor";
  readonly fillRule?: "evenodd";
  readonly stroke?: never;
}

interface StrokedPath {
  readonly d: string;
  readonly fill: "none" | "currentColor";
  readonly fillRule?: "evenodd";
  readonly stroke: "currentColor";
  readonly strokeOpacity?: string;
  readonly strokeWidth: string;
  readonly strokeLinecap: "butt" | "round" | "square";
  readonly strokeLinejoin: "miter" | "round" | "bevel";
  readonly strokeDasharray?: string;
}

export type IconPath = FilledPath | StrokedPath;
export type IconNode = ReadonlyArray<string | IconPath>;

const DEFAULT_STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: "2",
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

export function iconPaths(node: IconNode): ReadonlyArray<IconPath> {
  return node.map((path) => (typeof path === "string" ? { ...DEFAULT_STROKE, d: path } : path));
}
