import type { Bytes } from "./bytes";
import { VaultError } from "./error";
import workerUrl from "./password.worker.ts?worker&url";

export interface HashRequest {
  password: string;
  salt: Bytes;
  kdf: number;
}

export interface HashAnswer {
  root?: Bytes;
  error?: string;
}

/** Refuses every script address except the password worker's own. */
export function onlyPasswordWorker(url: string): string {
  if (url !== workerUrl) throw new VaultError("worker");
  return url;
}

/** The parts of Trusted Types used here. TypeScript does not know it yet. */
interface TrustedTypes {
  createPolicy(
    name: string,
    rules: { createScriptURL(url: string): string },
  ): { createScriptURL(url: string): string };
}

// The page's content policy lets only this policy start a worker, and lets it
// be made only once.
const policy = (globalThis as { trustedTypes?: TrustedTypes }).trustedTypes?.createPolicy(
  "innkeeper-worker",
  { createScriptURL: onlyPasswordWorker },
) ?? { createScriptURL: onlyPasswordWorker };

/**
 * Runs the slow password hash away from the page, so the screen does not
 * freeze.
 */
export async function hashPassword(request: HashRequest): Promise<Bytes> {
  const worker = new Worker(policy.createScriptURL(workerUrl), { type: "module" });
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
