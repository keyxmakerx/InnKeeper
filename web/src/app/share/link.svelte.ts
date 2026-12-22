import { takeShareFromAddress } from "../vault";

/**
 * A private link that somebody followed, until it is opened or put aside. Only
 * in memory: nothing on this device may keep the secret outside of the vault.
 */
export const followed = $state<{ secret: string | undefined; broken: boolean }>({
  secret: undefined,
  broken: false,
});

function look(): void {
  // Some programs write the = of a link in another way.
  if (/^#share%3d/i.test(location.hash)) {
    history.replaceState(null, "", location.href.replace(/#share%3d/i, "#share="));
  }
  if (!location.hash.startsWith("#share=")) return;
  followed.secret = takeShareFromAddress();
  followed.broken = !followed.secret;
}

/** Call it before anything else on the page runs. */
export function watchForLinks(): void {
  look();
  // Before the shell hears of it, which would look for a screen of that name.
  addEventListener("hashchange", look, { capture: true });
}
