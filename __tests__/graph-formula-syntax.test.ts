import { describe, expect, it } from "vitest";

import { normalizeGraphFormula } from "@/lib/board/graph/formula-syntax";
import { MAX_GRAPH_FORMULA_LENGTH } from "@/lib/board/graph/model";

describe("graph formula notation", () => {
  it.each([
    ["  y = TG(x) + CTG(x) + LG(100) − x³  ", "y = tan(x) + cot(x) + log10(100) - x^3"],
    ["y=2×x²+π÷4 ≤ 2", "y=2*x^2+ pi /4 <= 2"],
    ["2e-3x+(4, a_2)", "2e-3x+(4, a_2)"],
    ["x⁻¹²", "x^(-12)"],
    ["|x||x-1|(x+2)", "abs(x)*abs(x-1)*(x+2)"],
    ["||x|-2|^3", "abs(abs(x)-2)^3"],
    ["x|x+|x-1||", "x*abs(x+abs(x-1))"],
    ["2√(x²+1)+∛x+∜16", "2*sqrt(x^2+1)+cbrt(x)+nthRoot(16,4)"],
    ["sqrt(x)+nthroot(-8,3)", "sqrt(x)+nthRoot(-8,3)"],
    ["2Πx+√a_{1}", "2 pi x+sqrt(a_1)"],
    [String.raw`$y=\sqrt[3]{x^{2}+1}+\frac{1}{\left|x\right|}$`, "y=nthRoot(x^(2)+1,3)+((1)/(abs(x)))"],
    [String.raw`\(y=x\,\sin\left(\frac{x}{2}\right)\)`, "y=x *sin(((x)/(2)))"],
    [String.raw`\[\sin^{2}(x)+\log_{2}(x)+\operatorname{abs}(x)\]`, "(sin(x)^(2))+log(x,2)+abs(x)"],
    [String.raw`a_{1} \left(-x,\frac{1}{2}\right)`, "a_1 (-x,((1)/(2)))"],
    [String.raw`y=x\left\{-1\le x<2\right\}{y>0}`, "y=x{-1<= x<2}{y>0}"],
    [String.raw`\lvert a\lvert x\rvert\rvert`, "abs(a*abs(x))"],
    [String.raw`$$\displaystyle\left[\mathrm{e},\sqrt{4}\right]$$`, "[e,sqrt(4)]"],
    ["y={a:1}", "y={a:1}"],
  ])("normalizes %s", (formula, normalized) => {
    expect(normalizeGraphFormula(formula)).toBe(normalized);
  });

  it.each([
    ["|x+1", /Закройте модуль/],
    ["x||y", /Закройте модуль/],
    ["√", /аргумент функции или корня/],
    [String.raw`\lvert\rvert`, /внутри модуля/],
    [String.raw`\frac{x}`, /Ожидается аргумент/],
    [String.raw`\left|x\right)`, /пары скобок/],
    [String.raw`\sum{x}`, /не поддерживается/],
    [`${"(".repeat(25)}x${")".repeat(25)}`, /вложенных скобок/],
    ["x".repeat(MAX_GRAPH_FORMULA_LENGTH + 1), /длиннее/],
  ])("gives bounded errors for %s", (formula, message) => {
    expect(() => normalizeGraphFormula(formula)).toThrow(message);
  });
});
