import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vite";
import { bundle } from "../../vite.shared.ts";

/** Every shared part on one page, to look at and to test. Never part of the app. */
export default mergeConfig(
  bundle("app", "/", 5176),
  defineConfig({
    root: import.meta.dirname,
    build: { outDir: resolve(import.meta.dirname, "../../../target/e2e-gallery-web/app") },
  }),
);
