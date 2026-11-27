import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { tool } from "@langchain/core/tools";
import * as cheerio from "cheerio";
import { z } from "zod";
import { htmlToReadableText, tryReadLocalPythonDocs } from "./local-docs";

const FETCH_TIMEOUT_MS = 8000;
const USER_AGENT = "Mozilla/5.0 (compatible; PythonTeacherAgent/1.0)";
const MAX_REDIRECTS = 5;

// The model chooses these addresses, and a page it has read can talk it into choosing: they must not lead back to this
// computer or into the home network (the app's own API, Ollama, a router's admin page).
const PRIVATE_ADDRESSES = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
] as const) {
  PRIVATE_ADDRESSES.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 127],
  ["fc00::", 7],
  ["fe80::", 10],
] as const) {
  PRIVATE_ADDRESSES.addSubnet(net, prefix, "ipv6");
}

async function isPublicWebUrl(url: URL): Promise<boolean> {
  // file:, data: etc. would let the model read local files or run odd schemes.
  if (!["http:", "https:"].includes(url.protocol)) return false;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  return addresses.every((address) => !PRIVATE_ADDRESSES.check(address, isIP(address) === 6 ? "ipv6" : "ipv4"));
}

// A hanging site must not hold up the tutor's reply: every network call is aborted after FETCH_TIMEOUT_MS.
async function fetchWithTimeout(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // Redirects are followed by hand so that every address on the way is checked.
    let target = new URL(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!(await isPublicWebUrl(target))) throw new Error("only public web pages can be loaded");
      const res = await fetch(target, { headers: { "User-Agent": USER_AGENT }, signal: controller.signal, redirect: "manual" });
      const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (!location) return res;
      target = new URL(location, target);
    }
    throw new Error("too many redirects");
  } finally {
    clearTimeout(timer);
  }
}

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

function extractRedirectedUrl(href: string): string {
  try {
    const parsed = new URL(href, "https://duckduckgo.com");
    const target = parsed.searchParams.get("uddg");
    return target ? decodeURIComponent(target) : href;
  } catch {
    return href;
  }
}

async function searchDuckDuckGo(query: string, limit: number): Promise<SearchResult[]> {
  const res = await fetchWithTimeout(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error(`DuckDuckGo returned status ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);

  const results: SearchResult[] = [];
  $(".result").each((_, el) => {
    if (results.length >= limit) return;
    const linkEl = $(el).find("a.result__a").first();
    const href = linkEl.attr("href");
    if (!href) return;
    const title = linkEl.text().trim();
    const snippet = $(el).find(".result__snippet").first().text().trim();
    const url = extractRedirectedUrl(href);
    if (title && url) results.push({ title, url, snippet });
  });

  return results;
}

export const webSearchTool = tool(
  async ({ query, limit }: { query: string; limit?: number }) => {
    try {
      const results = await searchDuckDuckGo(query, limit ?? 3);
      if (results.length === 0) return "Search returned no results.";
      return JSON.stringify(results);
    } catch (err) {
      return `Search error: ${err instanceof Error ? err.message : String(err)}`;
    }
  },
  {
    name: "web_search",
    description:
      "Searches the web (via DuckDuckGo) and returns a list of results (title, url, snippet). Use it when " +
      "you need to find official documentation, an up-to-date example, or verify a fact that isn't in the " +
      "student's knowledge base.",
    schema: z.object({
      query: z.string().describe("Search query — prefer English for technical documentation"),
      limit: z.number().min(1).max(10).optional().describe("How many results to return (default 5)"),
    }),
  }
);

function truncate(text: string, maxChars: number): string {
  return text.length > maxChars ? text.slice(0, maxChars) + "\n... (text truncated)" : text;
}

export interface DocsFetchResult {
  text: string;
  // true when this came from the local offline mirror (fast, no network round-trip) — callers that can't
  // afford unpredictable network latency (e.g. automatically injecting docs context into every facet
  // request) should only use a result where this is true.
  local: boolean;
}

// The shared logic behind fetchUrlTool below, pulled out so a caller that already has a URL (e.g.
// app/api/chat/route.ts injecting a topic's own docsUrl automatically — see docs/DECISIONS.md on why the model
// itself rarely calls fetch_url on its own) can read the same content directly, without going through a
// tool call.
export async function readDocsText(url: string, maxChars = 2500): Promise<DocsFetchResult | null> {
  const parsed = new URL(url);
  // Only web pages: file:, data: etc. would let the model read local files or run odd schemes.
  if (!["http:", "https:"].includes(parsed.protocol)) return null;

  // The local mirror first: instant, works offline, and matches the curriculum's docsUrl exactly.
  const localText = await tryReadLocalPythonDocs(url);
  if (localText !== null) return { text: truncate(localText, maxChars), local: true };

  const res = await fetchWithTimeout(url);
  if (!res.ok) return null;
  // Binary files (PDF, images, archives) are useless as text for the model.
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html") && !contentType.includes("text/plain")) return null;
  const html = await res.text();
  const $ = cheerio.load(html);
  return { text: truncate(htmlToReadableText($), maxChars), local: false };
}

export const fetchUrlTool = tool(
  async ({ url }: { url: string }) => {
    try {
      const result = await readDocsText(url);
      return result ? result.text : "Error: could not load the page (bad status or unsupported content type).";
    } catch (err) {
      return `Error loading the page: ${err instanceof Error ? err.message : String(err)}`;
    }
  },
  {
    name: "fetch_url",
    description:
      "Loads a page by URL (e.g. official documentation found via web_search) " +
      "and returns its text content with HTML markup stripped. For docs.python.org it reads the page from " +
      "the local disk (if an offline copy exists) — faster and doesn't need the network. Use it to read " +
      "the documentation before explaining a topic to the student.",
    schema: z.object({
      url: z.string().describe("The full page URL, including https://"),
    }),
  }
);
