import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // The integration tests share one database; run files one at a time.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
