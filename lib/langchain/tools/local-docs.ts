// Offline copy of docs.python.org: finding the newest archive, extracting it at startup and reading pages from disk.
// Split out of web-tools.ts so that file only holds the two agent tools (web_search, fetch_url).
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import AdmZip from "adm-zip";
import * as cheerio from "cheerio";

// Offline copy of the official Python docs (docs.python.org), if present on disk next to the project —
// then fetch_url reads the page from the local disk instead of the network: no HTTP latency, no
// dependency on internet access, and the content is guaranteed to match the docsUrl field in the
// curriculum. Optional: if the folder is missing, we silently fall back to a regular network fetch.
// The docs version isn't hard-coded: the newest `python-<version>-docs-html.zip` in the project root is used, so
// dropping in a newer archive is enough to switch (the old extracted folder is then removed, see
// ensurePythonDocsExtracted). PYTHON_DOCS_ZIP / PYTHON_DOCS_DIR still override it.
function newestDocsArchive(): string {
  const versionOf = (name: string) => (name.match(/^python-([\d.]+)-docs-html\.zip$/)?.[1] ?? "").split(".").map(Number);
  const newer = (a: number[], b: number[]) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
    return false;
  };
  let best = "python-3.15-docs-html.zip";
  try {
    for (const name of fsSync.readdirSync(/* turbopackIgnore: true */ process.cwd())) {
      if (versionOf(name).length > 1 && (versionOf(best).length < 2 || newer(versionOf(name), versionOf(best)))) best = name;
    }
  } catch {
    // unreadable project root — keep the default name
  }
  return best;
}

// The unpacked folder itself is ~80MB, too heavy to commit to git, so only a zip archive is committed to
// the repo (see .gitignore: the folder is ignored, the archive isn't), and it's extracted once at server
// startup (see instrumentation.ts → ensurePythonDocsExtracted()) if the folder doesn't exist locally yet.
const LOCAL_PYTHON_DOCS_ZIP = process.env.PYTHON_DOCS_ZIP ?? path.join(/* turbopackIgnore: true */ process.cwd(), newestDocsArchive());
const LOCAL_PYTHON_DOCS_DIR =
  process.env.PYTHON_DOCS_DIR ?? path.join(/* turbopackIgnore: true */ process.cwd(), path.basename(LOCAL_PYTHON_DOCS_ZIP, ".zip"));

export interface EnsurePythonDocsResult {
  extracted: boolean;
  reason: string;
}

// Called once at server startup. If the folder already exists, do nothing (including on repeated
// restarts — extraction is never repeated needlessly). If the folder is missing but the archive exists,
// extract it. If neither exists, do nothing silently: tryReadLocalPythonDocs() below already knows how to
// fall back to a regular network fetch — this function isn't required to guarantee an offline copy exists.
// A newer archive replaces the old docs: folders of OTHER versions next to the current one (python-3.14-docs-html
// once the 3.15 archive is in use) are removed — nothing reads them any more. Only folders matching the docs naming
// pattern are touched, and only once the current version's folder exists. Costs a directory listing when there is
// nothing to remove, so it runs on every startup without re-extracting anything.
function removeOtherDocsVersions(): string[] {
  const parent = path.dirname(LOCAL_PYTHON_DOCS_DIR);
  const current = path.basename(LOCAL_PYTHON_DOCS_DIR);
  const removed: string[] = [];
  for (const name of fsSync.readdirSync(/* turbopackIgnore: true */ parent)) {
    if (name !== current && /^python-[\d.]+-docs-html$/.test(name)) {
      fsSync.rmSync(path.join(/* turbopackIgnore: true */ parent, name), { recursive: true, force: true });
      removed.push(name);
    }
  }
  return removed;
}

export function ensurePythonDocsExtracted(): EnsurePythonDocsResult {
  // Same reasoning as tryReadLocalPythonDocs() below — these paths are dynamic (env-overridable), and the
  // docs folder isn't part of the app bundle, so we tell Turbopack not to try to statically analyze them.
  if (fsSync.existsSync(/* turbopackIgnore: true */ LOCAL_PYTHON_DOCS_DIR)) {
    const removed = removeOtherDocsVersions();
    return { extracted: false, reason: "folder already exists" + (removed.length > 0 ? `; removed old docs: ${removed.join(", ")}` : "") };
  }
  if (!fsSync.existsSync(/* turbopackIgnore: true */ LOCAL_PYTHON_DOCS_ZIP)) {
    return { extracted: false, reason: "neither the folder nor the archive exists — offline docs unavailable, will use the network" };
  }

  const zip = new AdmZip(LOCAL_PYTHON_DOCS_ZIP);
  const entries = zip.getEntries();
  // The archive can be packed either "flat" (library/..., whatsnew/... right at the archive root) or with
  // one shared wrapper folder — the latter usually happens when the folder itself was archived as a whole
  // (Finder/"Compress", `zip -r`) rather than its contents. The real archive added to this project is
  // packed that way (every path inside starts with "python-3.15-docs-html/") — detected automatically so
  // that after extraction files land exactly where tryReadLocalPythonDocs() expects them
  // (LOCAL_PYTHON_DOCS_DIR/library/...), not one level deeper.
  const dirName = path.basename(LOCAL_PYTHON_DOCS_DIR);
  const hasWrapperFolder = entries.length > 0 && entries.every((e) => e.entryName.startsWith(`${dirName}/`));
  const extractTarget = hasWrapperFolder ? path.dirname(LOCAL_PYTHON_DOCS_DIR) : LOCAL_PYTHON_DOCS_DIR;

  zip.extractAllTo(extractTarget, true);
  const removed = removeOtherDocsVersions();
  return {
    extracted: true,
    reason:
      `extracted ${entries.length} files from ${path.basename(LOCAL_PYTHON_DOCS_ZIP)}` +
      (removed.length > 0 ? `; removed old docs: ${removed.join(", ")}` : ""),
  };
}

// Plain text of a docs page: only the main content block, without scripts/styles, blank lines and navigation noise —
// the model gets a short readable excerpt instead of raw HTML.
export function htmlToReadableText($: cheerio.CheerioAPI): string {
  $("script, style, nav, header, footer, noscript").remove();
  const main = $("main, article, #content, .body, .document").first();
  const scope = main.length ? main : $("body");
  return scope
    .text()
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

// The section an anchor points to (Sphinx wraps each section in <section id="...">), or null. Many curriculum
// docsUrls carry an anchor (`controlflow.html#for-statements`); returning the page from the top meant the
// 2500-char limit often cut off before the section the topic is actually about.
function sectionText($: cheerio.CheerioAPI, anchor: string): string | null {
  const target = $(`[id="${anchor.replace(/"/g, "")}"]`).first();
  if (!target.length) return null;
  const section = target.is("section") ? target : target.closest("section");
  const scope = section.length ? section : target.parent();
  scope.find("script, style").remove();
  const text = scope
    .text()
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
  return text || null;
}

export async function tryReadLocalPythonDocs(url: string): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.hostname !== "docs.python.org") return null;

  // /3/library/asyncio.html -> library/asyncio.html (the version in the path is ignored — we only keep one offline copy)
  const match = parsed.pathname.match(/^\/(?:\d+(?:\.\d+)?)\/(.+)$/);
  if (!match) return null;

  // The path is inherently dynamic (depends on the requested URL) — the docs folder isn't part of the app
  // bundle, just an optional local cache next to the project, so we explicitly tell Next not to analyze
  // this call for static bundling (otherwise it would try to pack all 80MB into the build).
  let filePath = path.join(/* turbopackIgnore: true */ LOCAL_PYTHON_DOCS_DIR, match[1]);
  if (!filePath.startsWith(LOCAL_PYTHON_DOCS_DIR)) return null; // guard against escaping the folder

  try {
    // A few pages in the offline docs copy are just redirect stubs (`<meta http-equiv="refresh" content="0;
    // url=../builtins/stdtypes.html">` — the reader got "You should have been redirected" instead of the
    // page). Follow such local redirects (a couple of hops at most).
    let html = await fs.readFile(filePath, "utf-8");
    for (let hop = 0; hop < 3; hop++) {
      // Matched on the raw HTML: the stub's <meta> sits inside <noscript>, which cheerio parses as plain text.
      const target = html.match(/http-equiv=["']refresh["'][^>]*url=([^"'>\s]+)/i)?.[1];
      if (!target) break;
      const next = path.resolve(path.dirname(filePath), target.split("#")[0]);
      if (!next.startsWith(LOCAL_PYTHON_DOCS_DIR)) break;
      filePath = next;
      html = await fs.readFile(filePath, "utf-8");
    }
    const $ = cheerio.load(html);
    const anchor = decodeURIComponent(parsed.hash.replace(/^#/, ""));
    return (anchor && sectionText($, anchor)) || htmlToReadableText($);
  } catch {
    return null;
  }
}
