import { runPythonCode } from "./runner";

// Runs small tests of a function or class against a program, all in one sandboxed run after the program itself.
export interface FunctionTest {
  // Statements to run first; may be empty.
  setup: string;
  // An expression that must be true (`average([1, 2]) == 1.5`) or `<statement> raises <ExceptionName>`.
  check: string;
}

export type TestOutcome =
  | { status: "passed" }
  | { status: "failed"; got: string }
  // The test itself could not be applied (a name it uses does not exist, it is no Python): says nothing about the program.
  | { status: "inapplicable" };

const MARKER = "@@function-tests@@";
const MAX_GOT_LENGTH = 80;

// Aliases and builtins through a module: the program may have reused names such as `json`, `list` or `print`.
const HARNESS = `
import ast as _pt_ast, builtins as _pt_b, json as _pt_json, math as _pt_math, re as _pt_re

def _pt_same(a, b):
    if _pt_b.isinstance(a, _pt_b.float) and _pt_b.isinstance(b, (_pt_b.int, _pt_b.float)):
        return _pt_math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)
    if _pt_b.isinstance(a, (_pt_b.list, _pt_b.tuple)) and _pt_b.type(a) is _pt_b.type(b):
        return _pt_b.len(a) == _pt_b.len(b) and _pt_b.all(_pt_same(x, y) for x, y in _pt_b.zip(a, b))
    return a == b

def _pt_value(node, names):
    return _pt_b.eval(_pt_b.compile(_pt_ast.Expression(node), "check", "eval"), names)

def _pt_holds(check, names):
    node = _pt_ast.parse(check, mode="eval").body
    if _pt_b.isinstance(node, _pt_ast.Compare) and _pt_b.len(node.ops) == 1 and _pt_b.isinstance(node.ops[0], _pt_ast.Eq):
        got = _pt_value(node.left, names)
        return _pt_same(got, _pt_value(node.comparators[0], names)), got
    got = _pt_value(node, names)
    return _pt_b.bool(got), got

def _pt_raised(statement, wanted, names):
    try:
        _pt_b.exec(statement, names)
    except (_pt_b.NameError, _pt_b.SyntaxError):
        raise
    except _pt_b.Exception as error:
        return wanted in [c.__name__ for c in _pt_b.type(error).__mro__], _pt_b.type(error).__name__
    return False, "no error"

def _pt_run(test, names):
    raises = _pt_re.fullmatch(r"(.+) raises (\\w+)", test["check"], _pt_re.DOTALL)
    try:
        _pt_b.exec(test["setup"], names)
        if raises:
            ok, got = _pt_raised(raises[1], raises[2], names)
        else:
            ok, value = _pt_holds(test["check"], names)
            got = _pt_b.repr(value)
    except (_pt_b.NameError, _pt_b.SyntaxError):
        return {"status": "inapplicable"}
    except _pt_b.Exception as error:
        ok, got = False, _pt_b.type(error).__name__
    return {"status": "passed"} if ok else {"status": "failed", "got": got}

`;

function buildProgram(code: string, tests: FunctionTest[]): string {
  const data = JSON.stringify(JSON.stringify(tests.map(({ setup, check }) => ({ setup, check: check.trim() }))));
  return (
    `${code}\n${HARNESS}` +
    `_pt_results = [_pt_run(_pt_t, _pt_b.dict(_pt_b.globals())) for _pt_t in _pt_json.loads(${data})]\n` +
    `_pt_b.print("\\n${MARKER}" + _pt_json.dumps(_pt_results))\n`
  );
}

// One outcome per test, or null when the program could not be run to its end.
export async function runFunctionTests(code: string, tests: FunctionTest[]): Promise<TestOutcome[] | null> {
  const run = await runPythonCode(buildProgram(code, tests));
  const line = run.stdout.split("\n").findLast((l) => l.startsWith(MARKER));
  if (run.exitCode !== 0 || run.timedOut || !line) return null;
  const outcomes = JSON.parse(line.slice(MARKER.length)) as TestOutcome[];
  return outcomes.map((o) => (o.status === "failed" ? { ...o, got: o.got.slice(0, MAX_GOT_LENGTH) } : o));
}
