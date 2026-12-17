import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ lookup: vi.fn(), local: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: deps.lookup }));
vi.mock("./local-docs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./local-docs")>()),
  tryReadLocalPythonDocs: deps.local,
}));

import { fetchUrlTool, readDocsText, webSearchTool } from "./web-tools";

const html = (body: string, type = "text/html; charset=utf-8", status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { "content-type": type, ...headers } });
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  deps.lookup.mockReset().mockResolvedValue([{ address: "93.184.216.34" }]);
  deps.local.mockReset().mockResolvedValue(null);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("readDocsText", () => {
  it("prefers the offline copy and marks the text as local, cut to the limit", async () => {
    deps.local.mockResolvedValue("x".repeat(50));
    const result = await readDocsText("https://docs.python.org/3/library/os.html", 10);
    expect(result).toEqual({ text: `${"x".repeat(10)}\n... (text truncated)`, local: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads a page from the network as readable text", async () => {
    fetchMock.mockResolvedValue(html("<body><nav>M</nav><main>Hello\n\nworld</main></body>"));
    expect(await readDocsText("https://example.com/page")).toEqual({ text: "Hello\nworld", local: false });
  });

  it("accepts plain text and refuses other types, bad statuses and schemes that are not web pages", async () => {
    fetchMock.mockResolvedValueOnce(html("plain", "text/plain"));
    expect((await readDocsText("https://example.com/a.txt"))?.text).toBe("plain");
    fetchMock.mockResolvedValueOnce(html("%PDF", "application/pdf"));
    expect(await readDocsText("https://example.com/a.pdf")).toBeNull();
    fetchMock.mockResolvedValueOnce(html("no", "text/html", 404));
    expect(await readDocsText("https://example.com/missing")).toBeNull();
    expect(await readDocsText("file:///etc/passwd")).toBeNull();
    expect(await readDocsText("data:text/html,hi")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("refuses addresses that lead into this computer or the home network", async () => {
    for (const url of [
      "http://127.0.0.1:11434/",
      "http://[::1]/",
      "http://192.168.0.1/",
      "http://10.1.2.3/",
      "http://169.254.169.254/",
      "http://100.64.0.1/",
      "http://[fd00::1]/",
    ]) {
      await expect(readDocsText(url)).rejects.toThrow("only public web pages");
    }
    deps.lookup.mockResolvedValue([{ address: "93.184.216.34" }, { address: "10.0.0.5" }]);
    await expect(readDocsText("http://sneaky.example/")).rejects.toThrow("only public");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("checks every step of a redirect, and stops after too many", async () => {
    fetchMock.mockResolvedValueOnce(html("", "text/html", 302, { location: "http://127.0.0.1/admin" }));
    await expect(readDocsText("https://example.com/r")).rejects.toThrow("only public");
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(html("", "text/html", 301, { location: "/next" })).mockResolvedValueOnce(html("<main>done</main>"));
    expect((await readDocsText("https://example.com/r"))?.text).toBe("done");
    expect(String(fetchMock.mock.calls[1][0])).toBe("https://example.com/next");
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => html("", "text/html", 302, { location: "/loop" }));
    await expect(readDocsText("https://example.com/r")).rejects.toThrow("too many redirects");
  });
});

describe("fetchUrlTool", () => {
  it("returns the text of the page, or a message that says what went wrong", async () => {
    fetchMock
      .mockResolvedValueOnce(html("<main>Body</main>"))
      .mockResolvedValueOnce(html("", "image/png"))
      .mockRejectedValueOnce(new Error("offline"));
    expect(await fetchUrlTool.invoke({ url: "https://example.com/a" })).toBe("Body");
    expect(await fetchUrlTool.invoke({ url: "https://example.com/b" })).toContain("could not load the page");
    expect(await fetchUrlTool.invoke({ url: "https://example.com/c" })).toBe("Error loading the page: offline");
    expect(await fetchUrlTool.invoke({ url: "http://127.0.0.1/" })).toContain("only public web pages");
  });
});

describe("webSearchTool", () => {
  const results = `<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://docs.python.org/3/")}">Python docs</a><div class="result__snippet"> The docs </div></div>
    <div class="result"><a class="result__a" href="https://plain.example/x">Plain</a></div>
    <div class="result"><a class="result__a">No link</a></div>
    <div class="result"><a class="result__a" href="https://third.example/">Third</a></div>`;

  it("returns title, address and snippet of the results, unwrapping the search engine's redirect", async () => {
    fetchMock.mockResolvedValue(html(results));
    const found = JSON.parse(String(await webSearchTool.invoke({ query: "python docs" })));
    expect(found).toEqual([
      { title: "Python docs", url: "https://docs.python.org/3/", snippet: "The docs" },
      { title: "Plain", url: "https://plain.example/x", snippet: "" },
      { title: "Third", url: "https://third.example/", snippet: "" },
    ]);
    expect(String(fetchMock.mock.calls[0][0])).toContain("q=python%20docs");
  });

  it("returns as many results as asked for", async () => {
    fetchMock.mockResolvedValue(html(results));
    expect(JSON.parse(String(await webSearchTool.invoke({ query: "q", limit: 1 })))).toHaveLength(1);
  });

  it("says so when there is nothing, and reports a failure as text", async () => {
    fetchMock
      .mockResolvedValueOnce(html("<body></body>"))
      .mockResolvedValueOnce(html("", "text/html", 503))
      .mockRejectedValueOnce(new Error("offline"));
    expect(await webSearchTool.invoke({ query: "q" })).toBe("Search returned no results.");
    expect(await webSearchTool.invoke({ query: "q" })).toBe("Search error: DuckDuckGo returned status 503");
    expect(await webSearchTool.invoke({ query: "q" })).toBe("Search error: offline");
  });
});
