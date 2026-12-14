import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    silent: "passed-only",
    name: "bb-plugin-haven-cleanup",
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**"],
  },
});
