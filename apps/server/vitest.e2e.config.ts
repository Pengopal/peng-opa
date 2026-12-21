import { defineConfig } from "vitest/config";
import { sharedConfig } from "./vitest.shared.ts";

export default defineConfig({
  ...sharedConfig,
  test: {
    globals: true,
    include: ["test/**/*.spec.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    maxWorkers: 3, // each file has its own schema and OPA
    setupFiles: ["test/support/load-env.ts"],
  },
});
