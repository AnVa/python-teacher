import { afterEach, expect, it, vi } from "vitest";
import { crashIn, findSyntaxProblem } from "./problems";

afterEach(() => vi.unstubAllGlobals());

const TRACEBACK = `Traceback (most recent call last):
  File "/data/users/ann/experiments/calc/main.py", line 9, in <module>
    run()
  File "/data/users/ann/experiments/calc/main.py", line 4, in run
    json.loads("")
  File "/usr/lib/python3/json/decoder.py", line 355, in raw_decode
    raise JSONDecodeError("Expecting value", s, err.value)
json.decoder.JSONDecodeError: Expecting value`;

it("finds the deepest line of a traceback that is in the student's file", () => {
  expect(crashIn(TRACEBACK, "calc", "main.py")).toEqual({ line: 4, message: "json.decoder.JSONDecodeError: Expecting value" });
  expect(crashIn(TRACEBACK, "calc", "other.py")).toBeNull();
  expect(crashIn("", "calc", "main.py")).toBeNull();
});

it("gives the place of a syntax error, and nothing when the code is fine or cannot be checked", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const answerWith = (body: object) => fetchMock.mockResolvedValueOnce({ json: async () => body });
  const { signal } = new AbortController();
  answerWith({ valid: false, error: "SyntaxError: x", line: 3 });
  expect(await findSyntaxProblem("x", signal)).toEqual({ line: 3, message: "SyntaxError: x" });
  answerWith({ valid: true });
  expect(await findSyntaxProblem("x", signal)).toBeNull();
  answerWith({ error: "The code field is required" });
  expect(await findSyntaxProblem("x", signal)).toBeNull();
  fetchMock.mockRejectedValueOnce(new Error("offline"));
  expect(await findSyntaxProblem("x", signal)).toBeNull();
});
