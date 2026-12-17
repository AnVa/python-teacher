import { describe, expect, it } from "vitest";
import type { LessonBlock } from "../lesson-blocks";
import { getLessonState, lessonStateKey, saveLessonState } from "./state";

const blocks: LessonBlock[] = [{ kind: "theory", markdown: "text" }];

describe("lesson state", () => {
  it("builds a key from the user and the topic", () => {
    expect(lessonStateKey("ann", "PY-1")).toBe("ann:PY-1");
  });

  it("is null for an unknown key", () => {
    expect(getLessonState("nobody:none")).toBeNull();
  });

  it("saves and returns the blocks and the position", () => {
    saveLessonState("ls:a", blocks, 2);
    expect(getLessonState("ls:a")).toMatchObject({ blocks, blockIndex: 2 });
    expect(getLessonState("ls:a")?.updatedAt).toMatch(/^\d{4}-/);
  });

  it("keeps the plan that was saved earlier when a later save has none", () => {
    saveLessonState("ls:b", blocks, 0, { plan: ["a", "b"], planIndex: 1 });
    saveLessonState("ls:b", blocks, 1);
    expect(getLessonState("ls:b")).toMatchObject({ blockIndex: 1, plan: ["a", "b"], planIndex: 1 });
  });

  it("replaces the plan when a new one is given", () => {
    saveLessonState("ls:c", blocks, 0, { plan: ["a"], planIndex: 0 });
    saveLessonState("ls:c", blocks, 0, { plan: ["x", "y"], planIndex: 1 });
    expect(getLessonState("ls:c")).toMatchObject({ plan: ["x", "y"], planIndex: 1 });
  });
});
