// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Home from "./page";

const deps = vi.hoisted(() => ({ push: vi.fn(), fetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: deps.push }) }));

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const profile = (slug: string, name: string, lastSessionAt = "") => ({ slug, name, createdAt: "2026-01-01", lastSessionAt });

function serve(opts: { users?: unknown[]; problem?: string | null; progress?: unknown; create?: unknown } = {}) {
  deps.fetch.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === "/api/model-status") return ok({ problem: opts.problem ?? null });
    if (url === "/api/users" && init?.method === "POST") return opts.create ?? ok({ slug: "new-kid", name: "New Kid" });
    if (url === "/api/users") return ok({ users: opts.users ?? [] });
    if (url.startsWith("/api/users?")) return ok({});
    if (url.startsWith("/api/progress")) return opts.progress ?? ok({ currentTopicId: null, nextTopicId: "PY-BASIC-01" });
    return ok({});
  });
}

beforeEach(() => {
  deps.push.mockReset();
  deps.fetch.mockReset();
  localStorage.clear();
  vi.stubGlobal("fetch", deps.fetch);
});

afterEach(() => vi.useRealTimers());

describe("Home: the list of profiles", () => {
  it("asks to create the first profile when there are none", async () => {
    serve();
    render(<Home />);
    expect(await screen.findByText("No profiles yet — create the first one.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "+ Create a new student" })).toBeTruthy();
  });

  it("lists the profiles with their initial and the time of the last session", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T12:00:00Z") });
    serve({
      users: [
        profile("anna", "anna", "2026-12-01T11:55:00Z"),
        profile("bob", "Bob", "2026-12-01T09:00:00Z"),
        profile("cy", "Cy", "2026-11-28T12:00:00Z"),
        profile("di", "Di", "2026-12-01T11:59:50Z"),
        profile("ed", "Ed"),
      ],
    });
    render(<Home />);
    await screen.findByText("Bob");
    expect(screen.getByText("5 min ago")).toBeTruthy();
    expect(screen.getByText("3 h ago")).toBeTruthy();
    expect(screen.getByText("3 d ago")).toBeTruthy();
    expect(screen.getByText("just now")).toBeTruthy();
    expect(screen.getByText("never started")).toBeTruthy();
    expect(screen.getByText("A")).toBeTruthy();
  });

  it("shows a problem with the model prominently", async () => {
    serve({ problem: "Ollama is not reachable", users: [profile("a", "Ann")] });
    render(<Home />);
    expect((await screen.findByRole("alert")).textContent).toBe("Ollama is not reachable");
  });

  it("shows no alert when everything is fine, and still works when the status cannot be read", async () => {
    serve();
    const { unmount } = render(<Home />);
    await screen.findByText(/No profiles yet/);
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();
    deps.fetch.mockRejectedValue(new Error("offline"));
    render(<Home />);
    await waitFor(() => expect(screen.getByRole("button", { name: "+ Create a new student" })).toBeTruthy());
  });
});

describe("Home: continuing", () => {
  it("remembers the profile on this device and opens the topic it was on", async () => {
    serve({ users: [profile("ann", "Ann")], progress: ok({ currentTopicId: "PY-LOOP-02", nextTopicId: "PY-BASIC-01" }) });
    render(<Home />);
    await userEvent.click(await screen.findByRole("button", { name: /Ann/ }));
    await waitFor(() => expect(deps.push).toHaveBeenCalledWith("/lesson/PY-LOOP-02"));
    expect(localStorage.getItem("python-teacher:currentUser")).toBe("ann");
    expect(deps.fetch).toHaveBeenCalledWith("/api/users?user=ann", { method: "PATCH" });
  });

  it("opens the next topic when none was in progress", async () => {
    serve({ users: [profile("ann", "Ann")] });
    render(<Home />);
    await userEvent.click(await screen.findByRole("button", { name: /Ann/ }));
    await waitFor(() => expect(deps.push).toHaveBeenCalledWith("/lesson/PY-BASIC-01"));
  });

  it("says so when the whole plan is done", async () => {
    serve({ users: [profile("ann", "Ann")], progress: ok({ currentTopicId: null, nextTopicId: null }) });
    render(<Home />);
    await userEvent.click(await screen.findByRole("button", { name: /Ann/ }));
    expect(await screen.findByText(/Could not determine the next topic/)).toBeTruthy();
    expect(deps.push).not.toHaveBeenCalled();
  });

  it("says so when the progress cannot be loaded, and lets the student try again", async () => {
    serve({ users: [profile("ann", "Ann")] });
    render(<Home />);
    const button = await screen.findByRole("button", { name: /Ann/ });
    deps.fetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/progress")) throw new Error("offline");
      return ok({});
    });
    await userEvent.click(button);
    expect(await screen.findByText("Could not load the profile's progress")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Ann/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("Home: creating a profile", () => {
  async function openForm() {
    serve();
    render(<Home />);
    await userEvent.click(await screen.findByRole("button", { name: "+ Create a new student" }));
    return screen.getByPlaceholderText("New student's name") as HTMLInputElement;
  }

  it("shows the form with the languages, and closes it again with Cancel", async () => {
    const name = await openForm();
    expect([...(screen.getByTitle("Language the tutor will teach in") as HTMLSelectElement).options].map((o) => o.text)).toEqual([
      "en",
      "es",
      "ru",
    ]);
    await userEvent.type(name, "Kid");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "+ Create a new student" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "+ Create a new student" }));
    expect((screen.getByPlaceholderText("New student's name") as HTMLInputElement).value).toBe("");
  });

  it("creates the profile with the chosen language and goes straight into learning", async () => {
    const name = await openForm();
    await userEvent.type(name, "  New Kid ");
    await userEvent.selectOptions(screen.getByTitle("Language the tutor will teach in"), "Russian");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(deps.push).toHaveBeenCalledWith("/lesson/PY-BASIC-01"));
    const post = deps.fetch.mock.calls.find(([url, init]) => url === "/api/users" && init?.method === "POST");
    expect(JSON.parse(post?.[1].body)).toEqual({ name: "New Kid", language: "Russian" });
    expect(localStorage.getItem("python-teacher:currentUser")).toBe("new-kid");
  });

  it("creates with Enter", async () => {
    const name = await openForm();
    await userEvent.type(name, "Kid{Enter}");
    await waitFor(() => expect(deps.push).toHaveBeenCalled());
  });

  it("does nothing for an empty name", async () => {
    await openForm();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(deps.fetch.mock.calls.some(([url, init]) => url === "/api/users" && init?.method === "POST")).toBe(false);
  });

  it("shows the reason when the server refuses, and keeps the form", async () => {
    serve({ create: { ok: false, status: 400, json: async () => ({ error: "Profile already exists" }) } });
    render(<Home />);
    await userEvent.click(await screen.findByRole("button", { name: "+ Create a new student" }));
    await userEvent.type(screen.getByPlaceholderText("New student's name"), "Kid{Enter}");
    expect(await screen.findByText("Profile already exists")).toBeTruthy();
    expect(deps.push).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText("New student's name")).toBeTruthy();
  });
});

describe("Home: loading", () => {
  it("shows a spinner first, and goes on when the list cannot be loaded", async () => {
    deps.fetch.mockImplementation(async (url: string) => {
      if (url === "/api/users") throw new Error("offline");
      return ok({ problem: null });
    });
    render(<Home />);
    expect(screen.getByText("Loading...")).toBeTruthy();
    await act(async () => {});
    await screen.findByText("No profiles yet — create the first one.");
  });
});
