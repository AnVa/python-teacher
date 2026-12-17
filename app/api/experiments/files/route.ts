import type { NextRequest } from "next/server";
import { answer, textFields } from "@/lib/experiments/http";
import { createEntry, deleteEntry, listFiles, readExperimentFile, renameEntry, writeExperimentFile } from "@/lib/experiments/store";

// The files of one experiment. GET without `path` lists them, with `path` reads one.
export function GET(req: NextRequest) {
  const query = req.nextUrl.searchParams;
  const user = query.get("user") ?? "";
  const name = query.get("name") ?? "";
  const path = query.get("path");
  return answer(async () =>
    path === null ? { entries: await listFiles(user, name) } : { content: await readExperimentFile(user, name, path) }
  );
}

// Creates an empty file or a folder.
export async function POST(req: NextRequest) {
  const { user, name, path, kind } = await textFields(req, "user", "name", "path", "kind");
  return answer(() => createEntry(user, name, { path, kind: kind === "folder" ? "folder" : "file" }));
}

// Saves a file.
export async function PUT(req: NextRequest) {
  const { user, name, path, content } = await textFields(req, "user", "name", "path", "content");
  return answer(() => writeExperimentFile(user, name, path, content));
}

// Renames or moves a file or folder.
export async function PATCH(req: NextRequest) {
  const { user, name, path, newPath } = await textFields(req, "user", "name", "path", "newPath");
  return answer(() => renameEntry(user, name, path, newPath));
}

export async function DELETE(req: NextRequest) {
  const { user, name, path } = await textFields(req, "user", "name", "path");
  return answer(() => deleteEntry(user, name, path));
}
