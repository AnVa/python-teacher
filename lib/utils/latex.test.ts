import { describe, expect, it } from "vitest";
import { formulasToText } from "./latex";

describe("formulasToText", () => {
  it("shows a formula that starts with a number", () => {
    expect(formulasToText("this is $3 \\times 3^2 = 27.0$. Since")).toBe("this is `3 × 3^2 = 27.0`. Since");
    expect(formulasToText("is $3 \\cdot x^2$, so")).toBe("is `3 · x^2`, so");
  });

  it("shows fractions, roots, powers and names of functions", () => {
    expect(formulasToText("$\\frac{\\partial y}{\\partial x} = 3x^{2}$")).toBe("`(∂ y)/(∂ x) = 3x^2`");
    expect(formulasToText("$\\frac{dy}{dx}$ and $\\sqrt{x^{n+1}}$")).toBe("`dy/dx` and `√(x^(n+1))`");
    expect(formulasToText("$-\\log(p_{\\text{true}})$")).toBe("`-log(p_true)`");
  });

  it("shows formulas on their own lines and in the other brackets", () => {
    expect(formulasToText("so\n$$\ny = x^3\n$$\nend")).toBe("so\n`y = x^3`\nend");
    expect(formulasToText("\\(a \\le b\\) and \\[c = 1\\]")).toBe("`a ≤ b` and `c = 1`");
  });

  it("leaves money, shell variables and inline code alone", () => {
    for (const text of ["it costs $5 and $6 today", "from $5/$6 to $10", "$5 to 10$ a month", 'use `f"$x$"` here', "$HOME and $PATH"]) {
      expect(formulasToText(text)).toBe(text);
    }
  });
});
