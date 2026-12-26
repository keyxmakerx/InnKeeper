import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

const mark = resolve(import.meta.dirname, "src/ui/mark");

const ICONS = [
  { file: "app-192.png", sizes: "192x192" },
  { file: "app-512.png", sizes: "512x512" },
  // For phones that cut a circle or another shape out of it.
  { file: "app-cut.png", sizes: "512x512", purpose: "maskable" },
];

/**
 * Lets phones and computers add the app to their home screen, in a window of its
 * own. There is no service worker on purpose: it could keep running old code.
 */
export function homeScreen(): Plugin {
  const files = new Map<string, Buffer>();
  /** Like all built files, with a hash in the name, because the server says they never change. */
  const add = (name: string, ending: string, data: Buffer) => {
    const hash = createHash("sha256").update(data).digest("hex").slice(0, 8);
    const path = `assets/${name}-${hash}${ending}`;
    files.set(path, data);
    return `/${path}`;
  };
  const icons = ICONS.map(({ file, ...about }) => ({
    src: add(file.replace(".png", ""), ".png", readFileSync(resolve(mark, file))),
    type: "image/png",
    ...about,
  }));
  const manifest = {
    // Without it, a new address of the start page would make it another app.
    id: "/",
    name: "InnKeeper",
    short_name: "InnKeeper",
    start_url: "/",
    scope: "/",
    display: "standalone",
    // `--bg` of Velvet in the dark, while it opens. Which look somebody chose is not known yet.
    theme_color: "#281119",
    background_color: "#281119",
    icons,
  };
  const href = add("app", ".webmanifest", Buffer.from(JSON.stringify(manifest)));

  return {
    name: "home-screen",
    apply: "build",
    generateBundle() {
      for (const [fileName, source] of files) this.emitFile({ type: "asset", fileName, source });
    },
    transformIndexHtml: () => [{ tag: "link", attrs: { rel: "manifest", href }, injectTo: "head" }],
  };
}
