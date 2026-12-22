import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vite";
import { bundle } from "../../vite.shared.ts";

/** The app with a way to make a story, which other folders build. */
export default mergeConfig(
  bundle("app", "/", 5178),
  defineConfig({
    root: import.meta.dirname,
    build: { outDir: resolve(import.meta.dirname, "../../../target/e2e-story-web/app") },
  }),
);
