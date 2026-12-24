import * as Schema from "effect/Schema";

export const DOT_FORMULA_MAX_LENGTH = 200;

const DOT_FORMULA_VARIABLES = ["t", "i", "j", "x", "y", "along", "n"] as const;
export type DotFormulaVariable = (typeof DOT_FORMULA_VARIABLES)[number];
export type DotFormulaInput = Readonly<Record<DotFormulaVariable, number>>;

type Evaluate = (input: DotFormulaInput) => number;

const FUNCTIONS: Readonly<
  Record<string, readonly [arity: number, apply: (...args: number[]) => number]>
> = {
  sin: [1, Math.sin],
  cos: [1, Math.cos],
  tan: [1, Math.tan],
  abs: [1, Math.abs],
  sqrt: [1, Math.sqrt],
  floor: [1, Math.floor],
  ceil: [1, Math.ceil],
  round: [1, Math.round],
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
};

const CONSTANTS: Readonly<Record<string, number>> = { pi: Math.PI };

const TOKEN = /\s*(\d+\.?\d*|\.\d+|[a-z][a-z0-9]*|\*\*|<=|>=|==|!=|[-+*/%^<>?:(),])/iy;

const COMPARISONS: Readonly<Record<string, (left: number, right: number) => boolean>> = {
  "<": (left, right) => left < right,
  ">": (left, right) => left > right,
  "<=": (left, right) => left <= right,
  ">=": (left, right) => left >= right,
  "==": (left, right) => left === right,
  "!=": (left, right) => left !== right,
};

const isVariable = (name: string): name is DotFormulaVariable =>
  (DOT_FORMULA_VARIABLES as ReadonlyArray<string>).includes(name);

class DotFormulaProblem extends Schema.TaggedError<DotFormulaProblem>()("DotFormulaProblem", {
  problem: Schema.String,
}) {}

const isDotFormulaProblem = Schema.is(DotFormulaProblem);
const problem = (message: string) => new DotFormulaProblem({ problem: message });

function tokenize(source: string): string[] {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(source);
    if (match?.[1] === undefined) {
      if (source.slice(at).trim() === "") break;
      throw problem(`Unexpected "${source.slice(at).trim().slice(0, 12)}".`);
    }
    tokens.push(match[1]);
  }
  return tokens;
}

function parse(tokens: ReadonlyArray<string>): Evaluate {
  let at = 0;
  const peek = () => tokens[at];
  const take = (expected?: string) => {
    const token = tokens[at];
    if (token === undefined || (expected !== undefined && token !== expected)) {
      throw problem(
        expected === undefined
          ? "The formula ends early."
          : `Expected "${expected}" but found ${token === undefined ? "the end" : `"${token}"`}.`,
      );
    }
    at += 1;
    return token;
  };

  const primary = (): Evaluate => {
    const token = take();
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
    if (!/^[a-z]/.test(name)) throw problem(`Unexpected "${token}".`);
    if (peek() === "(") {
      const entry = FUNCTIONS[name];
      if (entry === undefined) {
        throw problem(
          `Unknown function "${token}". Use one of: ${Object.keys(FUNCTIONS).join(", ")}.`,
        );
      }
      const [arity, apply] = entry;
      take("(");
      const args: Evaluate[] = [ternary()];
      while (peek() === ",") {
        take(",");
        args.push(ternary());
      }
      take(")");
      if (args.length !== arity) {
        throw problem(`${name} takes ${arity} argument${arity === 1 ? "" : "s"}.`);
      }
      const [first, second] = args;
      if (first === undefined) throw problem(`${name} needs an argument.`);
      return second === undefined
        ? (input) => apply(first(input))
        : (input) => apply(first(input), second(input));
    }
    if (isVariable(name)) return (input) => input[name];
    const constant = CONSTANTS[name];
    if (constant !== undefined) return () => constant;
    throw problem(
      `Unknown name "${token}". Use one of: ${[...DOT_FORMULA_VARIABLES, ...Object.keys(CONSTANTS)].join(", ")}.`,
    );
  };

  const power = (): Evaluate => {
    const base = primary();
    if (peek() !== "**" && peek() !== "^") return base;
    take();
    const exponent = unary();
    return (input) => Math.pow(base(input), exponent(input));
  };

  const unary = (): Evaluate => {
    if (peek() === "-") {
      take();
      const operand = unary();
      return (input) => -operand(input);
    }
    if (peek() === "+") {
      take();
      return unary();
    }
    return power();
  };

  const product = (): Evaluate => {
    let left = unary();
    for (
      let operator = peek();
      operator === "*" || operator === "/" || operator === "%";
      operator = peek()
    ) {
      take();
      const before = left;
      const right = unary();
      left =
        operator === "*"
          ? (input) => before(input) * right(input)
          : operator === "/"
            ? (input) => before(input) / right(input)
            : (input) => before(input) % right(input);
    }
    return left;
  };

  const sum = (): Evaluate => {
    let left = product();
    for (let operator = peek(); operator === "+" || operator === "-"; operator = peek()) {
      take();
      const before = left;
      const right = product();
      left =
        operator === "+"
          ? (input) => before(input) + right(input)
          : (input) => before(input) - right(input);
    }
    return left;
  };

  const comparison = (): Evaluate => {
    const left = sum();
    const compare = COMPARISONS[peek() ?? ""];
    if (compare === undefined) return left;
    take();
    const right = sum();
    return (input) => (compare(left(input), right(input)) ? 1 : 0);
  };

  function ternary(): Evaluate {
    const condition = comparison();
    if (peek() !== "?") return condition;
    take("?");
    const whenTrue = ternary();
    take(":");
    const whenFalse = ternary();
    return (input) => (condition(input) !== 0 ? whenTrue(input) : whenFalse(input));
  }

  const formula = ternary();
  const rest = peek();
  if (rest !== undefined) throw problem(`Unexpected "${rest}".`);
  return formula;
}

export type CompiledDotFormula =
  | {
      readonly ok: true;
      /** 0 where the formula has no finite value. */
      readonly evaluate: Evaluate;
    }
  | { readonly ok: false; readonly problem: string };

/**
 * Compiles arithmetic over a dot's coordinates into a function. The source is never executed as
 * code: it can only read the variables, call the listed math functions and return a number.
 * With `wraps`, the value wraps into 0 to 1 instead of being held between -1 and 1.
 */
export function compileDotFormula(
  source: string,
  options?: { readonly wraps?: boolean },
): CompiledDotFormula {
  if (source.length > DOT_FORMULA_MAX_LENGTH) {
    return { ok: false, problem: `Keep the formula within ${DOT_FORMULA_MAX_LENGTH} characters.` };
  }
  try {
    const formula = parse(tokenize(source));
    const wraps = options?.wraps === true;
    return {
      ok: true,
      evaluate: (input) => {
        const value = formula(input);
        if (!Number.isFinite(value)) return 0;
        return wraps ? value - Math.floor(value) : Math.min(1, Math.max(-1, value));
      },
    };
  } catch (error) {
    if (isDotFormulaProblem(error)) return { ok: false, problem: error.problem };
    throw error;
  }
}
