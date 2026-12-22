function editDistance(from: string, to: string): number {
  let previous = Array.from({ length: to.length + 1 }, (_, index) => index);
  for (let row = 1; row <= from.length; row++) {
    const current = [row];
    for (let column = 1; column <= to.length; column++) {
      current.push(
        Math.min(
          previous[column]! + 1,
          current[column - 1]! + 1,
          previous[column - 1]! + (from[row - 1] === to[column - 1] ? 0 : 1),
        ),
      );
    }
    previous = current;
  }
  return previous[to.length]!;
}

// Matches the CLI library's own typo hints, which skip root because it also takes a path.
const MAX_EDITS = 2;

export function closestCommand(typed: string, names: ReadonlyArray<string>): string | undefined {
  let closest: string | undefined;
  let fewestEdits = MAX_EDITS + 1;
  for (const name of names) {
    const edits = editDistance(typed, name);
    if (edits < fewestEdits) {
      closest = name;
      fewestEdits = edits;
    }
  }
  return closest;
}
