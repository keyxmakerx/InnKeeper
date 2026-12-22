/**
 * Every screen has an address after the #, a part that browsers never send. So
 * neither the server nor a proxy in between learns from it what someone opens.
 * An address holds ids and never a name or a word that someone wrote, because
 * the browser keeps it in its history.
 */
export type Screen =
  | { name: "start" }
  | { name: "begin"; scene: string }
  | { name: "play"; story: string }
  | { name: "write"; story: string }
  /** What was changed in two places. */
  | { name: "changed" }
  | { name: "collection" }
  /** A character, a persona or a lorebook, changed outside of any story. */
  | { name: "change"; thing: string }
  | { name: "share"; what: Shareable; id: string }
  | { name: "services" }
  | { name: "settings" }
  | { name: "security" }
  | { name: "missing" };

export const address = {
  start: "#/",
  begin: (scene: string) => `#/begin/${scene}`,
  play: (story: string) => `#/story/${story}`,
  write: (story: string) => `#/story/${story}/write`,
  changed: "#/changed",
  collection: "#/collection",
  change: (thing: string) => `#/collection/${thing}/change`,
  share: (what: Shareable, id: string) => `#/share/${what}/${id}`,
  services: "#/services",
  settings: "#/settings",
  security: "#/settings/security",
} as const;

/** What can be shared with one person. */
const shareable = ["character", "lorebook", "story"] as const;
export type Shareable = (typeof shareable)[number];

const ID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

export function screenAt(hash: string): Screen {
  if (hash === "" || hash === "#" || hash === address.start) return { name: "start" };
  if (hash === address.changed) return { name: "changed" };
  if (hash === address.collection) return { name: "collection" };
  if (hash === address.services) return { name: "services" };
  if (hash === address.settings) return { name: "settings" };
  if (hash === address.security) return { name: "security" };
  const [start, kind, id, page, ...more] = hash.split("/");
  const what = shareable.find((one) => one === id);
  if (start === "#" && kind === "share" && what && page && ID.test(page) && more.length === 0) {
    return { name: "share", what, id: page };
  }
  if (start === "#" && id && ID.test(id) && more.length === 0) {
    if (kind === "begin" && page === undefined) return { name: "begin", scene: id };
    if (kind === "story" && page === undefined) return { name: "play", story: id };
    if (kind === "collection" && page === "change") return { name: "change", thing: id };
    if (kind === "story" && page === "write") return { name: "write", story: id };
  }
  return { name: "missing" };
}
