import type { Target } from "./index";
import { staysHere } from "./service";

/** Assumed for a model that does not say how much it reads, in tokens: a program at home,
 * and a service on the internet. */
const AT_HOME = 8_192;
const ONLINE = 32_768;

type Reads = { target: Target; context_tokens: number | null };

/** How much a model reads. If the service does not say, `set`, the user's own number for this
 * model, goes before what is assumed. */
export function contextOf({ target, context_tokens }: Reads, set?: number | null): number {
  const isAtHome = "own" in target ? staysHere(target.own) : target.global.local;
  return context_tokens ?? set ?? (isAtHome ? AT_HOME : ONLINE);
}
