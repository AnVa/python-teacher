import type { NextRequest } from "next/server";
import { answer, textFields } from "@/lib/experiments/http";
import { createExperiment, deleteExperiment, listExperiments } from "@/lib/experiments/store";

// The student's experiments: list, create, delete.
export function GET(req: NextRequest) {
  return answer(async () => ({ experiments: await listExperiments(req.nextUrl.searchParams.get("user") ?? "") }));
}

export async function POST(req: NextRequest) {
  const { user, name } = await textFields(req, "user", "name");
  return answer(() => createExperiment(user, name));
}

export async function DELETE(req: NextRequest) {
  const { user, name } = await textFields(req, "user", "name");
  return answer(() => deleteExperiment(user, name));
}
