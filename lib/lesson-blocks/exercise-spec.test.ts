import { describe, expect, it } from "vitest";
import {
  isExerciseSpec,
  parseExerciseJson,
  parseExerciseWithEmbeddedQuotes,
  stripExposedOutputTemplate,
  stripSolutionFromStarter,
} from "./exercise-spec";

describe("isExerciseSpec", () => {
  it("needs a string instructions field", () => {
    expect(isExerciseSpec({ instructions: "Do it" })).toBe(true);
    expect(isExerciseSpec({ instructions: 5 })).toBe(false);
    expect(isExerciseSpec(null)).toBe(false);
  });

  it("trims keys such as `instructions `", () => {
    expect(isExerciseSpec({ "instructions ": "Do it" })).toBe(true);
  });
});

describe("parseExerciseJson", () => {
  it("parses a normal exercise", () => {
    expect(parseExerciseJson('{"instructions": "Print 1.", "starterCode": "# your code"}')).toEqual({
      instructions: "Print 1.",
      starterCode: "# your code",
    });
  });

  it("works without a starter", () => {
    expect(parseExerciseJson('{"instructions": "Print 1."}')).toEqual({ instructions: "Print 1." });
  });

  it("repairs unescaped double quotes inside the instructions", () => {
    const body = '{"instructions": "Join the items with ", " between them.", "starterCode": "items = [1, 2]"}';
    const spec = parseExerciseJson(body);
    expect(spec?.instructions).toBe('Join the items with ", " between them.');
    expect(spec?.starterCode).toBe("items = [1, 2]");
  });

  it("returns null for text that is no exercise", () => {
    expect(parseExerciseJson("nothing useful")).toBeNull();
    expect(parseExerciseJson('{"question": "q"}')).toBeNull();
  });

  it("reduces a starter that already holds the solution", () => {
    const spec = parseExerciseJson(
      JSON.stringify({
        instructions: "Ask for a name and greet it.",
        starterCode: "name = input('Name: ')\nprint('Hello,', name)\nprint('Bye')\nx = 1",
      })
    );
    expect(spec?.starterCode).not.toContain("input");
    expect(spec?.starterCode).not.toContain("print");
  });
});

describe("parseExerciseWithEmbeddedQuotes", () => {
  it("reads instructions that contain quotes and no starter", () => {
    expect(parseExerciseWithEmbeddedQuotes('{"instructions": "Print "hi" twice."}')).toEqual({ instructions: 'Print "hi" twice.' });
  });

  it("returns null without the instructions key", () => {
    expect(parseExerciseWithEmbeddedQuotes('{"task": "x"}')).toBeNull();
  });
});

describe("stripExposedOutputTemplate", () => {
  it("replaces the line that already prints the template quoted in the instructions", () => {
    const instructions = "Print the text 'Hello, {name}! You are {age}.' for the user.";
    const starter = "name = 'Ann'\nage = 30\nprint(f'Hello, {name}! You are {age}.')";
    expect(stripExposedOutputTemplate(instructions, starter)).toBe("name = 'Ann'\nage = 30\n# TODO: print the result here");
  });

  it("keeps the starter when no template with a placeholder is quoted", () => {
    expect(stripExposedOutputTemplate("Print 'hello'.", "print('hello')")).toBe("print('hello')");
  });

  it("keeps the indentation of the replaced line", () => {
    expect(stripExposedOutputTemplate("Print 'Hi {name}'.", "if True:\n    print('Hi {name}')")).toBe(
      "if True:\n    # TODO: print the result here"
    );
  });
});

describe("stripSolutionFromStarter", () => {
  it("returns null for a plain scaffold", () => {
    expect(stripSolutionFromStarter("# Write your code here\n")).toBeNull();
    expect(stripSolutionFromStarter("def total(items):\n    pass")).toBeNull();
  });

  it("returns null for an empty starter", () => {
    expect(stripSolutionFromStarter("")).toBeNull();
  });

  it("keeps comments and plain data, drops the solution", () => {
    const starter = "# the data\nitems = [1, 2, 3]\ntotal = 0\nfor n in items:\n    total += n\nprint(total)";
    expect(stripSolutionFromStarter(starter)).toBe("# the data\nitems = [1, 2, 3]\ntotal = 0\n");
  });

  it("falls back to an empty scaffold when nothing is left", () => {
    expect(stripSolutionFromStarter("print('a')")).toBe("# Write your code here\n");
  });

  it("drops the one computed line that is the solution, and keeps the data and the hints", () => {
    const starter = "info = {'name': 'Laptop'}\n# Use .get() here\nstock = info.get('stock', 0)\n";
    expect(stripSolutionFromStarter(starter)).toBe("info = {'name': 'Laptop'}\n# Use .get() here\n");
  });

  it("keeps data written over several lines, also next to a leaked solution", () => {
    const data = "prices = {\n    'laptop': 1200,\n    'mouse': 25,\n    'cable': 5,\n}";
    expect(stripSolutionFromStarter(`${data}\n# Write your code here\n`)).toBeNull();
    expect(stripSolutionFromStarter(`${data}\nfor name in prices:\n    print(name)`)).toBe(`${data}\n`);
  });

  it("drops the template word and code that is only commented out, not hints in words", () => {
    const starter = "# starter\n# Create two books\n# book1 = Book('A', 100)\n# print(book1)\n# for each book, print the title\n";
    expect(stripSolutionFromStarter(starter)).toBe("# Create two books\n# for each book, print the title\n");
    expect(stripSolutionFromStarter("# starter\n")).toBe("# Write your code here\n");
  });

  it("keeps a function with an empty body that the task is about, and drops the calls around it", () => {
    const starter = "# Fix the function\ndef add(num, items=None):\n    pass\n\nprint(add(10))\nprint(add(20))\n";
    expect(stripSolutionFromStarter(starter)).toBe("# Fix the function\ndef add(num, items=None):\n    pass\n");
  });

  it("drops a function that is written out", () => {
    expect(stripSolutionFromStarter("# Hint\ndef add(a, b):\n    total = a + b\n    return total\nprint(add(1, 2))\n")).toBe("# Hint\n");
  });

  it("a list comprehension is a solution, not data", () => {
    expect(stripSolutionFromStarter("nums = [1, 2]\nbig = [n for n in nums if n > 1]")).toBe("nums = [1, 2]\n");
  });
});
