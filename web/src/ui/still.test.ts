import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";

const cwd = resolve(import.meta.dirname, "..");
const files = (which: string) => globSync(which, { cwd }).map((file) => ({ file, text: readFileSync(resolve(cwd, file), "utf8") }));

test("nothing has a height that changes while a phone's address bar slides", () => {
  const styled = files("**/*.{svelte,css}");
  expect(styled.length).toBeGreaterThan(100);
  expect(styled.filter(({ text }) => /\d(dvh|dvb|dvmin|dvmax)\b/.test(text)).map(({ file }) => file)).toEqual([]);
});

test("the keyboard of a phone makes the page smaller, and does not cover it", () => {
  const pages = files("*/index.html");
  expect(pages.map(({ file }) => file).sort()).toEqual(["admin/index.html", "app/index.html"]);
  for (const { text } of pages) expect(text).toMatch(/name="viewport"[^>]*interactive-widget=resizes-content/);
});
