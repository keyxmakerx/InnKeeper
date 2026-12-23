// Downloads the small model that finds old messages by their meaning into
// web/src/models. It runs in the browser, which gets it from our own server.
//
//   node scripts/get-models.mjs      needed once before the web commands
//
// Every file is pinned by its hash, so a changed one never gets into a build.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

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

async function download(name, { path, hash }) {
  const answer = await fetch(`${from}/${path}`);
  if (!answer.ok) throw new Error(`${name}: the download answered ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer());
  if (hashOf(bytes) !== hash) throw new Error(`${name} is not the file that is pinned here`);
  return bytes;
}

/** Three times, because one refused answer should not stop a build. */
async function insist(name, wanted, tries = 3) {
  try {
    return await download(name, wanted);
  } catch (error) {
    if (tries === 1) throw error;
    console.warn(`${error.message}. Trying again in ten seconds.`);
    await pause(10_000);
    return insist(name, wanted, tries - 1);
  }
}

for (const [name, wanted] of Object.entries(files)) {
  const file = join(folder, name);
  if (existsSync(file) && hashOf(readFileSync(file)) === wanted.hash) continue;
  const bytes = await insist(name, wanted);
  writeFileSync(`${file}.part`, bytes);
  renameSync(`${file}.part`, file);
}
