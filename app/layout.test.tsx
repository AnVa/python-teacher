// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RootLayout, { metadata } from "./layout";

vi.mock("geist/font/sans", () => ({ GeistSans: { variable: "geist-sans" } }));
vi.mock("geist/font/mono", () => ({ GeistMono: { variable: "geist-mono" } }));

const markup = () => renderToStaticMarkup(RootLayout({ children: <p>page content</p> } as never));
const themeScript = () => (/<script>([\s\S]*?)<\/script>/.exec(markup())?.[1] ?? "").replace(/&quot;/g, '"');

beforeEach(() => {
  delete document.documentElement.dataset.theme;
  localStorage.clear();
});

describe("RootLayout", () => {
  it("wraps the page in an English document with the fonts, the page and the theme button", () => {
    const html = markup();
    expect(html).toContain('lang="en"');
    expect(html).toContain("geist-sans");
    expect(html).toContain("page content");
    expect(html).toContain('title="Switch to dark theme"');
  });

  it("describes the app for the browser tab and search", () => {
    expect(metadata).toEqual({ title: "Python Teacher", description: "A personal AI tutor for Python and its ecosystem" });
  });
});

describe("the theme script that runs before the first paint", () => {
  it("applies the theme the student chose, so there is no flash of the other one", () => {
    localStorage.setItem("pt-theme", "dark");
    new Function(themeScript())();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("leaves the system setting alone when nothing was chosen or the stored value is not a theme", () => {
    new Function(themeScript())();
    expect(document.documentElement.dataset.theme).toBeUndefined();
    localStorage.setItem("pt-theme", "purple");
    new Function(themeScript())();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it("does not break the page when the browser refuses to read its storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => new Function(themeScript())()).not.toThrow();
    vi.restoreAllMocks();
  });
});
