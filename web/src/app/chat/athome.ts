import { isLocal } from "../ai";
import type { Choice } from "../ai/mine.svelte";

/** How long nothing must have been asked for before work beside the story begins
 * on such a computer. Tests make it shorter. */
export const quiet = { ms: 20_000 };

/**
 * Whether a model runs on somebody's own computer, at home or beside InnKeeper.
 * Such a program does one thing at a time, so a reply would have to wait for
 * whatever else it was asked.
 */
export function isAtHome({ target }: Choice): boolean {
  if ("global" in target) return target.global.local;
  // Its models run at Maple, which answers more than one at a time.
  if (target.own.through) return false;
  return isHomeAddress(target.own.base_url ?? "");
}

export function isHomeAddress(address: string): boolean {
  if (isLocal(address)) return true;
  const host = URL.parse(address)?.hostname ?? "";
  // A name without a dot is one of the home network, or of another container.
  return (
    /^(10|192\.168|172\.(1[6-9]|2\d|3[01])|169\.254|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.[\d.]+$/.test(host) ||
    /^\[f[cd]/.test(host) ||
    /\.(local|lan|home|internal|home\.arpa)$/.test(host) ||
    (host !== "" && !/[.:]/.test(host))
  );
}
