/**
 * Every screen has an address after the #, a part that browsers never send. So
 * neither the server nor a proxy in between learns from it what someone opens.
 * An address holds ids and never a name or a word that someone wrote, because
 * the browser keeps it in its history.
 */
export type Screen =
  | { name: "start" }
  | { name: "begin"; scene: string }
  /** A story of one's own. With an id, that character is in it from the start. */
  | { name: "new"; having?: string }
  /** A chat from another program becomes a story. */
  | { name: "bring" }
  | { name: "play"; story: string }
  /** With an id, that entry of the story is open. */
  | { name: "write"; story: string; piece?: string }
  /** `from` is where its way back leads, if not to playing. With an id, that one of its maps is open. */
  | { name: "map"; story: string; from?: "write"; map?: string }
  /** The map that stories from this scene begin with. */
  | { name: "sceneMap"; scene: string; map?: string }
  /** Playing a story of one's own with others: inviting them, and who is in it. */
  | { name: "together"; story: string }
  /** Somebody else's story that this person asked to join, or was in. */
  | { name: "joined"; place: string }
  /** Playing it. With `map` its map lies over it. */
  | { name: "seat"; place: string; map?: true }
  /** What was changed in two places. */
  | { name: "changed" }
  /** Who belongs to whom: in a story, a scene, or around one person. With `middle`, that one stands there. */
  | { name: "mindmap"; of: string; middle?: string }
  | { name: "collection" }
  /** What was deleted and can still come back. */
  | { name: "trash" }
  /** Making a character in a few steps. */
  | { name: "somebody" }
  /** A character, a persona, a lorebook or a scene, changed outside of any story. */
  | { name: "change"; thing: string }
  /** What the user hopes for and does not want when they play this persona. */
  | { name: "likes"; persona: string }
  /** What the user enjoys in stories, whoever they play. */
  | { name: "taste" }
  /** What nobody in a story may open with any more. */
  | { name: "tired" }
  /** What the user wants in all their stories of a level. */
  | { name: "levels" }
  /** How it goes when people get close: in all stories of a level, and in one story. */
  | { name: "close"; level: "nsfw" | "edge" }
  | { name: "closeHere"; story: string }
  /** What waits for a yes or no: of this story, and of the user's taste. */
  | { name: "worth"; story?: string }
  | { name: "share"; what: Shareable; id: string }
  | { name: "library"; page: LibraryPage }
  | { name: "services" }
  /** The list, or one of the pages that it has itself. */
  | { name: "settings"; page?: SettingsPage }
  | { name: "security" }
  | { name: "missing" };

export type SettingsPage = "look" | "reading";

/** Where someone is in the public library. */
export type LibraryPage =
  | { at: "browse"; only?: "maps" }
  | { at: "item"; id: string }
  | { at: "creator"; id: string }
  | { at: "yours" }
  /** With an id, an update of that item. */
  | { at: "publish"; id?: string; map?: { story: string; map: string } };

export const address = {
  start: "#/",
  begin: (scene: string) => `#/begin/${scene}`,
  newStory: (having?: string) => (having ? `#/new/${having}` : "#/new"),
  bring: "#/bring",
  play: (story: string) => `#/story/${story}`,
  write: (story: string, piece?: string) => `#/story/${story}/write${piece ? `/${piece}` : ""}`,
  /** With the word "write" its way back leads there. With an id, that one of its maps is open. */
  map: (story: string, at?: string) => `#/story/${story}/map${at ? `/${at}` : ""}`,
  together: (story: string) => `#/story/${story}/together`,
  joined: (place: string) => `#/together/${place}`,
  seat: (place: string) => `#/together/${place}/play`,
  seatMap: (place: string) => `#/together/${place}/map`,
  changed: "#/changed",
  mindmap: (of: string, middle?: string) => `#/mind-map/${of}${middle ? `/${middle}` : ""}`,
  collection: "#/collection",
  trash: "#/collection/trash",
  somebody: "#/collection/new",
  change: (thing: string) => `#/collection/${thing}/change`,
  sceneMap: (scene: string, map?: string) => `#/collection/${scene}/map${map ? `/${map}` : ""}`,
  likes: (persona: string) => `#/collection/${persona}/likes`,
  share: (what: Shareable, id: string) => `#/share/${what}/${id}`,
  library: "#/library",
  libraryMaps: "#/library/maps",
  libraryItem: (item: string) => `#/library/item/${item}`,
  libraryCreator: (creator: string) => `#/library/by/${creator}`,
  libraryYours: "#/library/yours",
  libraryPublish: (item?: string) => `#/library/publish${item ? `/${item}` : ""}`,
  libraryPublishMap: (story: string, map: string) => `#/library/publish/${story}/${map}`,
  services: "#/services",
  settings: "#/settings",
  look: "#/settings/look",
  reading: "#/settings/reading",
  taste: "#/settings/taste",
  tired: "#/settings/tired",
  levels: "#/settings/levels",
  nsfw: "#/settings/nsfw",
  edge: "#/settings/edge",
  close: (story: string) => `#/story/${story}/close`,
  worth: (story?: string) => (story ? `#/story/${story}/worth` : "#/worth"),
  security: "#/settings/security",
} as const;

/** What can be shared with one person. */
const shareable = ["character", "lorebook", "story"] as const;
export type Shareable = (typeof shareable)[number];

const ID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

export function screenAt(hash: string): Screen {
  if (hash === "" || hash === "#" || hash === address.start) return { name: "start" };
  if (hash === address.newStory()) return { name: "new" };
  if (hash === address.bring) return { name: "bring" };
  if (hash === address.changed) return { name: "changed" };
  if (hash === address.collection) return { name: "collection" };
  if (hash === address.trash) return { name: "trash" };
  if (hash === address.somebody) return { name: "somebody" };
  if (hash === address.services) return { name: "services" };
  if (hash === address.settings) return { name: "settings" };
  if (hash === address.look) return { name: "settings", page: "look" };
  if (hash === address.reading) return { name: "settings", page: "reading" };
  if (hash === address.worth()) return { name: "worth" };
  if (hash === address.taste) return { name: "taste" };
  if (hash === address.tired) return { name: "tired" };
  if (hash === address.levels) return { name: "levels" };
  if (hash === address.nsfw) return { name: "close", level: "nsfw" };
  if (hash === address.edge) return { name: "close", level: "edge" };
  if (hash === address.security) return { name: "security" };
  const inLibrary = libraryAt(hash);
  if (inLibrary) return { name: "library", page: inLibrary };
  const [start, kind, id, page, ...more] = hash.split("/");
  const what = shareable.find((one) => one === id);
  if (start === "#" && kind === "share" && what && page && ID.test(page) && more.length === 0) {
    return { name: "share", what, id: page };
  }
  const [piece] = more;
  if (start === "#" && kind === "mind-map" && id && ID.test(id) && !more.length) {
    if (page === undefined) return { name: "mindmap", of: id };
    if (ID.test(page)) return { name: "mindmap", of: id, middle: page };
  }
  if (start === "#" && kind === "story" && page === "write" && id && ID.test(id)) {
    if (piece && ID.test(piece) && more.length === 1) return { name: "write", story: id, piece };
  }
  if (start === "#" && kind === "story" && page === "map" && id && ID.test(id)) {
    if (piece === "write" && more.length === 1) return { name: "map", story: id, from: piece };
    if (piece && ID.test(piece) && more.length === 1) return { name: "map", story: id, map: piece };
  }
  if (start === "#" && kind === "collection" && page === "map" && id && ID.test(id)) {
    if (!more.length) return { name: "sceneMap", scene: id };
    if (piece && ID.test(piece) && more.length === 1) return { name: "sceneMap", scene: id, map: piece };
  }
  if (start === "#" && id && ID.test(id) && more.length === 0) {
    if (kind === "begin" && page === undefined) return { name: "begin", scene: id };
    if (kind === "new" && page === undefined) return { name: "new", having: id };
    if (kind === "story" && page === undefined) return { name: "play", story: id };
    if (kind === "collection" && page === "change") return { name: "change", thing: id };
    if (kind === "collection" && page === "likes") return { name: "likes", persona: id };
    if (kind === "story" && page === "worth") return { name: "worth", story: id };
    if (kind === "story" && page === "close") return { name: "closeHere", story: id };
    if (kind === "story" && page === "write") return { name: "write", story: id };
    if (kind === "story" && page === "map") return { name: "map", story: id };
    if (kind === "story" && page === "together") return { name: "together", story: id };
    if (kind === "together" && page === undefined) return { name: "joined", place: id };
    if (kind === "together" && page === "play") return { name: "seat", place: id };
    if (kind === "together" && page === "map") return { name: "seat", place: id, map: true };
  }
  return { name: "missing" };
}

function libraryAt(hash: string): LibraryPage | undefined {
  if (hash === address.library) return { at: "browse" };
  if (hash === address.libraryMaps) return { at: "browse", only: "maps" };
  if (hash === address.libraryYours) return { at: "yours" };
  if (hash === address.libraryPublish()) return { at: "publish" };
  const [, , at, id, ...more] = hash.split("/");
  if (!hash.startsWith(`${address.library}/`) || !id || !ID.test(id)) return undefined;
  const [map, ...rest] = more;
  if (at === "publish" && map && ID.test(map) && !rest.length) return { at, map: { story: id, map } };
  if (more.length) return undefined;
  if (at === "item" || at === "publish") return { at, id };
  return at === "by" ? { at: "creator", id } : undefined;
}
