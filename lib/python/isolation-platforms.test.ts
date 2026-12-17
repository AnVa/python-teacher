import { afterEach, describe, expect, it, vi } from "vitest";

// The sandbox of the other platform cannot run here, so its command line is built under a pretend platform and a
// pretend spawnSync: this pins what each platform is told to allow.
const REAL_PLATFORM = process.platform;

async function load(platform: string, options: { network?: boolean; works?: boolean; env?: Record<string, string> } = {}) {
  vi.resetModules();
  Object.defineProperty(process, "platform", { value: platform });
  vi.stubEnv("PYTHON_ALLOW_NETWORK", options.network ? "true" : "");
  for (const [key, value] of Object.entries(options.env ?? {})) vi.stubEnv(key, value);
  const works = options.works ?? true;
  vi.doMock("node:child_process", () => ({
    spawnSync: vi.fn(() => ({ status: works ? 0 : 1, stdout: Buffer.from("/opt/py\n/usr/lib/py\n/\n") })),
  }));
  return import("./isolation");
}

afterEach(() => {
  Object.defineProperty(process, "platform", { value: REAL_PLATFORM });
  vi.unstubAllEnvs();
  vi.doUnmock("node:child_process");
  vi.resetModules();
});

describe("seatbelt (macOS)", () => {
  it("is chosen when sandbox-exec works, and runs Python through it", async () => {
    const iso = await load("darwin");
    expect(iso.isolationKind()).toBe("seatbelt");
    expect(iso.describeIsolation()).toContain("seatbelt");
    const cmd = iso.isolatedPython(["-c", "1"], "/tmp/pt-x");
    expect(cmd.command).toBe("/usr/bin/sandbox-exec");
    expect(cmd.args[0]).toBe("-p");
    expect(cmd.args.slice(-2)).toEqual(["-c", "1"]);
  });

  it("denies the network and the app's own ports, and keeps the keychain closed", async () => {
    const profile = (await load("darwin")).isolatedPython([], "/tmp/pt-x").args[1];
    expect(profile).toContain("(deny network*)");
    expect(profile).toContain('(deny network-outbound (remote tcp "localhost:11434"))');
    expect(profile).toContain('(deny network-outbound (remote tcp "localhost:3000"))');
    expect(profile).toContain("/Library/Keychains");
    expect(profile).not.toContain("allow network* (remote ip");
  });

  it("opens the network when PYTHON_ALLOW_NETWORK=true", async () => {
    const iso = await load("darwin", { network: true });
    expect(iso.isolatedPython([], "/tmp/pt-x").args[1]).toContain('(allow network* (remote ip "*:*")');
    expect(iso.needsNetwork("socket.gaierror")).toBe(false);
    expect(iso.describeIsolation()).toContain("network ALLOWED");
  });

  it("allows window services only for runs the student started, with Tk as the plotting backend", async () => {
    const iso = await load("darwin");
    const visible = iso.isolatedPython([], "/tmp/pt-x");
    expect(visible.args[1]).toContain("com.apple.windowserver.active");
    expect(visible.env.MPLBACKEND).toBe("TkAgg");
    const headless = iso.isolatedPython([], "/tmp/pt-x", true);
    expect(headless.args[1]).not.toContain("com.apple.windowserver.active");
    expect(headless.env.MPLBACKEND).toBe("Agg");
    expect(headless.env.SDL_VIDEODRIVER).toBe("dummy");
  });

  it("keeps the default plotting backend when tkinter is missing", async () => {
    const iso = await load("darwin");
    const spawn = (await import("node:child_process")).spawnSync as unknown as ReturnType<typeof vi.fn>;
    spawn.mockImplementation((_cmd: string, args: string[]) =>
      args.includes("import tkinter") ? { status: 1 } : { status: 0, stdout: Buffer.from("/opt/py\n") }
    );
    expect(iso.isolatedPython([], "/tmp/pt-x").env.MPLBACKEND).toBeUndefined();
  });

  it("lets only the interpreter's own folders be read, never the root", async () => {
    const profile = (await load("darwin")).isolatedPython([], "/tmp/pt-x").args[1];
    expect(profile).toContain('(subpath "/opt/py")');
    expect(profile).not.toContain('(subpath "/")');
  });
});

describe("bubblewrap (Linux)", () => {
  it("is chosen when bwrap works, with its own network and a private /tmp", async () => {
    const iso = await load("linux");
    expect(iso.isolationKind()).toBe("bwrap");
    const cmd = iso.isolatedPython(["-c", "1"], "/tmp/pt-x");
    expect(cmd.command).toBe("bwrap");
    expect(cmd.args).toContain("--unshare-net");
    expect(cmd.args).toContain("--die-with-parent");
    expect(cmd.args).toContain("--clearenv");
    expect(cmd.args.slice(-2)).toEqual(["-c", "1"]);
    expect(cmd.args[cmd.args.indexOf("--chdir") + 1]).toContain("pt-x");
  });

  it("shares the network with PYTHON_ALLOW_NETWORK=true", async () => {
    const cmd = (await load("linux", { network: true })).isolatedPython([], "/tmp/pt-x");
    expect(cmd.args).not.toContain("--unshare-net");
    expect(cmd.args).toContain("/run/systemd/resolve");
  });

  it("passes the graphical session through for visible runs, and unshares IPC for headless ones", async () => {
    const iso = await load("linux", { env: { DISPLAY: ":1", XDG_RUNTIME_DIR: "/run/user/1000", WAYLAND_DISPLAY: "wayland-1" } });
    const visible = iso.isolatedPython([], "/tmp/pt-x");
    expect(visible.args).not.toContain("--unshare-ipc");
    expect(visible.args.join(" ")).toContain("--setenv DISPLAY :1");
    expect(visible.args).toContain("/tmp/.X11-unix");
    expect(visible.args).toContain("/run/user/1000/wayland-1");
    expect(visible.args).toContain("/dev/dri");
    const headless = iso.isolatedPython([], "/tmp/pt-x", true);
    expect(headless.args).toContain("--unshare-ipc");
    expect(headless.args.join(" ")).not.toContain("--setenv DISPLAY");
    expect(headless.args).not.toContain("/dev/dri");
  });

  it("falls back to ~/.Xauthority and skips the runtime sockets when there is no session folder", async () => {
    const visible = (await load("linux", { env: { XDG_RUNTIME_DIR: "", XAUTHORITY: "" } })).isolatedPython([], "/tmp/pt-x");
    expect(visible.args.some((a) => a.endsWith("/.Xauthority"))).toBe(true);
    expect(visible.args.some((a) => a.endsWith("/pipewire-0"))).toBe(false);
  });

  it("hides the home folder behind an empty read-only one", async () => {
    const args = (await load("linux")).isolatedPython([], "/tmp/pt-x").args;
    expect(args).toContain("--tmpfs");
    expect(args).toContain("--remount-ro");
  });

  it("falls back to no sandbox when bwrap is unusable", async () => {
    const iso = await load("linux", { works: false });
    expect(iso.isolationKind()).toBe("none");
    expect(iso.describeIsolation()).toContain("Install bubblewrap");
    expect(iso.needsNetwork("socket.gaierror: Temporary failure in name resolution")).toBe(false);
  });
});

describe("no sandbox", () => {
  it("runs Python directly with the full environment, still headless when asked", async () => {
    const iso = await load("win32");
    expect(iso.isolationKind()).toBe("none");
    expect(iso.describeIsolation()).toContain("WARNING");
    expect(iso.describeIsolation()).not.toContain("bubblewrap");
    const cmd = iso.isolatedPython(["-c", "1"], "/tmp/pt-x", true);
    expect(cmd.args).toEqual(["-c", "1"]);
    expect(cmd.env.PATH).toBe(process.env.PATH);
    expect(cmd.env.MPLBACKEND).toBe("Agg");
  });

  it("makes run folders under the system temp folder on Windows", async () => {
    const dir = await (await load("win32")).makeRunDir();
    expect(dir).toContain("pt-");
    (await import("node:fs")).default.rmSync(dir, { recursive: true, force: true });
  });
});
