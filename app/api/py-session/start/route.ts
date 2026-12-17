import { type NextRequest, NextResponse } from "next/server";
import { loadProgram } from "@/lib/experiments/program";
import { ExperimentError } from "@/lib/experiments/store";
import type { ProgramRequest } from "@/lib/experiments/types";
import { logEvent } from "@/lib/logging/activity-log";
import { describeNotice, ensureDependencies } from "@/lib/python/packages";
import { createSession, type ProjectProgram } from "@/lib/python/session";

interface Runnable {
  program: string | ProjectProgram;
  // The code whose imports must be available.
  code: string;
  ownModules: string[];
}

// Starts a piece of code (`code`) or a script of one of the student's experiments (`experiment`).
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { code?: unknown; experiment?: ProgramRequest } | null;
  const code = body?.code;
  let runnable: Runnable;
  if (body?.experiment) {
    try {
      runnable = await loadProgram(body.experiment);
    } catch (err) {
      if (err instanceof ExperimentError) return NextResponse.json({ error: "The file was not found" }, { status: 404 });
      throw err;
    }
  } else {
    if (typeof code !== "string" || code.length === 0) {
      return NextResponse.json({ error: "The code field is required" }, { status: 400 });
    }
    if (code.length > 20_000) {
      return NextResponse.json({ error: "Code is too long" }, { status: 400 });
    }
    runnable = { program: code, code, ownModules: [] };
  }

  // Install the packages the code imports first, so the student's run starts with them available. The
  // notices go back to the console, which prints them before the program's own output.
  const notices = await ensureDependencies(runnable.code, runnable.ownModules);
  for (const n of notices) logEvent(describeNotice(n), n.kind === "installed" ? "success" : "error");
  const runId = await createSession(runnable.program);
  logEvent(`POST /api/py-session/start  runId=${runId} (${runnable.code.length} chars of code)`);
  return NextResponse.json({
    runId,
    notices: notices.map(describeNotice),
    // All the code of an experiment: the console looks in it for input() and windows, which can be in any of its files.
    ...(body?.experiment && { code: runnable.code }),
  });
}
