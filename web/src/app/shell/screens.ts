import type { Component } from "svelte";
import type { Account } from "../account";
import Services from "../ai/Services.svelte";
import Begin from "../chat/Begin.svelte";
import Play from "../chat/Play.svelte";
import Stories from "../chat/Stories.svelte";
import type { Data } from "../data";
import type { OpenVault } from "../vault";
import Change from "../characters/collection/Change.svelte";
import Collection from "../characters/collection/Collection.svelte";
import Likes from "../characters/likes/Likes.svelte";
import Bring from "../files/Bring.svelte";
import Map from "../map/Map.svelte";
import Library from "../library/Library.svelte";
import Followed from "../share/Followed.svelte";
import Send from "../share/Send.svelte";
import type { LibraryPage, Shareable } from "./address";
import Write from "../characters/story/Write.svelte";
import Examples from "./Examples.svelte";

/** What every screen gets. It is on the page only while the vault is open. */
export interface Inside {
  account: Account;
  vault: OpenVault;
  /** The one open store. The shell starts and closes it. */
  data: Data;
}

/**
 * The screens that other folders build. Each adds itself here with one line.
 * What is missing is left out of the app: no link leads to it.
 */
interface Screens {
  /** Own stories, on the start page. Shows nothing while there are none. */
  stories?: Component<Inside>;
  /** Stories to try, on the start page. Left out until there is a `begin`. */
  examples?: Component<Inside>;
  /** Before the first message: who the person plays, and which opening. */
  begin?: Component<Inside & { scene: string }>;
  /** Makes a story of a chat from another program. */
  bring?: Component<Inside>;
  /** Playing a story. Fills the window and has its own way back. */
  play?: Component<Inside & { story: string }>;
  /** The page where a story is written. */
  write?: Component<Inside & { story: string; piece?: string }>;
  /** Where the places of a story lie. Fills the window and has its own way back. */
  map?: Component<Inside & { story: string }>;
  /** Every character, lorebook and scene of the person's own. */
  collection?: Component<Inside>;
  /** Changes a character, a persona or a lorebook outside of any story. */
  change?: Component<Inside & { thing: string }>;
  /** What the user hopes for and does not want when they play a persona. */
  likes?: Component<Inside & { persona: string }>;
  /** Shares one thing with one person. */
  share?: Component<Inside & { what: Shareable; id: string }>;
  /** In place of any screen, while `isFollowed` says that a private link was opened. */
  followed?: Component<Inside>;
  /** What people on this server publish for each other. */
  library?: Component<Inside & { page: LibraryPage }>;
  /** The person's own AI services. */
  services?: Component<Inside>;
}

export const screens: Screens = {
  stories: Stories,
  examples: Examples,
  begin: Begin,
  bring: Bring,
  play: Play,
  write: Write,
  change: Change,
  likes: Likes,
  collection: Collection,
  followed: Followed,
  library: Library,
  map: Map,
  services: Services,
  share: Send,
};
