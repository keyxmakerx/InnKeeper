import { startWorker } from "../workers";
import type { Bytes } from "./bytes";
import { VaultError } from "./error";

export interface HashRequest {
  password: string;
  salt: Bytes;
  kdf: number;
}

export interface HashAnswer {
  root?: Bytes;
  error?: string;
}

/**
 * Runs the slow password hash away from the page, so the screen does not
 * freeze.
 */
export async function hashPassword(request: HashRequest): Promise<Bytes> {
  const worker = startWorker("password");
  try {
    const answer = await new Promise<HashAnswer>((resolve, reject) => {
      const failed = () => reject(new VaultError("worker"));
      worker.addEventListener("message", ({ data }) => resolve(data as HashAnswer));
      worker.addEventListener("error", failed);
      worker.addEventListener("messageerror", failed);
      worker.postMessage(request);
    });
    if (answer.root) return answer.root;
    throw answer.error === "worker" ? new VaultError("worker") : VaultError.from(answer.error);
  } finally {
    worker.terminate();
  }
}
