import init, { passwordRoot } from "../../wasm/inn_wasm";
import type { HashAnswer, HashRequest } from "./passwordHash";

// Hashes one password. The page then ends this worker, and its memory with it.
addEventListener("message", async ({ data }: MessageEvent<HashRequest>) => {
  let answer: HashAnswer;
  try {
    await init();
    answer = { root: passwordRoot(data.password, data.salt, data.kdf) as HashAnswer["root"] };
  } catch (thrown) {
    answer = { error: typeof thrown === "string" ? thrown : "worker" };
  }
  postMessage(answer);
});
