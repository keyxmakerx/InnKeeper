/* Shares the browser tests out by how long they take, and prints the files of one
   part: `node scripts/parts.mjs 2 6` is the second of six. A file stays whole.
   `e2e/times.json` has the seconds of each file, measured once. A file that is not
   in there yet counts as an average one, so it is never left out. */
import { readdirSync, readFileSync } from "node:fs";

const [part, of] = process.argv.slice(2).map(Number);
if (!(part >= 1 && part <= of)) throw new Error("say which part, and of how many");

const e2e = new URL("../e2e/", import.meta.url);
const times = JSON.parse(readFileSync(new URL("times.json", e2e), "utf8"));
const known = Object.values(times);
const average = known.reduce((sum, each) => sum + each, 0) / known.length;

const all = readdirSync(e2e, { recursive: true }).map((file) => file.replaceAll("\\", "/"));
// Playwright would run these too, so one must not be left out without a word.
const odd = all.filter((file) => /\.(spec|test)\.[cm]?[jt]sx?$/.test(file) && !file.endsWith(".spec.ts"));
if (odd.length) throw new Error(`call these .spec.ts, or no part runs them: ${odd.join(", ")}`);

const files = all
  .filter((file) => file.endsWith(".spec.ts"))
  .map((file) => ({ file, seconds: times[file] ?? average }))
  .sort((a, b) => b.seconds - a.seconds || (a.file < b.file ? -1 : 1));

// The longest first, each to whoever has the least so far.
const parts = Array.from({ length: of }, () => ({ seconds: 0, files: [] }));
for (const { file, seconds } of files) {
  const least = parts.reduce((a, b) => (b.seconds < a.seconds ? b : a));
  least.seconds += seconds;
  least.files.push(file);
}
// With the folder in front: Playwright looks for these words anywhere in a path, and
// "story.spec.ts" would also be "own-story.spec.ts".
console.log(parts[part - 1].files.map((file) => `/e2e/${file}`).join("\n"));
