import type { KeybindingWhenNode } from "@supaterm/contracts/keybindings";

/**
 * A When editor row with no variable picked yet. Parsing never yields an empty name, so it
 * cannot be mistaken for a condition someone wrote, and it must never reach a saved expression.
 */
export function unsetWhenCondition(): KeybindingWhenNode {
  return { type: "identifier", name: "" };
}

/** Drops unset rows, so they leave the result of the conditions around them unchanged. */
export function omitUnsetWhenConditions(
  node: KeybindingWhenNode | undefined,
): KeybindingWhenNode | undefined {
  if (!node) return undefined;
  switch (node.type) {
    case "identifier":
      return node.name === "" ? undefined : node;
    case "not": {
      const inner = omitUnsetWhenConditions(node.node);
      return inner && { type: "not", node: inner };
    }
    case "and":
    case "or": {
      const left = omitUnsetWhenConditions(node.left);
      const right = omitUnsetWhenConditions(node.right);
      return left && right ? { type: node.type, left, right } : (left ?? right);
    }
  }
}
