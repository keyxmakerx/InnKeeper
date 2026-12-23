import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vite";
import { bundle } from "../../vite.shared.ts";

/** Built like the app, so that the content policy meets the same kind of files. */
export default mergeConfig(
  bundle("app", "/", 5181),
  defineConfig({
    root: import.meta.dirname,
    build: { outDir: resolve(import.meta.dirname, "../../../target/e2e-together-web/app") },
  }),
);
