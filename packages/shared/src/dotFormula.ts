export const DOT_FORMULA_MAX_LENGTH = 200;

type Evaluate = (slots: Float64Array) => number;
export type DotFormulaFunction = readonly [arity: 1 | 2 | 3, apply: (...args: number[]) => number];

const FUNCTIONS: Readonly<Record<string, DotFormulaFunction>> = {
  sin: [1, Math.sin],
  cos: [1, Math.cos],
  tan: [1, Math.tan],
  abs: [1, Math.abs],
  sqrt: [1, Math.sqrt],
  floor: [1, Math.floor],
  ceil: [1, Math.ceil],
  round: [1, Math.round],
  trunc: [1, Math.trunc],
  sign: [1, Math.sign],
  exp: [1, Math.exp],
  log: [1, Math.log],
  fract: [1, (value) => value - Math.floor(value)],
  min: [2, Math.min],
  max: [2, Math.max],
  pow: [2, Math.pow],
  mod: [2, (left, right) => left - right * Math.floor(left / right)],
  hypot: [2, Math.hypot],
  atan2: [2, Math.atan2],
  clamp: [3, (value, low, high) => (value < low ? low : value > high ? high : value)],
};

const CONSTANTS: Readonly<Record<string, number>> = { pi: Math.PI };

const TOKEN =
  /\s*(\d+\.?\d*(?:e[-+]?\d+)?|\.\d+|[a-z][a-z0-9]*|\*\*|<=|>=|==|!=|&&|\|\||[-+*/%^<>?:(),=;!])/iy;

const COMPARISONS: Readonly<Record<string, (left: number, right: number) => boolean>> = {
  "<": (left, right) => left < right,
  ">": (left, right) => left > right,
  "<=": (left, right) => left <= right,
  ">=": (left, right) => left >= right,
  "==": (left, right) => left === right,
  "!=": (left, right) => left !== right,
};

const ZERO: Evaluate = () => 0;

export interface DotProgramOptions {
  /** The names the caller fills in before each run, in slot order. */
  readonly inputs: ReadonlyArray<string>;
  readonly functions?: Readonly<Record<string, DotFormulaFunction>>;
  readonly constants?: Readonly<Record<string, number>>;
}

export type CompiledDotProgram =
  | {
      readonly ok: true;
      /** The inputs first, in the order given, then every name the program assigns. */
      readonly slots: Float64Array;
      /** Where a name's value is after `run`, or undefined when the program never assigns it. */
      readonly slotOf: (name: string) => number | undefined;
      /** Reads the inputs from `slots` and writes every assigned name back to it. */
      readonly run: () => void;
    }
  | { readonly ok: false; readonly problem: string };

/**
 * Compiles `name = arithmetic;` statements into a function over numbers. The source is never
 * executed as code: it can only read its inputs and earlier names, call the listed math functions
 * and assign numbers. A source that is one expression assigns it to `value`.
 */
export function compileDotProgram(source: string, options: DotProgramOptions): CompiledDotProgram {
  const functions = { ...FUNCTIONS, ...options.functions };
  const constants = { ...CONSTANTS, ...options.constants };
  const slotByName = new Map(options.inputs.map((name, slot) => [name, slot]));
  const assigned = new Set<string>();

  const tokens: string[] = [];
  let problem: string | undefined;
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    const from = TOKEN.lastIndex;
    const match = TOKEN.exec(source);
    if (match?.[1] === undefined) {
      const rest = source.slice(from).trim();
      if (rest !== "") problem = `Unexpected "${rest.slice(0, 12)}".`;
      break;
    }
    tokens.push(match[1]);
  }

  let at = 0;
  const peek = () => tokens[at];
  // Parsing stops at the first problem: every loop below ends once the tokens run out.
  const fail = (message: string): Evaluate => {
    problem ??= message;
    at = tokens.length;
    return ZERO;
  };
  const take = (expected: string) => {
    const token = tokens[at];
    if (token !== expected) {
      fail(`Expected "${expected}" but found ${token === undefined ? "the end" : `"${token}"`}.`);
      return;
    }
    at += 1;
  };
  const names = () =>
    [...slotByName.keys(), ...Object.keys(constants)].join(", ") || "no names yet";

  const call = (name: string, shown: string): Evaluate => {
    const entry = functions[name];
    if (entry === undefined) {
      return fail(`Unknown function "${shown}". Use one of: ${Object.keys(functions).join(", ")}.`);
    }
    const [arity, apply] = entry;
    take("(");
    const args: Evaluate[] = [ternary()];
    while (peek() === ",") {
      take(",");
      args.push(ternary());
    }
    take(")");
    const [first, second, third] = args;
    if (args.length !== arity || first === undefined) {
      return fail(`${name} takes ${arity} argument${arity === 1 ? "" : "s"}.`);
    }
    if (second === undefined) return (slots) => apply(first(slots));
    if (third === undefined) return (slots) => apply(first(slots), second(slots));
    return (slots) => apply(first(slots), second(slots), third(slots));
  };

  const primary = (): Evaluate => {
    const token = tokens[at];
    if (token === undefined) return fail("The formula ends early.");
    at += 1;
    if (token === "(") {
      const inner = ternary();
      take(")");
      return inner;
    }
    if (/^[\d.]/.test(token)) {
      const value = Number(token);
      return () => value;
    }
    const name = token.toLowerCase();
    if (!/^[a-z]/.test(name)) return fail(`Unexpected "${token}".`);
    if (peek() === "(") return call(name, token);
    const slot = slotByName.get(name);
    if (slot !== undefined) return (slots) => slots[slot] ?? 0;
    const constant = constants[name];
    if (constant !== undefined) return () => constant;
    return fail(`Unknown name "${token}". Use one of: ${names()}.`);
  };

  const power = (): Evaluate => {
    const base = primary();
    if (peek() !== "**" && peek() !== "^") return base;
    at += 1;
    const exponent = unary();
    return (slots) => Math.pow(base(slots), exponent(slots));
  };

  const unary = (): Evaluate => {
    const operator = peek();
    if (operator !== "-" && operator !== "+" && operator !== "!") return power();
    at += 1;
    const operand = unary();
    if (operator === "+") return operand;
    return operator === "-"
      ? (slots) => -operand(slots)
      : (slots) => (operand(slots) === 0 ? 1 : 0);
  };

  const product = (): Evaluate => {
    let left = unary();
    for (
      let operator = peek();
      operator === "*" || operator === "/" || operator === "%";
      operator = peek()
    ) {
      at += 1;
      const before = left;
      const right = unary();
      left =
        operator === "*"
          ? (slots) => before(slots) * right(slots)
          : operator === "/"
            ? (slots) => before(slots) / right(slots)
            : (slots) => before(slots) % right(slots);
    }
    return left;
  };

  const sum = (): Evaluate => {
    let left = product();
    for (let operator = peek(); operator === "+" || operator === "-"; operator = peek()) {
      at += 1;
      const before = left;
      const right = product();
      left =
        operator === "+"
          ? (slots) => before(slots) + right(slots)
          : (slots) => before(slots) - right(slots);
    }
    return left;
  };

  const comparison = (): Evaluate => {
    const left = sum();
    const compare = COMPARISONS[peek() ?? ""];
    if (compare === undefined) return left;
    at += 1;
    const right = sum();
    return (slots) => (compare(left(slots), right(slots)) ? 1 : 0);
  };

  const both = (): Evaluate => {
    let left = comparison();
    while (peek() === "&&") {
      at += 1;
      const before = left;
      const right = comparison();
      left = (slots) => (before(slots) !== 0 && right(slots) !== 0 ? 1 : 0);
    }
    return left;
  };

  const either = (): Evaluate => {
    let left = both();
    while (peek() === "||") {
      at += 1;
      const before = left;
      const right = both();
      left = (slots) => (before(slots) !== 0 || right(slots) !== 0 ? 1 : 0);
    }
    return left;
  };

  function ternary(): Evaluate {
    const condition = either();
    if (peek() !== "?") return condition;
    at += 1;
    const whenTrue = ternary();
    take(":");
    const whenFalse = ternary();
    return (slots) => (condition(slots) !== 0 ? whenTrue(slots) : whenFalse(slots));
  }

  const targets: number[] = [];
  const values: Evaluate[] = [];
  const assign = (name: string, value: Evaluate) => {
    let slot = slotByName.get(name);
    if (slot === undefined) slotByName.set(name, (slot = slotByName.size));
    assigned.add(name);
    targets.push(slot);
    values.push(value);
  };
  while (at < tokens.length) {
    const name = tokens[at]?.toLowerCase() ?? "";
    if (tokens[at + 1] === "=" && /^[a-z]/.test(name)) {
      if (functions[name] !== undefined || constants[name] !== undefined) {
        fail(`"${name}" is built in and cannot be assigned.`);
        break;
      }
      at += 2;
      assign(name, ternary());
    } else if (values.length === 0) {
      assign("value", ternary());
    } else {
      fail(`Expected a name and "=" but found "${tokens[at]}".`);
    }
    if (at < tokens.length) take(";");
  }
  if (problem === undefined && values.length === 0) problem = "The formula is empty.";
  if (problem !== undefined) return { ok: false, problem };

  const slots = new Float64Array(slotByName.size);
  return {
    ok: true,
    slots,
    slotOf: (name) => (assigned.has(name) ? slotByName.get(name) : undefined),
    run: () => {
      for (let index = 0; index < values.length; index++) {
        slots[targets[index] ?? 0] = values[index]?.(slots) ?? 0;
      }
    },
  };
}

/** What an agent's formula for one of B's dots may read. */
const DOT_FORMULA_INPUTS = ["t", "i", "j", "x", "y", "along", "n"];

/** Why `source` is not one formula over a dot, or undefined when it is. */
export function dotFormulaProblem(source: string): string | undefined {
  if (source.length > DOT_FORMULA_MAX_LENGTH) {
    return `Keep the formula within ${DOT_FORMULA_MAX_LENGTH} characters.`;
  }
  // A formula is spliced into a larger program, so it may not hold statements of its own.
  if (/[;=]/.test(source.replaceAll(/[=!<>]=/g, "")))
    return 'Write one formula, without "=" or ";".';
  const compiled = compileDotProgram(source, { inputs: DOT_FORMULA_INPUTS });
  return compiled.ok ? undefined : compiled.problem;
}
