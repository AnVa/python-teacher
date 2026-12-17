// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLessonSession } from "./useLessonSession";

const deps = vi.hoisted(() => ({ replace: vi.fn(), clientLog: vi.fn(), fetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: deps.replace }) }));
vi.mock("@/lib/logging/client-log", () => ({ clientLog: deps.clientLog }));

const rows = [
  { id: "PY-1", topic: "Variables", subtopic: "int" },
  { id: "PY-2", topic: "Loops", subtopic: "for" },
];
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const routes = (map: Record<string, unknown>) =>
  deps.fetch.mockImplementation(async (url: string, init?: { method?: string }) => {
    const key = Object.keys(map).find((k) => url.startsWith(k));
    if (!key) return ok({});
    const value = map[key];
    return typeof value === "function" ? (value as (u: string, i?: unknown) => unknown)(url, init) : ok(value);
  });

beforeEach(() => {
  deps.replace.mockReset();
  deps.clientLog.mockReset();
  deps.fetch.mockReset();
  localStorage.clear();
  document.title = "";
  vi.stubGlobal("fetch", deps.fetch);
});

describe("useLessonSession", () => {
  it("goes to the home page when no profile was chosen on this device", () => {
    renderHook(() => useLessonSession("PY-1"));
    expect(deps.replace).toHaveBeenCalledWith("/");
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it("loads the progress of the chosen profile, finds the topic and the language", async () => {
    localStorage.setItem("python-teacher:currentUser", "ann");
    routes({ "/api/progress": { progress: rows, language: "English" }, "/api/users": {} });
    const { result } = renderHook(() => useLessonSession("PY-2"));
    await waitFor(() => expect(result.current.topicLoaded).toBe(true));
    expect(result.current).toMatchObject({ userSlug: "ann", language: "English", topic: rows[1], allProgress: rows, header: null });
  });

  it("puts the topic in the page title", async () => {
    localStorage.setItem("python-teacher:currentUser", "ann");
    routes({ "/api/progress": { progress: rows }, "/api/users": {} });
    renderHook(() => useLessonSession("PY-1"));
    await waitFor(() => expect(document.title).toBe("Variables — Python Teacher"));
  });

  it("remembers which topic the profile is on", async () => {
    localStorage.setItem("python-teacher:currentUser", "ann");
    routes({ "/api/progress": { progress: rows }, "/api/users": {} });
    renderHook(() => useLessonSession("PY-1"));
    await waitFor(() => expect(deps.fetch).toHaveBeenCalledWith("/api/users?user=ann&topic=PY-1", { method: "PATCH" }));
  });

  it("forgets a profile that does not exist any more and goes home", async () => {
    localStorage.setItem("python-teacher:currentUser", "gone");
    routes({ "/api/users": {}, "/api/progress": () => ({ ok: false, status: 404, json: async () => ({ error: "Profile not found" }) }) });
    renderHook(() => useLessonSession("PY-1"));
    await waitFor(() => expect(deps.replace).toHaveBeenCalledWith("/"));
    expect(localStorage.getItem("python-teacher:currentUser")).toBeNull();
    expect(deps.clientLog).toHaveBeenCalledWith(expect.stringContaining("profile gone not found"), "error");
  });

  it("leaves the topic empty for an id that is not in the progress", async () => {
    localStorage.setItem("python-teacher:currentUser", "ann");
    routes({ "/api/progress": { progress: rows }, "/api/users": {} });
    const { result } = renderHook(() => useLessonSession("NOPE"));
    await waitFor(() => expect(result.current.topicLoaded).toBe(true));
    expect(result.current.topic).toBeNull();
  });

  it("asks for the topic's title in the profile's language, but not for English", async () => {
    localStorage.setItem("python-teacher:currentUser", "ann");
    routes({
      "/api/progress": { progress: rows, language: "Russian" },
      "/api/users": {},
      "/api/topic-header": { topic: "Переменные", subtopic: "целые числа" },
    });
    const { result } = renderHook(() => useLessonSession("PY-1"));
    await waitFor(() => expect(result.current.header).toEqual({ topic: "Переменные", subtopic: "целые числа" }));
    expect(deps.fetch).toHaveBeenCalledWith(expect.stringContaining("/api/topic-header?user=ann&topic=PY-1&language=Russian"));
  });

  it("starts from nothing when the topic changes", async () => {
    localStorage.setItem("python-teacher:currentUser", "ann");
    routes({ "/api/progress": { progress: rows }, "/api/users": {} });
    const { result, rerender } = renderHook(({ id }) => useLessonSession(id), { initialProps: { id: "PY-1" } });
    await waitFor(() => expect(result.current.topic?.id).toBe("PY-1"));
    rerender({ id: "PY-2" });
    await waitFor(() => expect(result.current.topic?.id).toBe("PY-2"));
  });
});
