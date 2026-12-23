import meaning from "./memory/meaning/meaning.worker.ts?worker&url";
import password from "./vault/password.worker.ts?worker&url";

/** All that may ever run beside the page. */
const OURS = { meaning, password };

/** Refuses every script address except those of the app's own workers. */
export function onlyOurWorkers(url: string): string {
  if (!Object.values(OURS).includes(url)) throw new Error("not a worker of the app");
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
  { createScriptURL: onlyOurWorkers },
) ?? { createScriptURL: onlyOurWorkers };

/** Starts one of the app's workers. Whoever starts it ends it. */
export function startWorker(which: keyof typeof OURS): Worker {
  return new Worker(policy.createScriptURL(OURS[which]), { type: "module" });
}
