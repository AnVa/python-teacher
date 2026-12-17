import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    environment: "node",
    pool: "forks",
    include: ["**/*.test.{ts,tsx}"],
    setupFiles: ["./test-support/setup.ts"],
    exclude: ["node_modules/**", ".next/**", ".venv/**", "data/**", "docs/**"],
    coverage: {
      provider: "v8",
      include: ["lib/**/*.ts", "components/**/*.tsx", "hooks/**/*.ts", "app/**/*.{ts,tsx}"],
      exclude: ["**/*.test.{ts,tsx}"],
      reporter: ["text-summary", "text"],
    },
  },
});
