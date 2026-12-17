import { type NextRequest, NextResponse } from "next/server";
import { createUser, listUserProfiles, touchLastSession, userSlugValid } from "@/lib/excel";

// List of student profiles for the start page.
export async function GET() {
  const users = await listUserProfiles();
  return NextResponse.json({ users });
}

// Records the last-opened time and topic of a profile, so the start page can offer "continue where you stopped".
export async function PATCH(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("user");
  if (!slug || !userSlugValid(slug)) {
    return NextResponse.json({ error: "Missing or invalid user parameter" }, { status: 400 });
  }
  try {
    // The topic id is checked against the id format (e.g. 01-02) before it is written to Excel; anything else is ignored.
    const topic = req.nextUrl.searchParams.get("topic");
    await touchLastSession(slug, topic && /^[A-Z0-9]+(-[A-Z0-9]+)+$/.test(topic) ? topic : undefined);
  } catch {
    return NextResponse.json({ error: "Profile not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}

// Transliterates a display name into a URL/filesystem-safe slug — the name itself can be in any script
// (a student typing their own name in Cyrillic, for example), the slug just needs to be a-z0-9-.
function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9а-яё\s-]/gi, "")
    .replace(/[а-яё]/g, (ch) => {
      const map: Record<string, string> = {
        а: "a",
        б: "b",
        в: "v",
        г: "g",
        д: "d",
        е: "e",
        ё: "e",
        ж: "zh",
        з: "z",
        и: "i",
        й: "y",
        к: "k",
        л: "l",
        м: "m",
        н: "n",
        о: "o",
        п: "p",
        р: "r",
        с: "s",
        т: "t",
        у: "u",
        ф: "f",
        х: "h",
        ц: "ts",
        ч: "ch",
        ш: "sh",
        щ: "sch",
        ъ: "",
        ы: "y",
        ь: "",
        э: "e",
        ю: "yu",
        я: "ya",
      };
      return map[ch] ?? "";
    })
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

// Creates a profile: the slug (folder name) is derived from the display name, never taken from the client directly.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const displayName = body?.name;
  const language = typeof body?.language === "string" && body.language.trim() ? body.language.trim() : undefined;
  if (typeof displayName !== "string" || displayName.trim().length === 0) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 });
  }

  const slug = slugify(displayName);
  if (!userSlugValid(slug)) {
    return NextResponse.json({ error: "Could not derive a valid identifier from the name" }, { status: 400 });
  }

  try {
    await createUser(slug, displayName.trim(), language);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error creating profile" }, { status: 400 });
  }

  return NextResponse.json({ slug, name: displayName.trim() });
}
