import { describe, expect, it, vi } from "vitest";
import { waitingResponse } from "./shared-response";

vi.mock("@/lib/logging/activity-log", () => ({ logEvent: vi.fn() }));

describe("waitingResponse", () => {
  it("answers with the text of the generation it waited for", async () => {
    const response = waitingResponse(Promise.resolve("the reply"), "t");
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(await response.text()).toBe("the reply");
  });

  it("answers with nothing for an empty reply", async () => {
    expect(await waitingResponse(Promise.resolve(""), "t").text()).toBe("");
  });

  it("shows the error of a generation that failed, the way the agent's own errors are shown", async () => {
    expect(await waitingResponse(Promise.reject(new Error("model down")), "t").text()).toBe("\n\n[Agent error: model down]");
  });
});
