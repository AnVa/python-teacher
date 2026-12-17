import { NextResponse } from "next/server";
import { applyUpdate, updateStatus } from "@/lib/update/git-update";

// Is there a newer version of the app in its git repository?
export async function GET() {
  return NextResponse.json({ status: await updateStatus() });
}

// Downloads it. The running server keeps the old version until it is restarted.
export async function POST() {
  if ((await updateStatus()) !== "available") return NextResponse.json({ error: "There is no update to install" }, { status: 409 });
  const result = await applyUpdate();
  return result.ok ? NextResponse.json({ status: "restart-needed" }) : NextResponse.json({ error: result.error }, { status: 500 });
}
