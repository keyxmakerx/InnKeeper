import { defineConfig, mergeConfig } from "vite";
import { bundle } from "../../vite.shared.ts";

/** A drawing to try. Never part of the app. */
export default mergeConfig(
  bundle("app", "./", 5177),
  defineConfig({ root: import.meta.dirname, build: { outDir: "/tmp/connections", emptyOutDir: true } }),
);
