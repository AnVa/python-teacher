import { describe, expect, it } from "vitest";
import {
  describeEditorCode,
  describeFreshRun,
  describeLastRun,
  describeScreen,
  describeTopic,
  docsBackgroundNote,
  languageNote,
  laterTopicsNote,
  wrapContext,
} from "./context";
import * as examples from "./examples";
import { buildSystemPrompt } from "./system";
import { buildFacetPlanPrompt, buildTopicTranslationPrompt } from "./topic";

describe("context pieces", () => {
  it("carry the data they describe", () => {
    expect(describeEditorCode("x = 1")).toContain("```python\nx = 1\n```");
    expect(describeFreshRun({ exitCode: 1, stdout: "", stderr: "Err\n" })).toContain("exit_code=1\nstdout: (nothing printed");
    expect(describeFreshRun({ exitCode: 0, stdout: "ok\n", stderr: "" })).toContain("stdout: ok\n");
    expect(describeLastRun({ exitCode: 0, stdout: "o", stderr: "e" })).toBe("Result of the last run: exit_code=0\nstdout: o\nstderr: e");
    expect(describeScreen("S")).toContain("S");
    expect(describeTopic("T1")).toBe("Current topic: T1");
    expect(languageNote("Spanish")).toContain("in Spanish");
  });

  it("wrapContext puts the context first and the message last", () => {
    expect(wrapContext(["a", "b"], "msg")).toBe("[What the student currently sees]\na\n\nb\n\n[Student's message]\nmsg");
  });

  it("laterTopicsNote lists the topics, shortening long subtopics", () => {
    const note = laterTopicsNote([{ topic: "Scope", subtopic: "x".repeat(200) }]);
    expect(note).toContain(`- Scope: ${"x".repeat(80)}\n`);
    expect(note).not.toContain("x".repeat(81));
  });

  it("docsBackgroundNote names the source and carries the text", () => {
    expect(docsBackgroundNote("https://d", "TEXT")).toMatch(/https:\/\/d\)[\s\S]*\nTEXT$/);
  });
});

describe("helper prompts", () => {
  it("name the language, the labels and the base facets", () => {
    const prompt = buildTopicTranslationPrompt("Russian", { topic: "Loops", subtopic: "for" });
    expect(prompt).toContain("into Russian");
    expect(prompt).toContain("topic: Loops\nsubtopic: for");
    const plan = buildFacetPlanPrompt({ topic: "Loops", level: "beginner" }, ["for", "while"]);
    expect(plan).toContain('"for", "while"');
    expect(plan).toContain("level: beginner");
    expect(buildFacetPlanPrompt({ topic: "T", level: "l" }, ["only"])).toContain('["only", "only"]');
  });

  it("every builder in examples.ts gives non-empty text that contains what it is given", () => {
    expect(examples.buildNonEnglishCodePrompt("CODE_X")).toContain("CODE_X");
    expect(examples.buildBrokenExamplePrompt("ERR_X", "CODE_Y")).toContain("ERR_X");
    expect(examples.buildBrokenExamplePrompt(undefined, "CODE_Y")).toContain("CODE_Y");
    expect(examples.buildConceptPrompt("PROSE_X")).toContain("PROSE_X");
    expect(examples.buildDemonstratesPrompt("CODE_Z")).toContain("CODE_Z");
    const same = examples.buildSameConceptPrompt("EXPL_X", "DEMO_X");
    expect(same).toContain("EXPL_X");
    expect(same).toContain("DEMO_X");
    const replacement = examples.buildReplacementExamplePrompt("CONCEPT_X", "Russian", ["age"], "zip", " FEEDBACK_X");
    for (const part of ["CONCEPT_X", "Russian", "age", "zip", "FEEDBACK_X"]) expect(replacement).toContain(part);
    expect(examples.buildReplacementExamplePrompt("C", "English", [])).toBeTruthy();
  });
});

describe("buildSystemPrompt", () => {
  it("is written in the language of the student", () => {
    expect(buildSystemPrompt("Spanish", false)).toContain("in Spanish");
  });

  it("is shorter without tools, and differs in free chat", () => {
    const full = buildSystemPrompt("English", false);
    expect(buildSystemPrompt("English", false, true).length).toBeLessThan(full.length);
    expect(buildSystemPrompt("English", true)).not.toBe(full);
  });

  it("gives each request only the sections it needs", () => {
    const step = buildSystemPrompt("Russian", false, true);
    expect(step).toContain("```exercise");
    expect(step).not.toContain("run_python");
    expect(step).not.toContain("FREE CHAT");
    const chat = buildSystemPrompt("Russian", true);
    expect(chat).toContain("FREE CHAT");
    expect(chat).toContain("run_python");
    expect(chat).not.toContain('"starterCode"');
  });

  it("has no ready-made starter text in the exercise template: a small model copies it", () => {
    const template = buildSystemPrompt("Russian", false, true).match(/```exercise\n(.*)\n```/)?.[1] ?? "";
    expect(template).toContain("<hint in Russian");
    expect(template).not.toMatch(/# starter/i);
  });

  it("asks for the explanation before the number of the right option", () => {
    const template = buildSystemPrompt("English", false, true).match(/```quiz\n(.*)\n```/)?.[1] ?? "";
    expect(template.indexOf('"explanation"')).toBeGreaterThan(-1);
    expect(template.indexOf('"explanation"')).toBeLessThan(template.indexOf('"correctIndex"'));
  });
});
