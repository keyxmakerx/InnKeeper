// Downloads the small model that finds old messages by their meaning into
// web/src/models. It runs in the browser, which gets it from our own server.
//
//   node scripts/get-models.mjs      needed once before the web commands
//
// Every file is pinned by its hash, so a changed one never gets into a build.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// all-MiniLM-L6-v2, English, under the Apache License 2.0. Also in licences.mjs.
const from =
  "https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9";
const files = {
  "minilm.onnx": {
    path: "onnx/model_quantized.onnx",
    hash: "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1",
  },
  "minilm-tokens.json": {
    path: "tokenizer.json",
    hash: "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0",
  },
};

const folder = join(import.meta.dirname, "../web/src/models");
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
mkdirSync(folder, { recursive: true });

for (const [name, { path, hash }] of Object.entries(files)) {
  const file = join(folder, name);
  if (existsSync(file) && hashOf(readFileSync(file)) === hash) continue;
  const answer = await fetch(`${from}/${path}`);
  if (!answer.ok) throw new Error(`${name}: the download answered ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer());
  if (hashOf(bytes) !== hash) throw new Error(`${name} is not the file that is pinned here`);
  writeFileSync(`${file}.part`, bytes);
  renameSync(`${file}.part`, file);
}
