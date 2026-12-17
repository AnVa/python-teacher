import { describe, expect, it } from "vitest";
import { ALLOWLISTED_IMPORT_TO_PACKAGE, extractMissingModule, topLevelImports } from "./packages";

describe("extractMissingModule", () => {
  it("finds the module in a Python error", () => {
    expect(extractMissingModule("Traceback...\nModuleNotFoundError: No module named 'numpy'")).toBe("numpy");
  });

  it("keeps only the top-level package of a submodule", () => {
    expect(extractMissingModule("ModuleNotFoundError: No module named 'django.db.models'; 'django' is not a package")).toBe("django");
  });

  it("is null for other errors", () => {
    expect(extractMissingModule("NameError: name 'x' is not defined")).toBeNull();
    expect(extractMissingModule("")).toBeNull();
  });
});

describe("topLevelImports", () => {
  it("lists the top-level names of import statements once each", () => {
    const code = "import os\nimport numpy as np\nfrom pandas import DataFrame\nfrom os.path import join\nimport a.b.c\n    import indented";
    expect(topLevelImports(code)).toEqual(["os", "numpy", "pandas", "a", "indented"]);
  });

  it("does not take words in strings or comments for imports", () => {
    expect(topLevelImports("x = 'import evil'\n# import nothing\nprint('from y import z')")).toEqual([]);
  });
});

describe("the allowlist", () => {
  it("maps import names to package names, for packages whose names differ", () => {
    expect(ALLOWLISTED_IMPORT_TO_PACKAGE.numpy).toBe("numpy");
    expect(ALLOWLISTED_IMPORT_TO_PACKAGE.PyQt6).toBe("PyQt6");
  });

  it("does not list anything that could be a surprise to install", () => {
    for (const [importName, packageName] of Object.entries(ALLOWLISTED_IMPORT_TO_PACKAGE)) {
      expect(importName).toMatch(/^[A-Za-z_][\w]*$/);
      expect(packageName).toMatch(/^[A-Za-z0-9._-]+$/);
    }
  });
});
