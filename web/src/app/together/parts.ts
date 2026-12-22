/**
 * What several people in one story need from the other parts of the app: keys from
 * the vault, routes from the server, and from the engine what may leave whose
 * browser. Tests put pretend ones in their place.
 */
import type { AskToJoin } from "../../protocol/AskToJoin";
import type { JoinAsk } from "../../protocol/JoinAsk";
import type { JoinLinkInfo } from "../../protocol/JoinLinkInfo";
import type { LedgerChange } from "../../protocol/LedgerChange";
import type { LetIn } from "../../protocol/LetIn";
import type { NewJoinLink } from "../../protocol/NewJoinLink";
import type { NewTogetherKey } from "../../protocol/NewTogetherKey";
import type { Piece } from "../../protocol/Piece";
import type { PlayerKeys } from "../../protocol/PlayerKeys";
import type { PlayerList } from "../../protocol/PlayerList";
import type { Presence } from "../../protocol/Presence";
import type { Present } from "../../protocol/Present";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Speaker } from "../../protocol/Speaker";
import type { Stamp } from "../../protocol/Stamp";
import type { Stamps } from "../../protocol/Stamps";
import type { StartTogether } from "../../protocol/StartTogether";
import type { TogetherBatch } from "../../protocol/TogetherBatch";
import type { TogetherInfo } from "../../protocol/TogetherInfo";
import type { TogetherKind } from "../../protocol/TogetherKind";
import type { TogetherNews } from "../../protocol/TogetherNews";
import type { TogetherPage } from "../../protocol/TogetherPage";
import type { TogetherRecord } from "../../protocol/TogetherRecord";
import type { Data } from "../data";

export type Bytes = Uint8Array<ArrayBuffer>;

// Keys

export interface StoryKey {
  vault: string;
  key: string;
}

/** Goes into a person's own record. */
export interface PlayerSecrets {
  signing: string;
  receiving: string;
}

/** Somebody in a story, with the public halves of their keys. */
export interface Member {
  player: string;
  keys: PlayerKeys;
}

/** The keys of the person here, read once. */
export interface Me extends Member {
  signer: unknown;
}

/** Whose records count, and in which vaults. */
export interface Players {
  story: string;
  host: string;
  number: number;
  /** Stands for the list as it was signed. */
  hash: string;
  players: { id: string; keys: PlayerKeys; vaults: string[] }[];
  /** With the link that the chain of messages begins with there. The newest is last. */
  vaults: { id: string; start: string }[];
}

/** The newest list that a browser has trusted. It takes no older one. */
export type ListSeen = Pick<Players, "number" | "hash">;

/** What a record is bound to. */
export interface Place {
  story: string;
  id: string;
  kind: TogetherKind;
  version: number;
}

export interface Written {
  /** The number of the list of players that its author had. */
  list: number;
  /** The link before this message, or the newest one that its author knew. */
  chain: string;
  /** What the id was made from: the seed of a new record, or the value that came out
   * of the version before. None if the host removes what somebody else wrote. */
  from: { seed: string } | { value: string } | null;
  /** Undefined takes the record away. */
  content: Bytes | undefined;
}

export interface Opened {
  author: string;
  removed: boolean;
  content: Bytes;
  list: number;
  chain: string;
  /** What its id was made from. Its author needs it for the next version. */
  value: string | null;
}

/** The last word on a vault that is no longer used. */
export interface Closing {
  vault: string;
  /** Those who are no longer in the list of players and counted there. */
  former: Players["players"];
  /** Whether exactly this version was there when it was closed. One of several parts
   * knows only its own. */
  has(record: WireRecord): Promise<boolean>;
}

export interface Keys {
  newPlayer(): Promise<{ keys: PlayerKeys; secrets: PlayerSecrets }>;
  usePlayer(member: Member, secrets: PlayerSecrets): Promise<Me>;
  newStoryKey(): StoryKey;
  /** What the chain of messages begins with in a new story. */
  newStart(): string;
  /** The same seed always gives the same id, which nobody else can have. */
  ownId(story: string, keys: PlayerKeys, seed: string): Promise<string>;
  /** The vault that a record was locked for. */
  vaultOf(blob: Bytes): string;
  seal(key: StoryKey, place: Place, me: Me, written: Written): Promise<Bytes>;
  /** Throws a `VaultError`, also if whoever signed it may not write it. */
  open(key: StoryKey, place: Place, players: Players, blob: Bytes): Promise<Opened>;
  /** For one player and the host, in place of the story's key. */
  sealForTwo(place: Place, me: Me, readers: readonly Member[], content: Bytes): Promise<Bytes>;
  openForTwo(place: Place, me: Me, author: Member, blob: Bytes): Promise<Bytes>;
  nextLink(before: string, message: string): Promise<string>;
  closeVault(vault: string, records: readonly WireRecord[], former: Players["players"]): Promise<Bytes>;
  readClosing(content: Bytes): Closing;
  hand(keys: readonly StoryKey[], story: string, list: number, to: Member, host: Me): Promise<Bytes>;
  takeKeys(blob: Bytes, story: string, me: Me, host: Member): Promise<StoryKey[]>;
  sealPlayers(key: StoryKey, players: Omit<Players, "hash">, host: Me): Promise<Bytes>;
  /** Refuses a list that is older than `last`, or another one with its number. */
  openPlayers(
    keys: readonly StoryKey[],
    story: string,
    list: PlayerList,
    host: Member,
    last: ListSeen | null,
  ): Promise<Players>;
  /** `link` is everything after `#join=`. */
  sealInvite(story: string, host: Me, content: Bytes): Promise<{ link: string; findHash: string; blob: Bytes }>;
  find(link: string): Promise<string>;
  openInvite(link: string, blob: Bytes): Promise<{ story: string; host: Member; content: Bytes }>;
  sealAsk(link: string, story: string, host: Member, me: Me, content: Bytes): Promise<Bytes>;
  openAsk(link: string, story: string, host: Me, player: string, blob: Bytes): Promise<{ asker: Member; content: Bytes }>;
  /** Twelve letters that both sides compare. */
  code(link: string, story: string, host: Member, asker: Member, name: string): Promise<string>;
}

// The server

/** `place` never changes, also when the record does. */
export type WireRecord = TogetherRecord & { place: number };
/** `left` are those who left or were cut off since the host last made a key. For the
 * host only. */
export type Info = TogetherInfo & { left?: string[] };
/** `plays` is the window of the host that plays. For the host only. */
export type News = TogetherNews & { plays?: string | null };

/** Throws `ApiError`. The server is never given anybody's public keys. */
export interface Server {
  list(): Promise<Info[]>;
  start(story: Omit<StartTogether, "keys">): Promise<Info>;
  changes(story: string, since: number): Promise<TogetherPage & { records: WireRecord[] }>;
  /** `conflict`: a newer message is there, or another version of a record. */
  write(batch: TogetherBatch): Promise<WireRecord[]>;
  /** Ends when the signal says so, and throws if it breaks. */
  news(story: string, signal: AbortSignal, window?: string): AsyncIterable<News>;
  writing(story: string, writing: boolean): Promise<void>;
  /** Makes this window the one that plays, if none does or if `take` is set. */
  play(story: string, window: string, take: boolean): Promise<boolean>;
  newLink(link: NewJoinLink): Promise<JoinLinkInfo>;
  links(story: string): Promise<JoinLinkInfo[]>;
  stopLink(story: string, id: string): Promise<void>;
  openLink(find: string): Promise<string>;
  ask(ask: AskToJoin): Promise<void>;
  asks(story: string): Promise<JoinAsk[]>;
  refuse(story: string, player: string): Promise<void>;
  letIn(what: Omit<LetIn, "keys">): Promise<Info>;
  takeOut(story: string, player: string): Promise<void>;
  leave(story: string, forget: boolean): Promise<void>;
  newKey(what: NewTogetherKey): Promise<Info>;
  end(story: string): Promise<void>;
}

// What may leave

/** An AI service as the players see it. The host says so, and nobody can check it. */
export interface ServiceShown {
  id: string;
  name: string;
  /** Runs at the host's or on the server. */
  local: boolean;
}

/** What a person agrees to before anything of theirs is read by an AI. */
export interface Terms {
  services: ServiceShown[];
  explicit: boolean;
}

/** What somebody has said yes to: services by their ids here, and sexual content,
 * which includes that they are 18 or older. */
export interface Agreed {
  services: string[];
  explicit: boolean;
}

/** What an invite says. Nothing of the story itself. */
export interface Invitation extends Terms {
  name: string;
}

/** What the host says of the story to everybody. */
export interface TogetherStory extends Terms {
  name: string;
  sections: { title: string; text: string }[];
  /** What happened before others came. */
  so_far: string;
  narrator: boolean;
  stamps: Stamps;
  /** The host's own persona, by its id here. */
  persona: string | null;
  /** Services that the host would like to use, once everybody has said yes. */
  wanted: ServiceShown[];
  /** Whether everybody is asked again if there is sexual content. */
  wants_explicit: boolean;
  /** Messages by players that no longer belong to the story as it is told. */
  off: string[];
}

/** Somebody in the story, as everybody may see them. */
export interface TogetherCast {
  id: string;
  /** Whose persona it is. None for a character. */
  player: string | null;
  name: string;
  summary: string;
  age: number | null;
  accent: Piece["accent"];
  sections: { title: string; text: string }[];
  place: Presence;
}

/** What only the host's browser knows of a message. */
export interface TogetherNotes {
  present: Present;
  stamp: Stamp | null;
  ledger: LedgerChange[];
}

/** The notes of a message that somebody else than the host wrote. */
export type OpenNotes = TogetherNotes & { message: string };
/** Lines of the Ledger that only one player may know, with the message they belong to. */
export interface SecretNotes {
  message: string;
  ledger: LedgerChange[];
}

export type Aside = "everyone" | "narrator" | null;

/** A message of the host's browser. */
export type TogetherMessage =
  | { from: Speaker; name: string; text: string; aside: Aside; by_ai: boolean; notes: TogetherNotes }
  /** Hidden, or another version was picked. Only its place is left. */
  | "kept_back";

/** What a player sends, and nothing else. */
export interface PlayerMessage {
  text: string;
  aside: Aside;
}

/** For the host alone: whom a player brings, and what they have agreed to. */
export interface Brought {
  persona: Piece;
  agreed: Agreed;
}

/** Finds the id that somebody has in the shared story. */
export type NewIds = (own: string) => string | undefined;

export type StoryShown = Pick<TogetherStory, "name" | "sections" | "so_far" | "narrator" | "stamps" | "persona">;

export interface Rules {
  /** Everything about the story itself. */
  story(roleplay: SavedRoleplay, ids: NewIds, soFar: string): StoryShown;
  cast(piece: Piece, id: string, player: string | null, place: Presence): TogetherCast;
  /** Who of the cast has been met in these messages, as the host knows them. */
  met(roleplay: SavedRoleplay, branch: readonly SavedMessage[]): string[];
  /** What the host asks out of character, and the answer, stays with the host.
   * `isAnswerToOthers`: the last person who wrote before it was not the host. */
  message(message: SavedMessage, ids: NewIds, isAnswerToOthers: boolean): TogetherMessage;
  /** For everybody, and the secret lines of a persona for whoever plays it. */
  notes(message: SavedMessage, ids: NewIds): { open: TogetherNotes; secret: { persona: string; ledger: LedgerChange[] }[] };
  bring(persona: Piece, id: string, agreed: Agreed): Brought;
  /** These two throw if there is anything in it that should not be. */
  takeMessage(given: unknown): PlayerMessage;
  takeBrought(given: unknown, id: string): Brought;
  /** What a player's screen plays from. `readers` is empty. */
  viewStory(what: {
    id: string;
    story: TogetherStory;
    cast: readonly TogetherCast[];
    /** The player's own persona, which is `id` among the cast. */
    mine: { id: string; piece: Piece };
    newest: string | null;
  }): { roleplay: SavedRoleplay; pieces: Piece[] };
  viewMessage(what: {
    id: string;
    after: string | null;
    written: number;
    message: Exclude<TogetherMessage, "kept_back">;
    /** Secret lines for this player. */
    secret: readonly LedgerChange[];
  }): SavedMessage;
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

export interface Parts {
  keys: Keys;
  server: Server;
  rules: Rules;
}
