import { type NextRequest, NextResponse } from "next/server";

// The server runs code it is sent, so only the app's own pages may call the API (see docs/DECISIONS.md). This is not
// authentication: it stops other web sites open in the same browser, not people who can reach the port.

// Local names and bare IP addresses. Any other name that resolves here is a DNS rebinding attempt.
const LOCAL_HOST_RE = /^(localhost|[a-z0-9-]+\.local|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?$/i;

function isOwnRequest(headers: Headers): boolean {
  const host = headers.get("host") ?? "";
  if (!LOCAL_HOST_RE.test(host)) return false;
  const site = headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") return false;
  // Browsers send Origin with every cross-origin request that can change something.
  const origin = headers.get("origin");
  return origin === null || origin === `http://${host}` || origin === `https://${host}`;
}

export function proxy(request: NextRequest) {
  if (isOwnRequest(request.headers)) return NextResponse.next();
  return NextResponse.json({ error: "Requests from other origins are not allowed" }, { status: 403 });
}

export const config = { matcher: "/api/:path*" };
