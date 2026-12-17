import { describe, expect, it } from "vitest";
import { OLLAMA_BASE_URL, OLLAMA_MODEL } from "./config";
import { modelProblem } from "./status";

describe("modelProblem", () => {
  it("is null when the model is available", () => {
    expect(modelProblem({ loaded: true, ollamaDown: false, missing: false })).toBeNull();
    expect(modelProblem({ loaded: false, ollamaDown: false, missing: false })).toBeNull();
  });

  it("tells the student that Ollama is not running, with the address", () => {
    expect(modelProblem({ loaded: false, ollamaDown: true, missing: false })).toContain(OLLAMA_BASE_URL);
  });

  it("tells the student which model to pull", () => {
    expect(modelProblem({ loaded: false, ollamaDown: false, missing: true })).toBe(
      `The model ${OLLAMA_MODEL} is not installed. Run: ollama pull ${OLLAMA_MODEL}`
    );
  });

  it("reports Ollama down before a missing model", () => {
    expect(modelProblem({ loaded: false, ollamaDown: true, missing: true })).toContain("not reachable");
  });
});
