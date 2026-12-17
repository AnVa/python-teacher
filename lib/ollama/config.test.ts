import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function load(env: Record<string, string | undefined> = {}) {
  vi.resetModules();
  for (const key of ["OLLAMA_MODEL", "OLLAMA_NUM_CTX", "OLLAMA_KEEP_ALIVE", "OLLAMA_BASE_URL"]) vi.stubEnv(key, "");
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value ?? "");
  return import("./config");
}

describe("ollama-config", () => {
  it("uses Gemma 12B, a 12k context and ten minutes of keep-alive by default", async () => {
    const config = await load();
    expect(config.OLLAMA_MODEL).toBe("gemma4:12b-it-qat");
    expect(config.OLLAMA_NUM_CTX).toBe(12288);
    expect(config.OLLAMA_KEEP_ALIVE).toBe("10m");
  });

  it("reads the model and the keep-alive from the environment", async () => {
    const config = await load({ OLLAMA_MODEL: "qwen3.5:9b", OLLAMA_KEEP_ALIVE: "30m" });
    expect(config.OLLAMA_MODEL).toBe("qwen3.5:9b");
    expect(config.OLLAMA_KEEP_ALIVE).toBe("30m");
  });

  it("sends a number without a unit as a number: Ollama refuses the text -1", async () => {
    expect((await load({ OLLAMA_KEEP_ALIVE: "-1" })).OLLAMA_KEEP_ALIVE).toBe(-1);
  });

  it("reads a valid context size", async () => {
    expect((await load({ OLLAMA_NUM_CTX: "8192" })).OLLAMA_NUM_CTX).toBe(8192);
  });

  it.each(["abc", "-5", "0", "1.5"])("falls back to the default for a context size of %s", async (value) => {
    expect((await load({ OLLAMA_NUM_CTX: value })).OLLAMA_NUM_CTX).toBe(12288);
  });
});
