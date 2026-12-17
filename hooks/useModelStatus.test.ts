// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useModelStatus } from "./useModelStatus";

const status = (body: { loaded: boolean; ollamaDown: boolean }) => ({ json: async () => body });
const fetchMock = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset().mockResolvedValue(status({ loaded: true, ollamaDown: false }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const flush = () => act(async () => {});

describe("useModelStatus", () => {
  it("asks the server to start loading the model as soon as the page opens", async () => {
    renderHook(() => useModelStatus(false));
    await flush();
    expect(fetchMock).toHaveBeenCalledWith("/api/model-status", { method: "POST" });
  });

  it("assumes the model is ready, and does not ask while nothing is waiting for it", async () => {
    const { result } = renderHook(() => useModelStatus(false));
    await flush();
    expect(result.current).toBe("ready");
    expect(fetchMock).not.toHaveBeenCalledWith("/api/model-status");
  });

  it("tells that the model is loading, then ready, polling every two seconds while active", async () => {
    fetchMock.mockResolvedValue(status({ loaded: false, ollamaDown: false }));
    const { result } = renderHook(() => useModelStatus(true));
    await flush();
    expect(result.current).toBe("loading");
    fetchMock.mockResolvedValue(status({ loaded: true, ollamaDown: false }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(result.current).toBe("ready");
  });

  it("tells that Ollama is down, whatever else it says", async () => {
    fetchMock.mockResolvedValue(status({ loaded: true, ollamaDown: true }));
    const { result } = renderHook(() => useModelStatus(true));
    await flush();
    expect(result.current).toBe("down");
  });

  it("keeps the last state when a poll fails", async () => {
    fetchMock.mockResolvedValue(status({ loaded: false, ollamaDown: false }));
    const { result } = renderHook(() => useModelStatus(true));
    await flush();
    fetchMock.mockRejectedValue(new Error("offline"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(result.current).toBe("loading");
  });

  it("stops polling when it is no longer active or unmounted", async () => {
    const { rerender, unmount } = renderHook(({ active }) => useModelStatus(active), { initialProps: { active: true } });
    await flush();
    const before = fetchMock.mock.calls.length;
    rerender({ active: false });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(fetchMock.mock.calls.length).toBe(before);
    unmount();
  });
});
