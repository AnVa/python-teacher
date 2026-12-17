// Copies the code editor (Monaco) from node_modules to public/, so that the browser loads it from the app itself and
// not from a CDN: the app then works without internet access. Runs after `npm install` and before dev and build;
// does nothing when the copy is up to date.
import fs from "node:fs";
import path from "node:path";

const source = path.join("node_modules", "monaco-editor");
const target = path.join("public", "monaco");
const stamp = path.join(target, "version");
const { version } = JSON.parse(fs.readFileSync(path.join(source, "package.json"), "utf-8"));

if (!fs.existsSync(stamp) || fs.readFileSync(stamp, "utf-8") !== version) {
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(path.join(source, "min", "vs"), path.join(target, "vs"), { recursive: true });
  fs.copyFileSync(path.join(source, "LICENSE"), path.join(target, "LICENSE"));
  fs.writeFileSync(stamp, version);
  console.log(`[editor] copied monaco-editor ${version} to ${target}`);
}
