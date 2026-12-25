import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vitest/config";
import { homeScreen } from "./vite.home-screen.ts";
import { bundle } from "./vite.shared.ts";

export default mergeConfig(
  bundle("app", "/", 5173),
  defineConfig({
    plugins: [homeScreen()],
    // Otherwise the tests get the part of Svelte that is made for servers.
    ...(process.env.VITEST && { resolve: { conditions: ["browser"] } }),
    test: {
      root: resolve(import.meta.dirname, "src"),
      include: ["**/*.test.ts"],
      environment: "jsdom",
      passWithNoTests: true,
    },
  }),
);
