// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ThemeToggle from "./ThemeToggle";

const prefersDark = (dark: boolean) =>
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: dark, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  );

beforeEach(() => {
  delete document.documentElement.dataset.theme;
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ThemeToggle", () => {
  it("follows the system setting until a theme is chosen", async () => {
    prefersDark(true);
    render(<ThemeToggle />);
    expect((await screen.findByRole("button")).textContent).toBe("☀️");
  });

  it("shows the moon in the light theme", async () => {
    prefersDark(false);
    render(<ThemeToggle />);
    expect((await screen.findByRole("button")).textContent).toBe("🌙");
  });

  it("starts from the theme the page already set", async () => {
    prefersDark(false);
    document.documentElement.dataset.theme = "dark";
    render(<ThemeToggle />);
    expect((await screen.findByRole("button")).textContent).toBe("☀️");
  });

  it("switches the theme, shows it on the page and remembers it in the browser", async () => {
    prefersDark(false);
    render(<ThemeToggle />);
    const button = await screen.findByRole("button");
    await userEvent.click(button);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("pt-theme")).toBe("dark");
    expect(button.textContent).toBe("☀️");
    await userEvent.click(button);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("pt-theme")).toBe("light");
  });

  it("still switches when the browser refuses to store the choice", async () => {
    prefersDark(false);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(<ThemeToggle />);
    await userEvent.click(await screen.findByRole("button"));
    expect(document.documentElement.dataset.theme).toBe("dark");
    vi.restoreAllMocks();
  });
});
