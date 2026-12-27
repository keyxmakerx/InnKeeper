import type { Target } from "./index";
import { isLocal, type OwnService } from "./service";

/** Assumed for a model that does not say how much it reads, in tokens: a program at home,
 * and a service on the internet. */
const AT_HOME = 8_192;
const ONLINE = 32_768;

/** Addresses inside a home network, and the names that machines have there. */
const HOME_ADDRESS =
  /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)[\d.]+$|^\[(f[cd][\da-f]|fe[89ab])[\da-f]:/;
const HOME_NAME = /^[^.:]+$|\.(local|lan|home|internal|home\.arpa)$/;

/** Whether a program at home answers there, on this computer or another. Only for guessing
 * how much it reads: `staysHere` says who could read along. */
function isAtHome({ base_url, through }: Pick<OwnService, "base_url" | "through">): boolean {
  if (through) return false;
  const host = (URL.parse(base_url)?.hostname ?? "").replace(/\.$/, "");
  return isLocal(base_url) || HOME_ADDRESS.test(host) || HOME_NAME.test(host);
}

type Reads = { target: Target; context_tokens: number | null };

/** How much a model reads. If the service does not say, `set`, the user's own number for this
 * model, goes before what is assumed. */
export function contextOf({ target, context_tokens }: Reads, set?: number | null): number {
  const isSmall = "own" in target ? isAtHome(target.own) : target.global.local;
  return context_tokens ?? set ?? (isSmall ? AT_HOME : ONLINE);
}
