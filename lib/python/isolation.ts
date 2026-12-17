import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { PYTHON_BIN } from "./env";

// Keeps the Python the app runs (the student's code and, more to the point, code the model wrote and the background
// checks execute by themselves) away from the user's files and the network. Uses what the system has: Seatbelt
// (`sandbox-exec`) on macOS, bubblewrap (`bwrap`) on Linux. A guard against accidents and opportunistic harm, not a
// virtual machine. Resource limits are separate, see python-sandbox.ts.
//
// Inside the sandbox a program can: read the system and the Python installation, read and write its own temporary
// folder, and talk to itself over localhost. It cannot read personal files, write anywhere else, reach the network
// (unless PYTHON_ALLOW_NETWORK=true), or connect to this app and Ollama.

export type IsolationKind = "seatbelt" | "bwrap" | "none";

const ALLOW_NETWORK = process.env.PYTHON_ALLOW_NETWORK === "true";
const SEATBELT_BIN = "/usr/bin/sandbox-exec";

function works(command: string, args: string[]): boolean {
  return spawnSync(command, args, { timeout: 10_000 }).status === 0;
}

let detected: IsolationKind | undefined;

export function isolationKind(): IsolationKind {
  if (detected) return detected;
  detected = "none";
  if (process.platform === "darwin" && works(SEATBELT_BIN, ["-p", "(version 1)(allow default)", "/usr/bin/true"])) {
    detected = "seatbelt";
  }
  // bwrap can be installed and still unusable (user namespaces disabled), so it is tried, not just looked up.
  if (process.platform === "linux" && works("bwrap", ["--unshare-all", "--ro-bind", "/", "/", "true"])) detected = "bwrap";
  return detected;
}

export function describeIsolation(): string {
  const kind = isolationKind();
  if (kind !== "none") {
    return `Python runs in a sandbox (${kind}): no personal files, ${ALLOW_NETWORK ? "network ALLOWED" : "no network"}.`;
  }
  const hint = process.platform === "linux" ? " Install bubblewrap (the `bwrap` command) and restart." : "";
  return (
    "WARNING: no sandbox is available. Code you run yourself can read your files and use the network, and code written " +
    `by the model is NOT run (its examples and answers go unchecked).${hint}`
  );
}

function realPath(p: string): string {
  try {
    return fs.realpathSync(/* turbopackIgnore: true */ p);
  } catch {
    return p;
  }
}

// A run's own folder. Directly under /tmp: libraries create local sockets inside the temporary folder, whose path is
// limited to about 100 characters, and macOS's per-user temporary folder is already half of that (PyTorch's data
// loader workers failed there, with or without a sandbox).
export function makeRunDir(): Promise<string> {
  return fs.promises.mkdtemp(path.join(process.platform === "win32" ? tmpdir() : "/tmp", "pt-"));
}

// Libraries write caches (matplotlib builds a font list on first use): one folder shared by all runs, so it is built once.
function cacheDir(): string {
  const dir = path.join(tmpdir(), "py-teacher-cache");
  fs.mkdirSync(dir, { recursive: true });
  return realPath(dir);
}

// The folders the interpreter itself lives in: the project venv and the installation it was created from.
let pythonDirs: string[] | undefined;

function interpreterDirs(): string[] {
  if (pythonDirs) return pythonDirs;
  const probe = spawnSync(/* turbopackIgnore: true */ PYTHON_BIN, ["-c", "import sys; print(sys.prefix); print(sys.base_prefix)"]);
  const dirs = probe.status === 0 ? probe.stdout.toString().split("\n").filter(Boolean) : [];
  // A prefix that contains the home folder would open everything the sandbox is meant to close.
  const home = realPath(homedir());
  pythonDirs = [...new Set(dirs.map(realPath))].filter((d) => d !== "/" && !`${home}/`.startsWith(`${d}/`));
  return pythonDirs;
}

// Ports a sandboxed program must not connect to: this app (it would be asking the server to act for it) and Ollama.
function protectedPorts(): string[] {
  const ollama = process.env.OLLAMA_BASE_URL ? new URL(process.env.OLLAMA_BASE_URL).port : "";
  return [...new Set([process.env.PORT || "3000", ollama || "11434"])];
}

// The environment of the server holds the user's own variables (and whatever is in .env.local): a program gets a
// minimal one instead.
function cleanEnv(workDir: string): NodeJS.ProcessEnv {
  const cache = cacheDir();
  return {
    NODE_ENV: process.env.NODE_ENV,
    PATH: process.env.PATH,
    LANG: process.env.LANG || "en_US.UTF-8",
    HOME: workDir,
    TMPDIR: workDir,
    XDG_CACHE_HOME: cache,
    MPLCONFIGDIR: cache,
    PYTHONDONTWRITEBYTECODE: "1",
  };
}

// Runs nobody watches (background checks) get no screen and no sound: plotting and game libraries must not try.
const HEADLESS = { MPLBACKEND: "Agg", SDL_VIDEODRIVER: "dummy", SDL_AUDIODRIVER: "dummy" };

// macOS system services a program needs to open a window (Tkinter, Pygame, plots), found by running both under the
// sandbox and reading its denials. Only for runs the student started. Left out on purpose: keychain, clipboard,
// preferences, privacy permissions and scripting of other apps.
const WINDOW_SERVICES = [
  "com.apple.coreservices.launchservicesd",
  "com.apple.distributed_notifications@Uv3",
  "com.apple.logd",
  "com.apple.system.notification_center",
  "com.apple.windowserver.active",
  "com.apple.CARenderServer",
  "com.apple.CoreServices.coreservicesd",
  "com.apple.ViewBridgeAuxiliary",
  "com.apple.appkit.restoration_storage",
  "com.apple.bsd.dirhelper",
  "com.apple.carboncore.csnameddata",
  "com.apple.dock.fullscreen",
  "com.apple.dock.server",
  "com.apple.hiservices-xpcservice",
  "com.apple.iohideventsystem",
  "com.apple.lsd.mapdb",
  "com.apple.system.opendirectoryd.membership",
  "com.apple.touchbarserver.mig",
  "com.apple.window_proxies",
  "com.apple.windowmanager.server",
  "org.python.python.ServiceProvider",
  // Helpers of file dialogs and text input; without the last two a Pygame window floods the console with errors.
  "com.apple.appkit.xpc.openAndSavePanelService",
  "com.apple.TextInputUI.xpc.CursorUIViewService",
  "com.apple.SafariPlatformSupport.Helper",
  // Sound (Pygame's mixer). Recording stays blocked: it needs the privacy service, which is not on this list.
  "com.apple.audio.audiohald",
  "com.apple.audio.AudioComponentRegistrar",
];

function seatbeltProfile(readable: string[], writable: string[], services: string[]): string {
  const subpaths = (dirs: string[]) => dirs.map((d) => `(subpath ${JSON.stringify(d)})`).join(" ");
  const rules = [
    "(version 1)",
    "(allow default)",
    // Personal and other programs' files. Names and sizes stay visible (path lookups need them), contents do not.
    `(deny file-read-data ${subpaths(["/Users", "/Volumes", "/private/tmp", "/private/var/folders", "/private/var/root", "/Library/Keychains"])})`,
    `(allow file-read-data ${subpaths([...readable, ...writable])})`,
    "(deny file-write*)",
    `(allow file-write* ${subpaths(writable)} (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))`,
    // Ways out through other programs: launching apps, scripting them, signalling them, asking system services
    // (keychain, clipboard, launchd) to act.
    "(deny lsopen)",
    "(deny appleevent-send)",
    "(deny signal)",
    "(allow signal (target same-sandbox))",
    "(deny mach-lookup)",
    // MTLCompilerService compiles GPU kernels (PyTorch on a Mac).
    ...["com.apple.system.opendirectoryd.libinfo", "com.apple.MTLCompilerService", ...services].map(
      (name) => `(allow mach-lookup (global-name "${name}"))`
    ),
    "(deny network*)",
    // Local sockets inside the run's own folders (multiprocessing, PyTorch's data loader).
    ...writable.flatMap((dir) => {
      const own = `(subpath ${JSON.stringify(dir)})`;
      return [`(allow network-bind network-inbound (local unix-socket ${own}))`, `(allow network-outbound (remote unix-socket ${own}))`];
    }),
    ...(ALLOW_NETWORK
      ? [
          '(allow network* (remote ip "*:*") (local ip "*:*"))',
          '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',
        ]
      : [
          '(allow network-bind (local ip "localhost:*"))',
          '(allow network-inbound (local ip "localhost:*"))',
          '(allow network-outbound (remote tcp "localhost:*") (remote udp "localhost:*"))',
        ]),
    // "remote tcp", not "remote ip": the more general filter did not override the allow rule above (seen in testing).
    ...protectedPorts().map((port) => `(deny network-outbound (remote tcp "localhost:${port}"))`),
  ];
  return rules.join("\n");
}

// What a window or sound needs on Linux: the sockets of the graphical session and the variables naming them. Only for
// runs the student started. Weaker than on macOS: a program with access to an X server can watch other windows, and
// the sound server lets it record as well as play.
function linuxDesktop(): { env: Record<string, string>; sockets: string[]; devices: string[] } {
  const names = ["DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE", "XAUTHORITY", "PULSE_SERVER"];
  const env = Object.fromEntries(names.flatMap((name) => (process.env[name] ? [[name, process.env[name] as string]] : [])));
  const runtime = env.XDG_RUNTIME_DIR;
  const sockets = [
    "/tmp/.X11-unix",
    env.XAUTHORITY ?? path.join(homedir(), ".Xauthority"),
    ...(runtime ? [env.WAYLAND_DISPLAY ?? "wayland-0", "pulse", "pipewire-0"].map((name) => path.resolve(runtime, name)) : []),
  ];
  return { env, sockets, devices: ["/dev/dri", "/dev/snd"] };
}

function bwrapArgs(readable: string[], writable: string[], env: NodeJS.ProcessEnv, headless: boolean): string[] {
  const desktop = headless ? undefined : linuxDesktop();
  const candidates = [homedir(), "/home", "/root", "/mnt", "/media", "/run", "/tmp", "/var/tmp"];
  const existing = [...new Set(candidates.filter((d) => fs.existsSync(/* turbopackIgnore: true */ d)).map(realPath))];
  // A folder inside another hidden one is covered by it.
  const hidden = existing.filter((d) => !existing.some((outer) => d.startsWith(`${outer}/`)));
  return [
    "--die-with-parent",
    "--unshare-user-try",
    "--unshare-pid",
    "--unshare-uts",
    "--unshare-cgroup-try",
    // A private network namespace has its own localhost, so the app and Ollama are unreachable by construction.
    ...(ALLOW_NETWORK ? [] : ["--unshare-net"]),
    // Shared memory stays shared for runs with windows: X programs draw through it.
    ...(headless ? ["--unshare-ipc"] : []),
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    ...hidden.flatMap((d) => ["--tmpfs", d]),
    // Name resolution on systems where /etc/resolv.conf points into /run.
    ...(ALLOW_NETWORK ? ["--ro-bind-try", "/run/systemd/resolve", "/run/systemd/resolve"] : []),
    ...readable.flatMap((d) => ["--ro-bind", d, d]),
    ...writable.flatMap((d) => ["--bind", d, d]),
    ...(desktop?.sockets.flatMap((s) => ["--ro-bind-try", s, s]) ?? []),
    ...(desktop?.devices.flatMap((d) => ["--dev-bind-try", d, d]) ?? []),
    // The empty folders that hide the real ones are made read-only once everything is mounted into them (this does not
    // affect the mounts inside): otherwise a program appeared to write to the home folder.
    ...hidden.flatMap((d) => ["--remount-ro", d]),
    "--clearenv",
    ...Object.entries({ ...env, ...desktop?.env }).flatMap(([key, value]) => (value === undefined ? [] : ["--setenv", key, value])),
  ];
}

// On macOS Matplotlib draws with its own toolkit by default, and a program that then opens a Tkinter window of its own
// crashes (two toolkits in one process). With Tk as the plotting backend both use the same one.
let tkBackend: Record<string, string> | undefined;

function windowEnv(): Record<string, string> {
  if (process.platform !== "darwin") return {};
  tkBackend ??= works(PYTHON_BIN, ["-c", "import tkinter"]) ? { MPLBACKEND: "TkAgg" } : {};
  return tkBackend;
}

// Errors of a program that tried to reach the internet while the sandbox has none.
const NO_NETWORK_RE =
  /nodename nor servname|Temporary failure in name resolution|Name or service not known|NameResolutionError|Network is unreachable|socket\.gaierror|urlopen error \[Errno (1|101)\]/;

export function needsNetwork(stderr: string): boolean {
  return !ALLOW_NETWORK && isolationKind() !== "none" && NO_NETWORK_RE.test(stderr);
}

// A line for the student's console when a failure is the sandbox's doing and not a mistake in the code.
export function sandboxHint(stderr: string): string | null {
  if (needsNetwork(stderr)) {
    return "The sandbox has no internet access. To allow it, set PYTHON_ALLOW_NETWORK=true in .env.local and restart the app.";
  }
  const personalFile = /(PermissionError|Operation not permitted).*['"]\/(Users|Volumes)\//.test(stderr);
  return personalFile ? "The sandbox cannot read your personal files: create the file in the program itself." : null;
}

export interface IsolatedCommand {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

// Wraps `PYTHON_BIN ...args` so that it runs in the sandbox, with `workDir` as the only place of its own.
// `headless` is for runs nobody watches (background checks): no windows.
// `tempDir` is for a program that lives in a folder of the student (an experiment): home and temporary files go there instead of between the
// student's files, and every script of the folder can import its modules.
export function isolatedPython(args: string[], workDir: string, headless = false, tempDir = workDir): IsolatedCommand {
  const kind = isolationKind();
  const work = realPath(workDir);
  const temp = realPath(tempDir);
  const extraEnv = { ...(headless ? HEADLESS : windowEnv()), ...(temp === work ? {} : { PYTHONPATH: work, PYTHONDONTWRITEBYTECODE: "1" }) };
  const env = { ...cleanEnv(temp), ...extraEnv };
  if (kind === "none") return { command: PYTHON_BIN, args, env: { ...process.env, ...extraEnv } };
  const readable = interpreterDirs();
  const writable = [...new Set([work, temp, cacheDir()])];
  if (kind === "seatbelt") {
    const profile = seatbeltProfile(readable, writable, headless ? [] : WINDOW_SERVICES);
    return { command: SEATBELT_BIN, args: ["-p", profile, PYTHON_BIN, ...args], env };
  }
  return { command: "bwrap", args: [...bwrapArgs(readable, writable, env, headless), "--chdir", work, PYTHON_BIN, ...args], env };
}
