import { resolve } from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import type { UserConfig } from "vite";

/**
 * The app and the admin page are two separate builds. They share no files once
 * built, so everything the admin page loads sits under `/admin`.
 */
export function bundle(name: "app" | "admin", base: string, port: number): UserConfig {
  return {
    root: resolve(import.meta.dirname, "src", name),
    base,
    // Read by `ui/SourceLink.svelte`.
    define: {
      __SOURCE__: JSON.stringify(
        process.env.INNKEEPER_SOURCE || "https://github.com/keyxmakerx/InnKeeper",
      ),
    },
    plugins: [svelte({ configFile: false })],
    build: {
      outDir: resolve(import.meta.dirname, "dist", name),
      emptyOutDir: true,
      // The content policy forbids data: scripts and inline code.
      assetsInlineLimit: 0,
      modulePreload: { polyfill: false },
      // Read by scripts/licences.js. The server does not hand it out.
      license: { fileName: ".vite/licences.json" },
    },
    server: {
      port,
      strictPort: true,
      proxy: { [`${base}api`]: "http://localhost:8080" },
    },
  };
}
