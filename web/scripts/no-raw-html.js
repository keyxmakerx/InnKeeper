// Svelte's {@html} inserts text as markup, and the content policy cannot stop
// it. Imported characters and AI replies are untrusted, so it is never allowed.
import { readFileSync, globSync } from "node:fs";

const found = globSync("src/**/*.svelte").filter((file) =>
  readFileSync(file, "utf8").includes("{@html"),
);
if (found.length > 0) {
  console.error(`{@html} is not allowed:\n${found.join("\n")}`);
  process.exit(1);
}
