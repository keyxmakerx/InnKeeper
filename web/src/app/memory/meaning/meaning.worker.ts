import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";
import runtime from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import model from "../../../models/minilm.onnx?url";
import words from "../../../models/minilm-tokens.json?url";
import type { TokenFile } from "./tokens";
import { Tokens } from "./tokens";

/** One text goes in, and one of these comes out for each, in order. */
export type Meant = { vector: Float32Array } | { failed: true };

// More threads would need headers that the app does not send.
env.wasm.numThreads = 1;
env.wasm.wasmPaths = { wasm: runtime };

async function load() {
  const [file, session] = await Promise.all([
    fetch(words).then((answer) => answer.json() as Promise<TokenFile>),
    InferenceSession.create(model, { executionProviders: ["wasm"] }),
  ]);
  return { tokens: new Tokens(file), session };
}

/** Says what a text means as a direction: the closer two of them, the more alike. */
async function vector(text: string): Promise<Float32Array> {
  const { tokens, session } = await loaded;
  const ids = tokens.of(text);
  const row = (values: number[]) =>
    new Tensor("int64", BigInt64Array.from(values, BigInt), [1, ids.length]);
  const { last_hidden_state } = await session.run({
    input_ids: row(ids),
    attention_mask: row(ids.map(() => 1)),
    token_type_ids: row(ids.map(() => 0)),
  });
  const all = last_hidden_state!.data as Float32Array;
  const size = all.length / ids.length;
  const mean = new Float32Array(size);
  all.forEach((value, at) => (mean[at % size]! += value));
  const length = Math.hypot(...mean);
  return mean.map((value) => value / length);
}

const loaded = load();
loaded.catch(() => undefined);
let last: Promise<unknown> = Promise.resolve();

addEventListener("message", ({ data }: MessageEvent<string>) => {
  last = last.then(async () => {
    try {
      const meant = await vector(data);
      postMessage({ vector: meant } satisfies Meant, { transfer: [meant.buffer] });
    } catch {
      postMessage({ failed: true } satisfies Meant);
    }
  });
});
