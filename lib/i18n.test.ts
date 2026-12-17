import { describe, expect, it } from "vitest";
import { t } from "./i18n";

describe("t", () => {
  it("returns the label in the profile's language", () => {
    expect(t("next", "English")).toBe("Next");
    expect(t("next", "Spanish")).toBe("Siguiente");
    expect(t("next", "Russian")).toBe("Далее");
  });

  it("falls back to English for an unknown or missing language", () => {
    expect(t("next", "German")).toBe("Next");
    expect(t("next", "")).toBe("Next");
  });

  it("has every label in every language", async () => {
    const source = await import("node:fs").then((fs) => fs.readFileSync(`${process.cwd()}/lib/i18n.ts`, "utf8"));
    const entries = source.match(/^ {2}\w+: \{[^}]*\}/gm) ?? [];
    expect(entries.length).toBeGreaterThan(20);
    for (const entry of entries) {
      expect(entry, entry.slice(0, 40)).toMatch(/English:/);
      expect(entry, entry.slice(0, 40)).toMatch(/Spanish:/);
      expect(entry, entry.slice(0, 40)).toMatch(/Russian:/);
    }
  });
});
