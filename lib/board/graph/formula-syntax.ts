import { MAX_GRAPH_FORMULA_LENGTH } from "./model";

const MAX_GROUP_DEPTH = 24;
const TOKENS = /\\(?:[A-Za-z]+|[^\r\n])|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z0-9_]*|\s+|[\s\S]/gu;
const ATOM = /^(?:\d|\.\d|[a-z_])/i;
const SPACING = /^(?:\s+|\\(?:[,;!: ]|quad|qquad|enspace|displaystyle|textstyle|[bB]igg?))$/;
const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const ALIASES: Readonly<Record<string, string>> = {
  tg: "tan", ctg: "cot", lg: "log10", nthroot: "nthRoot",
  arcsin: "asin", arccos: "acos", arctan: "atan",
};
const LATEX_FUNCTIONS = new Set([
  "sin", "cos", "tan", "cot", "asin", "acos", "atan", "sinh", "cosh", "tanh",
  "sqrt", "cbrt", "nthRoot", "abs", "exp", "ln", "log", "log10", "log2", "min", "max",
]);
const SYMBOLS: Readonly<Record<string, string>> = {
  "−": "-", "–": "-", "—": "-", "×": "*", "·": "*", "⋅": "*", "÷": "/", "≤": "<=", "≥": ">=",
  "\\times": "*", "\\cdot": "*", "\\div": "/", "\\le": "<=", "\\leq": "<=", "\\leqslant": "<=",
  "\\ge": ">=", "\\geq": ">=", "\\geqslant": ">=", "\\lt": "<", "\\gt": ">",
  "\\{": "{", "\\}": "}", "\\lbrace": "{", "\\rbrace": "}", "\\vert": "|", "∣": "|",
};

function canonicalName(name: string): string {
  const lower = name.toLowerCase();
  return Object.hasOwn(ALIASES, lower) ? ALIASES[lower] : lower;
}

function unwrapMath(source: string): string {
  const wrappers = [["$$", "$$"], ["$", "$"], ["\\(", "\\)"], ["\\[", "\\]"]] as const;
  for (const [start, end] of wrappers) {
    if (source.startsWith(start) && source.endsWith(end) && source.length >= start.length + end.length) {
      return source.slice(start.length, -end.length).trim();
    }
  }
  return source;
}

function delimiter(token: string, opening: boolean): string {
  if (token === "|" || token === "\\vert" || token === "\\lvert" || token === "\\rvert") {
    return opening ? "\\lvert" : "\\rvert";
  }
  if (opening && (token === "(" || token === "[")) return token;
  if (!opening && (token === ")" || token === "]")) return token;
  if (opening && (token === "\\{" || token === "\\lbrace")) return "{";
  if (!opening && (token === "\\}" || token === "\\rbrace")) return "}";
  throw new Error("Проверьте скобки после команд LaTeX \\left и \\right.");
}

function tokenize(source: string): string[] {
  const withPowers = source.replace(/[⁺⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (power) => {
    const exponent = Array.from(power, (digit) => digit === "⁺" ? "+" : digit === "⁻" ? "-" : SUPERSCRIPTS.indexOf(digit)).join("");
    return exponent.length === 1 && /\d/.test(exponent) ? `^${exponent}` : `^{${exponent}}`;
  });
  const tokens = withPowers.match(TOKENS) ?? [];
  const normalized: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (/^\\(?:left|right|[bB]igg?[lr])$/.test(token)) {
      index += 1;
      while (SPACING.test(tokens[index] ?? "")) index += 1;
      normalized.push(delimiter(tokens[index] ?? "", token === "\\left" || token.endsWith("l")));
    } else if (SPACING.test(token)) {
      // LaTeX spacing commands preserve token separation without changing precedence.
      if (token.startsWith("\\")) normalized.push(" ");
      else normalized.push(token);
    } else {
      normalized.push(Object.hasOwn(SYMBOLS, token) ? SYMBOLS[token] : token);
    }
  }
  return normalized;
}

type Closing = ")" | "]" | "}" | "|";
type Factor = "none" | "plain" | "converted";

class FormulaReader {
  private position = 0;

  constructor(private readonly tokens: readonly string[]) {}

  read(closing?: Closing, depth = 0): string {
    if (depth > MAX_GROUP_DEPTH) throw new Error("Слишком много вложенных скобок и функций.");
    const output: string[] = [];
    let previous: Factor = "none";

    const append = (text: string, factor: Factor, startsFactor = factor !== "none") => {
      if (startsFactor && previous !== "none" && (factor === "converted" || previous === "converted")) {
        output.push("*");
      }
      output.push(text);
      previous = factor;
    };

    while (this.position < this.tokens.length) {
      const token = this.tokens[this.position++];
      if (closing && this.isClosing(token, closing, previous)) return output.join("").trim();
      if ([")", "]", "}", "\\rvert"].includes(token)) throw new Error("Проверьте пары скобок и вертикальных черт.");
      if (/^\s+$/.test(token)) {
        output.push(token);
      } else if (token === "(" || token === "[" || token === "{") {
        const end = token === "(" ? ")" : token === "[" ? "]" : "}";
        append(`${token}${this.read(end, depth + 1)}${end}`, token === "{" ? "none" : "plain", token === "(");
      } else if (token === "^" && this.peek() === "{") {
        append(`^(${this.group("{", "}", depth)})`, "plain", false);
      } else if (token === "|" || token === "\\lvert") {
        append(this.absolute(depth), "converted");
      } else if (token === "π" || token === "Π" || token === "\\pi") {
        append(" pi ", "plain");
      } else if (token === "√" || token === "∛" || token === "∜" || token.startsWith("\\")) {
        append(this.command(token, depth), "converted");
      } else if (ATOM.test(token)) {
        append(this.atom(token, depth), "plain");
      } else {
        append(token, "none");
      }
    }
    if (closing === "|") throw new Error("Закройте модуль второй вертикальной чертой.");
    if (closing) throw new Error("Закройте скобку в формуле.");
    return output.join("").trim();
  }

  private isClosing(token: string, closing: Closing, previous: Factor): boolean {
    if (closing !== "|") return token === closing;
    return token === "\\rvert" || (token === "|" && previous !== "none");
  }

  private peek(): string | undefined {
    let index = this.position;
    while (/^\s+$/.test(this.tokens[index] ?? "")) index += 1;
    return this.tokens[index];
  }

  private take(): string {
    while (/^\s+$/.test(this.tokens[this.position] ?? "")) this.position += 1;
    return this.tokens[this.position++] ?? "";
  }

  private group(open: string, close: Closing, depth: number): string {
    if (this.take() !== open) throw new Error(`Ожидается аргумент в скобках ${open}…${close}.`);
    return this.read(close, depth + 1);
  }

  private absolute(depth: number): string {
    const body = this.read("|", depth + 1);
    if (!body) throw new Error("Введите выражение внутри модуля.");
    return `abs(${body})`;
  }

  private atom(token: string, depth: number): string {
    const name = canonicalName(token);
    if (!token.endsWith("_") || this.peek() !== "{") return name;
    const value = this.group("{", "}", depth);
    if (!/^[a-z0-9]+$/.test(value)) throw new Error("В индексе имени используйте латинские буквы или цифры.");
    return name + value + (ATOM.test(this.tokens[this.position] ?? "") ? " " : "");
  }

  private argument(depth: number): string {
    if (depth > MAX_GROUP_DEPTH) throw new Error("Слишком много вложенных скобок и функций.");
    if (this.peek() === "(") return this.group("(", ")", depth);
    if (this.peek() === "{") return this.group("{", "}", depth);
    const token = this.take();
    if (token === "|" || token === "\\lvert") return this.absolute(depth);
    if (token === "π" || token === "Π" || token === "\\pi") return "pi";
    if (ATOM.test(token)) return this.atom(token, depth);
    if (token === "√" || token === "∛" || token === "∜" || token.startsWith("\\")) return this.command(token, depth + 1);
    throw new Error("Укажите аргумент функции или корня в скобках.");
  }

  private command(token: string, depth: number): string {
    if (["\\frac", "\\dfrac", "\\tfrac"].includes(token)) {
      const numerator = this.group("{", "}", depth);
      const denominator = this.group("{", "}", depth);
      return `((${numerator})/(${denominator}))`;
    }
    if (token === "\\sqrt" || token === "√" || token === "∛" || token === "∜") {
      const index = this.peek() === "[" ? this.group("[", "]", depth) : undefined;
      const argument = this.argument(depth);
      if (index !== undefined) return `nthRoot(${argument},${index})`;
      if (token === "∜") return `nthRoot(${argument},4)`;
      return `${token === "∛" ? "cbrt" : "sqrt"}(${argument})`;
    }
    const named = token === "\\operatorname" || token === "\\mathrm";
    const name = canonicalName(named ? this.group("{", "}", depth) : token.slice(1));
    if (named && (name === "e" || name === "pi")) return name;
    if (!LATEX_FUNCTIONS.has(name)) throw new Error(`Команда LaTeX «${token}» не поддерживается.`);

    let base: string | undefined;
    if (name === "log" && this.peek() === "_") {
      this.take();
      base = this.argument(depth);
    } else if (name === "log" && /^_\d+$/.test(this.peek() ?? "")) {
      base = this.take().slice(1);
    }
    let power: string | undefined;
    if (this.peek() === "^") {
      this.take();
      power = this.argument(depth);
    }
    const argument = this.argument(depth);
    if (power?.replace(/\s/g, "") === "-1" && ["sin", "cos", "tan"].includes(name)) return `a${name}(${argument})`;
    const call = `${name}(${base === undefined ? argument : `${argument},${base}`})`;
    return power === undefined ? call : `(${call}^(${power}))`;
  }
}

/** Converts supported notation to the bounded scalar parser's input format. */
export function normalizeGraphFormula(formula: string): string {
  if (formula.length > MAX_GRAPH_FORMULA_LENGTH) {
    throw new Error(`Формула длиннее ${MAX_GRAPH_FORMULA_LENGTH} символов.`);
  }
  return new FormulaReader(tokenize(unwrapMath(formula.trim()))).read();
}
