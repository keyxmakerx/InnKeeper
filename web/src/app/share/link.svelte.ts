import { takeShareFromAddress } from "../vault";

/**
 * A private link that somebody followed, until it is opened or put aside. Only
 * in memory: nothing on this device may keep the secret outside of the vault.
 */
export const followed = $state<{
  secret: string | undefined;
  broken: boolean;
  /** The record of a copy that was opened before, to look at it again. */
  kept: string | undefined;
}>({ secret: undefined, broken: false, kept: undefined });

export const isFollowed = (): boolean => !!followed.secret || !!followed.kept || followed.broken;

/** Who is or was signed in here since the link was followed. */
let owner: string | undefined;

/** Call it for whoever is signed in. A link followed by somebody else is not theirs. */
export function offerTo(user: string): void {
  if (!isFollowed()) return;
  if (owner !== undefined && owner !== user) return putAside();
  owner = user;
}

export function putAside(): void {
  owner = undefined;
  followed.secret = undefined;
  followed.kept = undefined;
  followed.broken = false;
}

function look(): void {
  // Some programs write the = of a link in another way.
  if (/^#share%3d/i.test(location.hash)) {
    history.replaceState(null, "", location.href.replace(/#share%3d/i, "#share="));
  }
  if (!location.hash.startsWith("#share=")) return;
  owner = undefined;
  followed.kept = undefined;
  followed.secret = takeShareFromAddress();
  followed.broken = !followed.secret;
}

/** Call it before anything else on the page runs. */
export function watchForLinks(): void {
  look();
  // Before the shell hears of it, which would look for a screen of that name.
  addEventListener("hashchange", look, { capture: true });
}
