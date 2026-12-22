import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vite";
import { bundle } from "../../vite.shared.ts";

/** The app, with the store within reach of the tests. */
export default mergeConfig(
  bundle("app", "/", 5177),
  defineConfig({
    root: import.meta.dirname,
    build: { outDir: resolve(import.meta.dirname, "../../../target/e2e-chat-web/app") },
  }),
);
