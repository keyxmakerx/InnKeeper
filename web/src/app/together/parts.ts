/**
 * What several people in one story need from the server, and what stands in the
 * records of a shared story beside the engine's own types.
 */
import type { AskToJoin } from "../../protocol/AskToJoin";
import type { JoinAsk } from "../../protocol/JoinAsk";
import type { JoinLinkInfo } from "../../protocol/JoinLinkInfo";
import type { LeaveTogether } from "../../protocol/LeaveTogether";
import type { LedgerChange } from "../../protocol/LedgerChange";
import type { LetIn } from "../../protocol/LetIn";
import type { ListenTogether } from "../../protocol/ListenTogether";
import type { NewJoinLink } from "../../protocol/NewJoinLink";
import type { NewTogetherKey } from "../../protocol/NewTogetherKey";
import type { NowDoing } from "../../protocol/NowDoing";
import type { PlayHere } from "../../protocol/PlayHere";
import type { ReportMessage } from "../../protocol/ReportMessage";
import type { PlayerMessage } from "../../protocol/PlayerMessage";
import type { StoryMap } from "../../protocol/StoryMap";
import type { StartTogether } from "../../protocol/StartTogether";
import type { StopJoinLink } from "../../protocol/StopJoinLink";
import type { TogetherBatch } from "../../protocol/TogetherBatch";
import type { TogetherCast } from "../../protocol/TogetherCast";
import type { TogetherInfo } from "../../protocol/TogetherInfo";
import type { TogetherList } from "../../protocol/TogetherList";
import type { TogetherMaps } from "../../protocol/TogetherMaps";
import type { TogetherMessage } from "../../protocol/TogetherMessage";
import type { TogetherNews } from "../../protocol/TogetherNews";
import type { TogetherNotes } from "../../protocol/TogetherNotes";
import type { TogetherPage } from "../../protocol/TogetherPage";
import type { TogetherPicture } from "../../protocol/TogetherPicture";
import type { TogetherPlace } from "../../protocol/TogetherPlace";
import type { TogetherPlayer } from "../../protocol/TogetherPlayer";
import type { TogetherQuery } from "../../protocol/TogetherQuery";
import type { TogetherStory } from "../../protocol/TogetherStory";
import type { Whereabouts } from "../../engine/types/Whereabouts";
import type { Data } from "../data";
import type { together } from "../vault";

/** The routes below `/api/together`. Throws `ApiError`. */
export interface Server {
  list(): Promise<TogetherList>;
  start(story: StartTogether): Promise<TogetherInfo>;
  changes(query: TogetherQuery): Promise<TogetherPage>;
  /** `conflict`: a newer message is there, or another version of a record.
   * `story_closed`: another key by now, none yet, or the end. */
  write(batch: TogetherBatch): Promise<void>;
  /** Ends when the signal says so, and throws if it breaks. */
  news(ask: ListenTogether, signal: AbortSignal): AsyncIterable<TogetherNews>;
  doing(what: NowDoing): Promise<void>;
  /** `conflict` if another tab plays. */
  play(here: PlayHere): Promise<void>;
  newLink(link: NewJoinLink): Promise<JoinLinkInfo>;
  links(story: string): Promise<JoinLinkInfo[]>;
  stopLink(link: StopJoinLink): Promise<void>;
  /** What it opens, in base64. */
  openLink(find: string): Promise<string>;
  ask(ask: AskToJoin): Promise<void>;
  asks(story: string): Promise<JoinAsk[]>;
  /** Also for whoever asked, to take it back. */
  refuse(who: TogetherPlayer): Promise<void>;
  letIn(what: LetIn): Promise<TogetherInfo>;
  newKey(what: NewTogetherKey): Promise<TogetherInfo>;
  takeOut(who: TogetherPlayer): Promise<void>;
  leave(what: LeaveTogether): Promise<void>;
  /** Deletes all that this person wrote, also for a while after they left. */
  erase(who: TogetherPlayer): Promise<void>;
  end(story: string): Promise<void>;
  /** For a record of one's own that is there. `conflict`: another one has this id. */
  putPicture(picture: TogetherPicture, record: string, blob: Uint8Array<ArrayBuffer>): Promise<void>;
  getPicture(picture: TogetherPicture): Promise<Uint8Array>;
  removePicture(picture: TogetherPicture): Promise<void>;
  /** `not_found`: the server did not take exactly this from anybody, or too long ago. */
  report(message: ReportMessage): Promise<void>;
}

// What stands in the records

/** A picture as a record names it, with the SHA-256 of its locked bytes. */
export interface Shown {
  id: string;
  hash: string;
  /** Of its own, if only one player and the host get the record. */
  key?: together.StoryKey;
}

export type Pictured<T extends { picture: string | null }> = Omit<T, "picture"> & { picture: Shown | null };

/** An AI service as the players see it. The host says so, and nobody can check it. */
export interface ServiceShown {
  /** Made for this story. */
  id: string;
  name: string;
  /** Runs at the host's or on the server. */
  local: boolean;
}

/** What a person says yes to: exactly these services under exactly these names, and
 * sexual content, which includes that they are 18 or older. */
export interface Agreed {
  services: ServiceShown[];
  explicit: boolean;
}

/** What an invite says. Nothing of the story itself. */
export interface Invitation extends Agreed {
  name: string;
  /** What the host calls themselves. */
  host: string;
}

/** The record `story`. */
export interface StoryRecord {
  story: Pictured<TogetherStory>;
  /** Those that read it now. */
  services: ServiceShown[];
  /** Those that the host would like to use, once everybody has said yes. */
  wanted: ServiceShown[];
  /** Whether everybody is asked again because of sexual content. */
  wants_explicit: boolean;
  /** Messages by players that no longer belong to the story as it is told. */
  off: string[];
}

/** Three other kinds of the record `story`, so that the server does not learn what they
 * are. None if nobody may have it any more. */
export interface MapsRecord {
  maps: TogetherMaps;
}
export interface MapRecord {
  map: StoryMap;
}
export interface PlaceRecord {
  place: Pictured<TogetherPlace>;
}
/** One more, which is there only while the host shows everyone. */
export interface WhereRecord {
  where: Whereabouts[];
}

/** The record of one's picture in it, and whatever else a record holds. */
export const heldBy = (content: unknown): unknown => {
  const { cast, story, place } = (content ?? {}) as Partial<CastRecord & StoryRecord & PlaceRecord>;
  return cast ?? story ?? place ?? content;
};

/** A record `cast`. None if the host no longer shows them. */
export interface CastRecord {
  cast: Pictured<TogetherCast>;
  /** Whose persona it is. None for a character. */
  player: string | null;
  /** What that person calls themselves in this story. */
  called: string | null;
}

/** A record `message` of the host's. None if it is hidden, or another version was
 * picked: then only its place is left. The server reads `text`, `name`, `written_by`
 * and `picture` of one that somebody reports, and nothing else. */
export type HostMessage = (Pictured<TogetherMessage> & { notes: TogetherNotes }) | null;

/** A record `message` of a player's. The name is their persona's, for a report. */
export type OthersMessage = PlayerMessage & { name: string };

/** A record `notes`, about a message by somebody else than the host. */
export interface NotesRecord {
  message: string;
  notes: TogetherNotes;
}

/** A record `ledger` for one player alone: lines that only they may know. Another kind of
 * it holds a [`MapRecord`], a [`PlaceRecord`] or a [`WhereRecord`]: what they have read of
 * the maps under an older key, which whoever came later must not get. */
export interface SecretRecord {
  message: string;
  ledger: LedgerChange[];
}

/** All that a story takes from the store it is played from. */
export type StoryStore = Pick<
  Data,
  | "problem"
  | "subscribe"
  | "get"
  | "list"
  | "fetchPage"
  | "sync"
  | "save"
  | "saveAll"
  | "remove"
  | "conflicts"
  | "savePicture"
  | "loadPicture"
  | "removePicture"
  | "keepPictures"
>;
