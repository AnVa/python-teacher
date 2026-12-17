import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "./proxy";

const call = (headers: Record<string, string>) => proxy(new NextRequest("http://localhost:3000/api/run-python", { method: "POST", headers }));
const allowed = (headers: Record<string, string>) => call(headers).headers.get("x-middleware-next") === "1";

describe("proxy: only the app itself may call the API", () => {
  it("lets through a request from the page served by the same address", () => {
    expect(allowed({ host: "localhost:3000", origin: "http://localhost:3000" })).toBe(true);
    expect(allowed({ host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "sec-fetch-site": "same-origin" })).toBe(true);
  });

  it("lets through a request without an Origin, like a GET of the page's own script", () => {
    expect(allowed({ host: "localhost:3000" })).toBe(true);
  });

  it("lets through the app opened from a tablet by the computer's address in the home network", () => {
    expect(allowed({ host: "192.168.1.20:3000", origin: "http://192.168.1.20:3000" })).toBe(true);
    expect(allowed({ host: "my-mac.local:3000", origin: "http://my-mac.local:3000" })).toBe(true);
    expect(allowed({ host: "[::1]:3000", origin: "http://[::1]:3000" })).toBe(true);
  });

  it("rejects a page of another site calling the API in the browser", async () => {
    const response = call({ host: "localhost:3000", origin: "https://evil.example", "sec-fetch-site": "cross-site" });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Requests from other origins are not allowed" });
  });

  it("rejects a different Origin even when the browser does not say it is cross-site", () => {
    expect(allowed({ host: "localhost:3000", origin: "http://localhost:4000" })).toBe(false);
    expect(allowed({ host: "localhost:3000", origin: "https://localhost:3000.evil.example" })).toBe(false);
  });

  it("rejects a request that the browser marks as same-site but not same-origin", () => {
    expect(allowed({ host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-site" })).toBe(false);
  });

  it("rejects a request under a host name that is not local (DNS rebinding)", () => {
    expect(allowed({ host: "evil.example", origin: "http://evil.example" })).toBe(false);
    expect(allowed({ host: "evil.example:3000" })).toBe(false);
    expect(allowed({ host: "localhost.evil.example" })).toBe(false);
  });

  it("rejects a request without a Host header", () => {
    expect(allowed({})).toBe(false);
  });

  it("guards only the API", () => {
    expect(config.matcher).toBe("/api/:path*");
  });
});
