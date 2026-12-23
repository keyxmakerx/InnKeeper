// Lists what others made and InnKeeper ships, with the texts of the licences.
// The Dockerfile runs it after both halves are built:
//
//   node scripts/licences.mjs SERVER.json WASM.json RUST-LICENCES-DIR > FILE
//
// The JSON files come from `cargo metadata`, one for each target.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const [server, wasm, rust] = process.argv.slice(2);
if (!rust) throw new Error("usage: licences.mjs SERVER.json WASM.json RUST-LICENCES-DIR");
const web = join(import.meta.dirname, "../web");
const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n").trim();

/** One entry for each thing. The key keeps a crate in both halves from standing twice. */
const parts = new Map();
const add = (name, licence, source, texts) =>
  parts.set(name, { name, licence, source, texts });

/** The crates that end up in the program, without tools and tests. */
function crates(file, root) {
  const { packages, resolve } = JSON.parse(readFileSync(file, "utf8"));
  const byId = new Map(packages.map((entry) => [entry.id, entry]));
  const nodes = new Map(resolve.nodes.map((node) => [node.id, node]));
  const todo = packages.filter((entry) => entry.name === root).map((entry) => entry.id);
  if (todo.length !== 1) throw new Error(`${root} is not in ${file}`);
  const seen = new Set(todo);
  for (const id of todo) {
    for (const { pkg, dep_kinds } of nodes.get(id).deps) {
      if (seen.has(pkg) || !dep_kinds.some(({ kind }) => kind === null)) continue;
      seen.add(pkg);
      todo.push(pkg);
    }
    const { name, version, license, manifest_path, source } = byId.get(id);
    if (!source) continue; // Our own.
    const folder = dirname(manifest_path);
    const texts = [folder, join(folder, "aws-lc")]
      .filter(existsSync)
      .flatMap((place) =>
        readdirSync(place, { withFileTypes: true })
          .filter((entry) => entry.isFile())
          .filter((entry) => /^(un)?licen[cs]e|^(copying|copyright|notice)/i.test(entry.name))
          .map((entry) => read(join(place, entry.name))),
      );
    // Every crate's own files, unchanged. This is also what the MPL-2.0 asks for.
    const from = `https://static.crates.io/crates/${name}/${name}-${version}.crate`;
    add(`${name} ${version}`, license ?? "see below", from, texts);
  }
}

crates(server, "innkeeper-server");
crates(wasm, "inn-wasm");

for (const half of ["app", "admin"]) {
  const file = join(web, "dist", half, ".vite/licences.json");
  for (const { name, version, identifier, text } of JSON.parse(read(file))) {
    const from = `https://www.npmjs.com/package/${name}/v/${version}`;
    // The word lists have sources of their own.
    const notice = join(web, "node_modules", name, "NOTICE.md");
    const texts = existsSync(notice) ? [read(notice)] : [];
    if (text) texts.push(text.trim());
    add(`${name} ${version}`, identifier, from, texts);
  }
}

// It runs in a worker, and Vite lists only what the pages themselves are made of.
const runtime = JSON.parse(read(join(web, "node_modules/onnxruntime-web/package.json")));
add(
  `${runtime.name} ${runtime.version}`,
  "MIT",
  `https://www.npmjs.com/package/${runtime.name}/v/${runtime.version}`,
  [],
);

// Some leave their licence out of the package. Nothing may go out without the
// notice it asks for, so `licences/` has those texts as they stand in the source.
const kept = (file) => read(join(import.meta.dirname, "licences", file));
for (const { name, licence, texts } of parts.values()) {
  if (name.startsWith("@zxcvbn-ts/")) texts.push(kept("zxcvbn-ts.txt"));
  else if (texts.length > 0) continue;
  else if (name.startsWith("ts-rs")) texts.push(kept("ts-rs.txt"));
  // With its version: a new one may bring other notices.
  else if (name === "onnxruntime-web 1.31.1") texts.push(kept("onnxruntime.txt"));
  else if (licence.includes("Apache-2.0")) texts.push(read(join(rust, "Apache-2.0.txt")));
  else if (licence !== "MPL-2.0") throw new Error(`${name} has no text of its licence`);
}

const fonts = join(web, "src/ui/fonts");
for (const file of readdirSync(fonts).filter((name) => name.startsWith("OFL-"))) {
  const name = file.slice("OFL-".length, -".txt".length);
  add(`${name} (font)`, "OFL-1.1", "https://fontsource.org", [read(join(fonts, file))]);
}

const std = readdirSync(rust, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /^(MIT|Apache-2\.0|LICENSE-.*)(\.txt)?$/.test(entry.name))
  .map((entry) => read(join(entry.parentPath, entry.name)));
if (std.length === 0) throw new Error(`no licences of Rust itself in ${rust}`);
add(
  "all-MiniLM-L6-v2 (model)",
  "Apache-2.0",
  "https://huggingface.co/Xenova/all-MiniLM-L6-v2",
  [read(join(rust, "Apache-2.0.txt"))],
);
add("The Rust standard library", "MIT OR Apache-2.0", "https://github.com/rust-lang/rust", std);
add("SQLite", "public domain", "https://sqlite.org/copyright.html", []);

const sorted = [...parts.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));

/** Many ship the same text, so each stands once and has a number. */
const numbers = new Map();
for (const text of sorted.flatMap((part) => part.texts)) {
  if (!numbers.has(text)) numbers.set(text, numbers.size + 1);
}

const line = "-".repeat(78);
const list = sorted.map(({ name, licence, source, texts }) => {
  const found = [...new Set(texts)].map((text) => numbers.get(text)).join(", ");
  return `${name}\n  Licence: ${licence}\n  Source:  ${source}\n  Text:    ${
    found || "not in the package, see the source"
  }`;
});
const texts = [...numbers].map(([text, number]) => `${line}\nText ${number}\n${line}\n\n${text}`);
process.stdout.write(`What others made and InnKeeper ships
====================================

InnKeeper itself is not in this list: its licence is in LICENSE beside it. The operating system files of the image
have their notices in /usr/share/doc.

Where a licence asks for the source code, such as the MPL-2.0, "Source" leads to
the exact files that were used. They were not changed. The text of that licence is
at https://mozilla.org/MPL/2.0/.

${list.join("\n\n")}

${texts.join("\n\n")}
`);
