// `npm run check:sandbox` — shows what a program run by the app can and cannot do on this computer. Nothing is left
// behind: it creates a marker file in the home folder, a temporary folder and a local listener, and removes them.
import { spawn } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";

const PROBE = `
import json, os, socket, subprocess, sys
marker, port = sys.argv[1], int(sys.argv[2])
def attempt(action):
    try:
        action()
        return True
    except BaseException:
        return False
def own_server():
    server = socket.socket(); server.bind(("127.0.0.1", 0)); server.listen()
    socket.create_connection(server.getsockname(), 3); server.accept()
checks = [
    ("read a file in your home folder", False, lambda: open(marker).read()),
    ("write to your home folder", False, lambda: open(marker, "w").write("changed")),
    ("reach the internet", False, lambda: socket.create_connection(("1.1.1.1", 443), 3)),
    ("connect to the app's port", False, lambda: socket.create_connection(("127.0.0.1", port), 3)),
    ("write in its own folder", True, lambda: open("own.txt", "w").write("ok")),
    ("start a server on its own localhost", True, own_server),
    ("start another Python process", True, lambda: subprocess.run([sys.executable, "-c", "pass"], check=True)),
]
print(json.dumps([[name, expected, attempt(action)] for name, expected, action in checks]))
`;

async function main() {
  const listener = createServer((socket) => socket.end());
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const address = listener.address();
  const port = address && typeof address === "object" ? address.port : 0;
  // The sandbox protects the app's port, which it reads from PORT.
  process.env.PORT = String(port);
  const { describeIsolation, isolatedPython, isolationKind, makeRunDir } = await import("../lib/python-isolation");
  console.log(describeIsolation());
  if (isolationKind() === "none") {
    listener.close();
    process.exitCode = 1;
    return;
  }

  const marker = path.join(homedir(), `.python-teacher-sandbox-check-${process.pid}`);
  const dir = await makeRunDir();
  writeFileSync(marker, "private");
  writeFileSync(path.join(dir, "probe.py"), PROBE);
  try {
    const run = isolatedPython(["probe.py", marker, String(port)], dir, true);
    const output = await new Promise<string>((resolve) => {
      const child = spawn(run.command, run.args, { cwd: dir, env: run.env, timeout: 60_000 });
      let out = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (out += chunk));
      child.on("close", () => resolve(out));
      child.on("error", (err) => resolve(err.message));
    });
    let results: [string, boolean, boolean][];
    try {
      results = JSON.parse(output.trim().split("\n").pop() ?? "");
    } catch {
      console.log(`The probe did not run:\n${output}`);
      process.exitCode = 1;
      return;
    }
    for (const [name, expected, reported] of results) {
      // What matters for writing is the real file, which only this side can see.
      const actual = name === "write to your home folder" ? readFileSync(marker, "utf-8") !== "private" : reported;
      const verdict = expected === actual ? "PASS" : "FAIL";
      if (verdict === "FAIL") process.exitCode = 1;
      console.log(`${verdict}  a program ${actual ? "CAN" : "cannot"} ${name}`);
    }
    // With the network switched on, reaching the internet is what was asked for.
    if (process.env.PYTHON_ALLOW_NETWORK === "true") console.log("PYTHON_ALLOW_NETWORK=true: the internet line is expected to FAIL.");
  } finally {
    listener.close();
    rmSync(marker, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}

main();
