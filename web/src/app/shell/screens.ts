import type { Component } from "svelte";
import type { Account } from "../account";
import Services from "../ai/Services.svelte";
import Begin from "../chat/Begin.svelte";
import NewStory from "../chat/NewStory.svelte";
import Play from "../together/PlayOwn.svelte";
import LastStory from "../chat/LastStory.svelte";
import type { Data } from "../data";
import type { OpenVault } from "../vault";
import Change from "../characters/collection/ChangeAny.svelte";
import MindMap from "../characters/mindmap/MindMapPage.svelte";
import Collection from "../characters/collection/Collection.svelte";
import TrashPage from "../characters/trash/TrashPage.svelte";
import Somebody from "../characters/somebody/Somebody.svelte";
import Likes from "../characters/likes/Likes.svelte";
import HerePage from "../close/HerePage.svelte";
import MenuPage from "../close/MenuPage.svelte";
import LevelsPage from "../levels/LevelsPage.svelte";
import TastePage from "../taste/TastePage.svelte";
import TiredPage from "../tired/TiredPage.svelte";
import WorthPage from "../worth/WorthPage.svelte";
import MapOwn from "../together/MapOwn.svelte";
import Bring from "../files/Bring.svelte";
import Library from "../library/Library.svelte";
import Followed from "../share/Followed.svelte";
import Send from "../share/Send.svelte";
import type { LibraryPage, Shareable } from "./address";
import Invite from "../together/Invite.svelte";
import Invited from "../together/Invited.svelte";
import Joined from "../together/Joined.svelte";
import Seat from "../together/Seat.svelte";
import Examples from "../home/Examples.svelte";
import Write from "../characters/story/Write.svelte";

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
 *
 * A screen saves what is typed by itself, or its form calls `askBeforeLeaving`
 * from `unsent.svelte.ts`, so that a link elsewhere does not lose it unasked.
 */
interface Screens {
  /** On a phone, the way back to the story played last. Shows nothing without one. */
  last?: Component<Inside>;
  /** Stories that are ready to play, on the start page. */
  examples: Component<Inside>;
  /** Before the first message: who the person plays, and which opening. */
  begin?: Component<Inside & { scene: string }>;
  /** Begins a story of the person's own, from no scene. */
  new?: Component<Inside & { having?: string }>;
  /** Makes a story of a chat from another program. */
  bring?: Component<Inside>;
  /** Playing a story. Fills the window and has its own way back. `under` while the
   * page of its map lies over it. */
  play?: Component<Inside & { story: string; under?: boolean }>;
  /** The page where a story is written. */
  write?: Component<Inside & { story: string; piece?: string }>;
  /** Where the places of a story lie, or of the scene that `story` is then the id of.
   * Fills the window and has its own way back. */
  map?: Component<Inside & { story: string; isScene?: boolean; from?: "write"; map?: string | undefined }>;
  /** Who belongs to whom. Fills the window and has its own way back. */
  mindmap?: Component<Inside & { of: string; middle?: string; playing?: boolean }>;
  /** Every character, lorebook and scene of the person's own. */
  collection?: Component<Inside>;
  /** What was deleted and can still come back. */
  trash?: Component<Inside>;
  /** Changes a character, a persona, a lorebook or a scene outside of any story. */
  change?: Component<Inside & { thing: string }>;
  /** Makes a character in a few steps. */
  somebody?: Component<Inside>;
  /** What the user hopes for and does not want when they play a persona. */
  likes?: Component<Inside & { persona: string }>;
  /** What the user enjoys in stories, whoever they play. */
  taste?: Component<Inside>;
  /** What nobody in a story may open with any more. */
  tired?: Component<Inside>;
  /** What the user wants in all their stories of a level. */
  levels?: Component<Inside>;
  /** How it goes when people get close, in all stories of a level. */
  close?: Component<Inside & { level: "nsfw" | "edge" }>;
  /** What differs of that in one story. */
  closeHere?: Component<Inside & { story: string }>;
  /** What waits for a yes or no. */
  worth?: Component<Inside & { story?: string }>;
  /** Shares one thing with one person. */
  share?: Component<Inside & { what: Shareable; id: string }>;
  /** In place of any screen, while `isFollowed` says that a private link was opened. */
  followed?: Component<Inside>;
  /** Plays a story of the person's own with others. */
  together?: Component<Inside & { story: string }>;
  /** In place of any screen, after a link to join was opened. */
  invited?: Component<Inside>;
  /** A story of somebody else's: waiting to be let in, and what is left at the end. */
  joined?: Component<Inside & { place: string }>;
  /** Playing one of those. Fills the window. */
  seat?: Component<Inside & { place: string; map?: boolean }>;
  /** What people on this server publish for each other. */
  library?: Component<Inside & { page: LibraryPage }>;
  /** The person's own AI services. */
  services?: Component<Inside>;
}

export const screens: Screens = {
  last: LastStory,
  examples: Examples,
  begin: Begin,
  new: NewStory,
  bring: Bring,
  play: Play,
  write: Write,
  change: Change,
  somebody: Somebody,
  likes: Likes,
  taste: TastePage,
  tired: TiredPage,
  levels: LevelsPage,
  close: MenuPage,
  closeHere: HerePage,
  worth: WorthPage,
  collection: Collection,
  trash: TrashPage,
  followed: Followed,
  library: Library,
  map: MapOwn,
  mindmap: MindMap,
  services: Services,
  share: Send,
  together: Invite,
  invited: Invited,
  joined: Joined,
  seat: Seat,
};
