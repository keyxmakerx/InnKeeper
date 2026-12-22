import { takeJoinFromAddress } from "../vault/together";

/**
 * A link to join that somebody followed, until they have asked or put it aside. Only
 * in memory, like a private link: nothing outside of the vault may keep it.
 */
export const invited = $state<{ link: string | undefined; broken: boolean }>({ link: undefined, broken: false });

export const isInvited = (): boolean => invited.link !== undefined || invited.broken;

/** Who is or was signed in here since the link was followed. */
let owner: string | undefined;

/** Call it for whoever is signed in. A link followed by somebody else is not theirs. */
export function offerInvite(user: string): void {
  if (!isInvited()) return;
  if (owner !== undefined && owner !== user) return putInviteAside();
  owner = user;
}

export function putInviteAside(): void {
  owner = undefined;
  Object.assign(invited, { link: undefined, broken: false });
}

function look(): void {
  // Some programs write the = of a link in another way.
  if (/^#join%3d/i.test(location.hash)) {
    history.replaceState(null, "", location.href.replace(/#join%3d/i, "#join="));
  }
  if (!location.hash.startsWith("#join=")) return;
  owner = undefined;
  invited.link = takeJoinFromAddress();
  invited.broken = !invited.link;
}

/** Call it before anything else on the page runs. */
export function watchForInvites(): void {
  look();
  // Before the shell hears of it, which would look for a screen of that name.
  addEventListener("hashchange", look, { capture: true });
}
