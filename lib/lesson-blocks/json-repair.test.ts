import { describe, expect, it } from "vitest";
import {
  closeTruncatedJsonObject,
  encodeJsonStringLiteral,
  findBalancedJsonObjectSpan,
  normalizeSingleQuotedJsonStrings,
  parseBlockJson,
  parseLeadingJsonObject,
  parseTruncatedBeforeLeak,
  pythonLiteralsToJsonStrings,
  trimObjectKeys,
} from "./json-repair";

describe("parseBlockJson", () => {
  it("parses valid JSON as is", () => {
    expect(parseBlockJson('{"a": 1, "b": ["x"]}')).toEqual({ a: 1, b: ["x"] });
  });

  it("tolerates surrounding whitespace", () => {
    expect(parseBlockJson('\n  {"a": 1}  \n')).toEqual({ a: 1 });
  });

  it("ignores leaked tool-call XML after a complete object", () => {
    expect(parseBlockJson('{"question": "q", "options": ["a", "b"]}\n</parameter>\n</function>\n</tool_call>')).toEqual({
      question: "q",
      options: ["a", "b"],
    });
  });

  it("closes a string that was cut off right before leaked XML", () => {
    const parsed = parseBlockJson('{"instructions": "Write a function that</parameter></function>') as { instructions: string };
    expect(parsed.instructions).toBe("Write a function that");
  });

  it("reads Python single-quoted strings", () => {
    expect(parseBlockJson(`{"options": ["'Hi'", '"Hi"', "'''Hi'''"]}`)).toEqual({ options: ["'Hi'", '"Hi"', "'''Hi'''"] });
  });

  it("turns bare None, True and False into strings so option indexes stay put", () => {
    expect(parseBlockJson('{"options": ["0", "", None, True], "correctIndex": 2}')).toEqual({
      options: ["0", "", "None", "True"],
      correctIndex: 2,
    });
  });

  it("returns null for text that is not JSON at all", () => {
    expect(parseBlockJson("just words")).toBeNull();
    expect(parseBlockJson("")).toBeNull();
  });
});

describe("parseLeadingJsonObject", () => {
  it("returns the first balanced object and discards what follows", () => {
    expect(parseLeadingJsonObject('noise {"a": {"b": 2}} tail {"c": 3}')).toEqual({ a: { b: 2 } });
  });

  it("is not fooled by braces and quotes inside strings", () => {
    expect(parseLeadingJsonObject('{"a": "} not the end \\" still", "b": 1} tail')).toEqual({ a: '} not the end " still', b: 1 });
  });

  it("returns null for an unfinished object", () => {
    expect(parseLeadingJsonObject('{"a": 1')).toBeNull();
    expect(parseLeadingJsonObject("no object")).toBeNull();
  });
});

describe("closeTruncatedJsonObject and parseTruncatedBeforeLeak", () => {
  it("closes an open string, array and object", () => {
    expect(JSON.parse(closeTruncatedJsonObject('{"a": ["x", "y') as string)).toEqual({ a: ["x", "y"] });
  });

  it("drops a trailing comma", () => {
    expect(JSON.parse(closeTruncatedJsonObject('{"a": 1,') as string)).toEqual({ a: 1 });
  });

  it("returns null without an object", () => {
    expect(closeTruncatedJsonObject("nothing")).toBeNull();
  });

  it("needs a leaked tag to act", () => {
    expect(parseTruncatedBeforeLeak('{"a": "cut')).toBeNull();
    expect(parseTruncatedBeforeLeak('{"a": "cut<tool_call>')).toEqual({ a: "cut" });
  });
});

describe("normalizeSingleQuotedJsonStrings", () => {
  it("does not change text without single-quoted tokens", () => {
    const text = '{"a": "don\'t", "b": [1, 2]}';
    expect(normalizeSingleQuotedJsonStrings(text)).toBe(text);
  });

  it("rewrites a single-quoted value into a JSON string", () => {
    expect(JSON.parse(normalizeSingleQuotedJsonStrings("{'a': 'it works'}"))).toEqual({ a: "it works" });
  });
});

describe("encodeJsonStringLiteral", () => {
  it("escapes quotes, backslashes and control characters", () => {
    const encoded = encodeJsonStringLiteral('say "hi"\\\n\t');
    expect(JSON.parse(encoded)).toBe('say "hi"\\\n\t');
  });
});

describe("pythonLiteralsToJsonStrings", () => {
  it("leaves words inside strings and identifiers alone", () => {
    const text = '{"a": "None of these", "b": NoneType}';
    expect(pythonLiteralsToJsonStrings(text)).toBe(text);
  });
});

describe("trimObjectKeys", () => {
  it("trims the keys in place", () => {
    const value: Record<string, unknown> = { "question ": "q", options: [] };
    trimObjectKeys(value);
    expect(value).toEqual({ question: "q", options: [] });
  });

  it("does not overwrite a key that already exists", () => {
    const value: Record<string, unknown> = { a: 1, " a": 2 };
    trimObjectKeys(value);
    expect(value.a).toBe(1);
  });

  it("ignores values that are not plain objects", () => {
    expect(() => trimObjectKeys(null)).not.toThrow();
    expect(() => trimObjectKeys([1])).not.toThrow();
  });
});

describe("findBalancedJsonObjectSpan", () => {
  it("finds consecutive top-level objects", () => {
    const text = '{"a": 1}\n\n{"b": {"c": 2}}';
    const first = findBalancedJsonObjectSpan(text, 0);
    expect(first && text.slice(first.start, first.end)).toBe('{"a": 1}');
    const second = findBalancedJsonObjectSpan(text, first?.end ?? 0);
    expect(second && text.slice(second.start, second.end)).toBe('{"b": {"c": 2}}');
  });

  it("returns null when nothing balanced follows", () => {
    expect(findBalancedJsonObjectSpan('{"a": 1', 0)).toBeNull();
  });
});
