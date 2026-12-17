import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import * as cheerio from "cheerio";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let root: string;
const page = (body: string) =>
  `<html><body><nav>MENU</nav><div class="body">${body}</div><footer>FOOT</footer><script>x()</script></body></html>`;

async function load(env: Record<string, string> = {}) {
  vi.resetModules();
  process.env.PYTHON_DOCS_DIR = path.join(root, "python-3.15-docs-html");
  process.env.PYTHON_DOCS_ZIP = path.join(root, "python-3.15-docs-html.zip");
  for (const [key, value] of Object.entries(env)) process.env[key] = value;
  return await import("./local-docs");
}

const write = (relative: string, html: string) => {
  const file = path.join(root, "python-3.15-docs-html", relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "docs-"));
});
afterEach(() => {
  delete process.env.PYTHON_DOCS_DIR;
  delete process.env.PYTHON_DOCS_ZIP;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("htmlToReadableText", () => {
  it("keeps the main block as trimmed lines, without navigation, scripts and blank lines", async () => {
    const { htmlToReadableText } = await load();
    expect(htmlToReadableText(cheerio.load(page("  one \n\n  two  ")))).toBe("one\ntwo");
  });

  it("falls back to the whole body when there is no main block", async () => {
    const { htmlToReadableText } = await load();
    expect(htmlToReadableText(cheerio.load("<body><p>text</p><footer>F</footer></body>"))).toBe("text");
  });
});

describe("tryReadLocalPythonDocs", () => {
  it("reads a page of the offline copy, ignoring the version in the address", async () => {
    write("library/os.html", page("os text"));
    const { tryReadLocalPythonDocs } = await load();
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3/library/os.html")).toBe("os text");
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3.12/library/os.html")).toBe("os text");
  });

  it("returns only the section an anchor points to, or the whole page when the anchor is unknown", async () => {
    write(
      "tutorial/flow.html",
      page('<section id="for-statements"><h2>For</h2>\n<p>for text</p></section><section id="other"><p>other text</p></section>')
    );
    const { tryReadLocalPythonDocs } = await load();
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3/tutorial/flow.html#for-statements")).toBe("For\nfor text");
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3/tutorial/flow.html#missing")).toContain("other text");
  });

  it("takes the section around an element that has the anchor, or its parent when there is no section", async () => {
    write("a.html", page('<section><p id="deep">deep text</p>\n<p>sibling</p></section>'));
    write("b.html", page('<div><p id="plain">plain</p>\n<p>next</p></div>'));
    const { tryReadLocalPythonDocs } = await load();
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3/a.html#deep")).toBe("deep text\nsibling");
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3/b.html#plain")).toBe("plain\nnext");
  });

  it("follows a redirect stub inside the copy, but not out of it", async () => {
    write("library/old.html", '<noscript><meta http-equiv="refresh" content="0; url=new.html#x"></noscript>');
    write("library/new.html", page("new text"));
    write("library/escape.html", '<meta http-equiv="refresh" content="0; url=../../../outside.html">');
    fs.writeFileSync(path.join(root, "outside.html"), page("SECRET"));
    const { tryReadLocalPythonDocs } = await load();
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3/library/old.html")).toBe("new text");
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3/library/escape.html")).not.toContain("SECRET");
  });

  it("says nothing for other sites, addresses without a version, bad addresses and pages that do not exist", async () => {
    const { tryReadLocalPythonDocs } = await load();
    expect(await tryReadLocalPythonDocs("https://example.com/3/library/os.html")).toBeNull();
    expect(await tryReadLocalPythonDocs("https://docs.python.org/library/os.html")).toBeNull();
    expect(await tryReadLocalPythonDocs("not a url")).toBeNull();
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3/library/none.html")).toBeNull();
  });

  it("cannot be led out of the docs folder", async () => {
    fs.writeFileSync(path.join(root, "secret.html"), page("SECRET"));
    const { tryReadLocalPythonDocs } = await load();
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3/..%2F..%2Fsecret.html")).toBeNull();
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3/../secret.html")).toBeNull();
  });
});

describe("ensurePythonDocsExtracted", () => {
  const archive = (wrapper: boolean) => {
    const zip = new AdmZip();
    zip.addFile(`${wrapper ? "python-3.15-docs-html/" : ""}library/os.html`, Buffer.from(page("zipped")));
    zip.writeZip(path.join(root, "python-3.15-docs-html.zip"));
  };

  it("does nothing, and says so, when neither the folder nor the archive exists", async () => {
    const { ensurePythonDocsExtracted } = await load();
    expect(ensurePythonDocsExtracted()).toMatchObject({ extracted: false, reason: expect.stringContaining("offline docs unavailable") });
  });

  it.each([true, false])("unpacks the archive where pages are read from (wrapper folder: %s)", async (wrapper) => {
    archive(wrapper);
    const { ensurePythonDocsExtracted, tryReadLocalPythonDocs } = await load();
    expect(ensurePythonDocsExtracted()).toMatchObject({ extracted: true, reason: expect.stringContaining("extracted 1 files") });
    expect(await tryReadLocalPythonDocs("https://docs.python.org/3/library/os.html")).toBe("zipped");
  });

  it("does not unpack again, and removes the folders of other versions", async () => {
    write("library/os.html", page("x"));
    fs.mkdirSync(path.join(root, "python-3.14-docs-html"));
    fs.mkdirSync(path.join(root, "unrelated"));
    const { ensurePythonDocsExtracted } = await load();
    expect(ensurePythonDocsExtracted()).toEqual({
      extracted: false,
      reason: "folder already exists; removed old docs: python-3.14-docs-html",
    });
    expect(fs.existsSync(path.join(root, "python-3.14-docs-html"))).toBe(false);
    expect(fs.existsSync(path.join(root, "unrelated"))).toBe(true);
    expect(ensurePythonDocsExtracted().reason).toBe("folder already exists");
  });

  it("removes old versions also after unpacking a new archive", async () => {
    archive(true);
    fs.mkdirSync(path.join(root, "python-3.14-docs-html"));
    const { ensurePythonDocsExtracted } = await load();
    expect(ensurePythonDocsExtracted().reason).toContain("removed old docs: python-3.14-docs-html");
  });
});
