import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The Word round trip parses XML with the browser's DOMParser.
    environment: "jsdom",
    include: ["src/**/*.test.ts"],
  },
});
