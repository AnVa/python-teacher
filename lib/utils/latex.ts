// The screen does not render LaTeX, and models write it anyway, although the prompt forbids it. A formula is shown as inline code with real
// symbols: `3 × 3^2 = 27.0` instead of "$3 \times 3^2 = 27.0$".

const SYMBOLS: Record<string, string> = {
  rightarrow: "→",
  to: "→",
  Rightarrow: "⇒",
  leftarrow: "←",
  leftrightarrow: "↔",
  ne: "≠",
  neq: "≠",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  approx: "≈",
  times: "×",
  cdot: "·",
  dots: "…",
  ldots: "…",
  cdots: "…",
  pm: "±",
  in: "∈",
  infty: "∞",
  sum: "Σ",
  prod: "Π",
  partial: "∂",
  nabla: "∇",
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  Delta: "Δ",
  epsilon: "ε",
  eta: "η",
  theta: "θ",
  lambda: "λ",
  mu: "μ",
  pi: "π",
  sigma: "σ",
  quad: " ",
  left: "",
  right: "",
};

// Commands with arguments in braces are unwrapped by their own rules below; any other unknown one keeps its name: \log → log.
const WITH_ARGUMENTS = new Set(["frac", "dfrac", "tfrac", "sqrt", "text", "mathrm", "mathbf", "mathit", "operatorname"]);

const MAX_PLAIN_FORMULA = 60;

// Inline code comes first, so that a dollar sign inside it is never taken for a formula. "$$...$$" and "\[...\]" may span lines.
const CODE_OR_FORMULA_RE = /(`+[^`]*`+)|\$\$([^$]+)\$\$|\\\[([\s\S]+?)\\\]|\\\(([^\n]+?)\\\)|\$([^$\n]+)\$(?!\d)/g;

const grouped = (text: string) => (/^[\p{L}\p{N}_.]+$/u.test(text) ? text : `(${text})`);

function toPlainText(formula: string): string {
  return formula
    .replace(/\\([A-Za-z]+)/g, (whole, name: string) => (WITH_ARGUMENTS.has(name) ? whole : (SYMBOLS[name] ?? name)))
    .replace(/\\[,;:! ]/g, " ")
    .replace(/([\^_])\{([^{}]*)\}/g, (_, mark: string, inner: string) => mark + grouped(inner))
    .replace(/\\(?:text|math\w+|operatorname)\{([^{}]*)\}/g, "$1")
    .replace(/\\sqrt\{([^{}]*)\}/g, "√($1)")
    .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, (_, top: string, bottom: string) => `${grouped(top)}/${grouped(bottom)}`)
    .replace(/[{}`\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// "$5 and $6" is money: a space next to a dollar sign, or a number followed by words without any mark of mathematics.
function looksLikeFormula(text: string): boolean {
  if (/^\s|\s$/.test(text)) return false;
  if (/\\[A-Za-z]|\^/.test(text)) return true;
  return text.length <= MAX_PLAIN_FORMULA && !/^\d+\s/.test(text);
}

function showFormula(formula: string): string {
  const plain = toPlainText(formula);
  return Object.values(SYMBOLS).includes(plain) ? plain : `\`${plain}\``;
}

export function formulasToText(text: string): string {
  return text.replace(CODE_OR_FORMULA_RE, (whole, code?: string, display?: string, square?: string, round?: string, dollars?: string) => {
    if (code) return whole;
    if (dollars !== undefined) return looksLikeFormula(dollars) ? showFormula(dollars) : whole;
    return showFormula(display ?? square ?? round ?? "");
  });
}
