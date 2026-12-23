import { openBox, sealBox } from "./box";
import { type Bytes, fromBase64, randomBytes, toBase64 } from "./bytes";
import { VaultError } from "./error";
import type { StoryKey } from "./join";
import {
  arePlayers,
  exactBytes,
  hash,
  idBytes,
  idFrom,
  isHash,
  isId,
  isNumber,
  isText,
  join,
  type Me,
  NOTHING,
  numberBytes,
  type Player,
  plainPlayer,
  PURPOSE,
  type Purpose,
  publicBytes,
  readJson,
  readNumber,
  same,
  samePlayer,
  sha256,
  signedBody,
  text,
  verify,
} from "./signed";
import { type OpenVault, openOldVault } from "./vault";

/**
 * A story with several people: its records, its list of players, the chain that shows
 * when something is missing, and the end of a key. Nothing here sends or stores
 * anything. `docs/vault-format.md` has the layout and what it does not protect against.
 */

export * from "./join";
export { Me, newPlayer, type Player, type PlayerSecrets } from "./signed";

const CONTENT = 1;
const REMOVED = 2;
const HEAD_BYTES = 1 + 16 + 16 + 32 + 8;

/** For everybody in the story. The server gives out no others under its key. */
const FROM_PLAYERS = ["message", "wish"] as const;
const FROM_HOST = ["message", "story", "cast", "ledger", "notes"] as const;
/** For one player and the host. */
const ALONE_FROM_PLAYERS = ["persona", "yes"] as const;
const ALONE_FROM_HOST = ["ledger", "notes"] as const;

export type SharedKind = (typeof FROM_PLAYERS)[number] | (typeof FROM_HOST)[number];
export type AloneKind = (typeof ALONE_FROM_PLAYERS)[number] | (typeof ALONE_FROM_HOST)[number];

/** Opens the vault of a story. It stays in memory, and locks with one's own. */
export const openStory = ({ vault, key }: StoryKey, beside: OpenVault): Promise<OpenVault> =>
  openOldVault(vault, key, beside);

/** Whose records count in one vault: from the list of now, or from its closing. */
export interface Table {
  story: string;
  host: Player;
  players: readonly Player[];
  /** Number of the list of players. */
  number: number;
}

export interface RecordPlace {
  id: string;
  /** The version this write creates. */
  version: number;
}

/** An id that shows whose it is, with the random value that makes it so. */
export interface OwnId {
  id: string;
  /** Base64. */
  random: string;
}

export interface Read {
  /** Player id. */
  author: string;
  /** Final: after it no version of this id counts. */
  removed: boolean;
  /** For the author, to write the next version under the same id. */
  random: string;
  /** The link of the chain that the author had. Every version of a message keeps it. */
  link: string;
  /** Number of the author's list of players. */
  number: number;
  content: Bytes;
}

/** The same seed always gives the same id. Only oneself can work it out. */
export async function ownId(me: Me, seed?: string): Promise<OwnId> {
  const random = seed === undefined ? randomBytes(16) : await me.idFor(seed);
  return { id: await idOf(me.player, random), random: toBase64(random) };
}

const idOf = async ({ signing }: Player, random: Uint8Array): Promise<string> =>
  idFrom(await hash("id", publicBytes(signing), random));

interface Written {
  own: OwnId;
  version: number;
  link: string;
  number: number;
}

function recordBody(
  me: Me,
  what: typeof CONTENT | typeof REMOVED,
  random: Uint8Array,
  link: string,
  number: number,
  content: Uint8Array,
): Bytes {
  return join(
    Uint8Array.of(what),
    idBytes(me.player.player),
    random,
    exactBytes(link, 32),
    numberBytes(number),
    content,
  );
}

const recordContext = (
  story: string,
  vault: string | undefined,
  kind: string,
  { id, version }: RecordPlace,
  only: string | undefined,
) => [
  idBytes(story),
  vault === undefined ? NOTHING : idBytes(vault),
  idBytes(id),
  text(kind),
  numberBytes(version),
  only === undefined ? NOTHING : idBytes(only),
];

const recordPlace = (kind: string, { id, version }: RecordPlace) => ({
  collection: `together/${kind}` as const,
  id,
  parent: null,
  version,
});

/** Locks a record for everybody in the story. */
export async function sealRecord(
  shared: OpenVault,
  me: Me,
  story: string,
  kind: SharedKind,
  { own, version, link, number }: Written,
  content: Uint8Array,
): Promise<Bytes> {
  const place = { id: own.id, version };
  const body = recordBody(me, CONTENT, exactBytes(own.random, 16), link, number, content);
  const context = recordContext(story, shared.id, kind, place, undefined);
  return shared.seal(recordPlace(kind, place), await me.sign(PURPOSE.record, context, body));
}

/**
 * Takes a record away for good. `link` is the one that this message has in the chain.
 * The host may do it to everybody's, and leaves `random` out then.
 */
export async function sealRemoval(
  shared: OpenVault,
  me: Me,
  story: string,
  kind: SharedKind,
  { id, random, version, link, number }: RecordPlace & {
    random?: string;
    link: string;
    number: number;
  },
): Promise<Bytes> {
  const own = random === undefined ? new Uint8Array(16) : exactBytes(random, 16);
  const body = recordBody(me, REMOVED, own, link, number, NOTHING);
  const context = recordContext(story, shared.id, kind, { id, version }, undefined);
  const content = await me.sign(PURPOSE.record, context, body);
  return shared.seal(recordPlace(kind, { id, version }), content);
}

/**
 * Throws `damaged` unless somebody in the story who may write this signed it for
 * exactly this place, and a `NewerList` if it names a newer list of players.
 */
export async function openRecord(
  shared: OpenVault,
  table: Table,
  kind: SharedKind,
  place: RecordPlace,
  blob: Uint8Array,
): Promise<Read> {
  const content = await shared.open(recordPlace(kind, place), blob);
  const context = recordContext(table.story, shared.id, kind, place, undefined);
  return readRecord(table, PURPOSE.record, context, place.id, content, (_, host) =>
    (host ? FROM_HOST : FROM_PLAYERS).some((one) => one === kind),
  );
}

/**
 * A record names a newer list of players than this browser has. Fetch the list and
 * try once more. If it does not come and the **host** says so, the server holds it
 * back: stop writing and tell the person. From anybody else, or from somebody
 * unknown, the record counts as one that cannot be read.
 */
export class NewerList extends VaultError {
  /** Player id, if somebody on the list that one has signed the record. */
  readonly author: string | undefined;

  constructor(author: string | undefined) {
    super("newer_list");
    this.author = author;
  }
}

async function readRecord(
  { host, players, number: newest }: Table,
  purpose: Purpose,
  context: readonly Uint8Array[],
  id: string,
  content: Uint8Array,
  may: (author: Player, host: boolean) => boolean,
): Promise<Read> {
  const body = signedBody(purpose, content);
  if (body.length < HEAD_BYTES) throw new VaultError("damaged");
  const what = body[0];
  const player = idFrom(body.subarray(1, 17));
  const random = body.slice(17, 33);
  const link = toBase64(body.subarray(33, 65));
  const number = readNumber(body, 65);
  const author = players.find((one) => one.player === player);
  // Checked first, so that the host's word can be told from anybody's nonsense.
  if (author) await verify(author.signing, purpose, context, content);
  if (number > newest) throw new NewerList(author?.player);
  if (!author) throw new VaultError("damaged");

  const isHost = samePlayer(author, host);
  const removed = what === REMOVED;
  const said = body.slice(HEAD_BYTES);
  if (removed ? said.length > 0 : what !== CONTENT) throw new VaultError("damaged");
  // The host may take away what others wrote, and never write in their name.
  if (!(removed && isHost)) {
    if ((await idOf(author, random)) !== id || !may(author, isHost)) {
      throw new VaultError("damaged");
    }
  }
  return { author: player, removed, random: toBase64(random), link, number, content: said };
}

/** Which of two readings of one id counts. "Removed" is final. */
export function counts<T extends { version: number; removed: boolean }>(one: T, other: T): T {
  if (one.removed !== other.removed) return one.removed ? one : other;
  return other.version > one.version ? other : one;
}

/** A picture, and the hash by which a record names it. */
export async function sealSharedPicture(
  shared: OpenVault,
  id: string,
  picture: Uint8Array,
): Promise<{ blob: Bytes; hash: string }> {
  const blob = await shared.seal(recordPlace("blob", { id, version: 1 }), picture);
  return { blob, hash: toBase64(await sha256(blob)) };
}

/** `named` is the hash in the record that shows the picture. */
export async function openSharedPicture(
  shared: OpenVault,
  id: string,
  named: string,
  blob: Uint8Array,
): Promise<Bytes> {
  if (toBase64(await sha256(blob)) !== named) throw new VaultError("damaged");
  return shared.open(recordPlace("blob", { id, version: 1 }), blob);
}

/** Opens one message for whoever gets a report, and nothing else. Base64. */
export const reportKey = (shared: OpenVault, place: RecordPlace, blob: Uint8Array): Promise<string> =>
  keyOf(shared, "message", place, blob);

/** The same for a picture that a reported message shows. `named` as in `openSharedPicture`. */
export async function reportPictureKey(
  shared: OpenVault,
  id: string,
  named: string,
  blob: Uint8Array,
): Promise<string> {
  if (toBase64(await sha256(blob)) !== named) throw new VaultError("damaged");
  return keyOf(shared, "blob", { id, version: 1 }, blob);
}

async function keyOf(
  shared: OpenVault,
  kind: "message" | "blob",
  place: RecordPlace,
  blob: Uint8Array,
): Promise<string> {
  const key = await shared.recordKey(recordPlace(kind, place), blob);
  const written = toBase64(key);
  key.fill(0);
  return written;
}

const alonePurpose = (kind: AloneKind): Purpose =>
  kind === "yes" ? PURPOSE.yes : PURPOSE.record;

/** Locks a record for one player and the host: one blob for each of the two. */
export async function sealAlone(
  me: Me,
  { story, host }: Table,
  player: Player,
  kind: AloneKind,
  { own, version, link, number }: Written,
  content: Uint8Array | "removed",
): Promise<{ player: Bytes; host: Bytes }> {
  const removed = content === "removed";
  const body = recordBody(
    me,
    removed ? REMOVED : CONTENT,
    exactBytes(own.random, 16),
    link,
    number,
    removed ? NOTHING : content,
  );
  const place = { id: own.id, version };
  const context = recordContext(story, undefined, kind, place, player.player);
  const signed = await me.sign(alonePurpose(kind), context, body);
  const to = (receiver: Player) =>
    sealBox(PURPOSE.record, story, receiver, async () => signed.slice());
  const [forPlayer, forHost] = await Promise.all([to(player), to(host)]);
  return { player: forPlayer, host: forHost };
}

/** `only` is the player's id. Boxes count only from somebody on the list of now. */
export async function openAlone(
  me: Me,
  table: Table,
  only: string,
  kind: AloneKind,
  place: RecordPlace,
  blob: Uint8Array,
): Promise<Read> {
  const { content } = await openBox(PURPOSE.record, table.story, me, blob);
  const context = recordContext(table.story, undefined, kind, place, only);
  const read = await readRecord(
    table,
    alonePurpose(kind),
    context,
    place.id,
    content,
    ({ player }, host) =>
      host
        ? ALONE_FROM_HOST.some((one) => one === kind)
        : player === only && ALONE_FROM_PLAYERS.some((one) => one === kind),
  );
  if (read.author !== only && read.author !== table.host.player) throw new VaultError("damaged");
  return read;
}

/** Before the first message of a vault. */
export const firstLink = async (story: string, vault: string): Promise<string> =>
  toBase64(await hash("start", idBytes(story), idBytes(vault)));

/** Before the first record that `author` writes for `only` and the host. */
export const firstLinkAlone = async (
  story: string,
  only: string,
  author: string,
): Promise<string> =>
  toBase64(await hash("start", idBytes(story), idBytes(only), idBytes(author)));

/** After the message `id`. */
export const nextLink = async (link: string, id: string): Promise<string> =>
  toBase64(await hash("next", exactBytes(link, 32), idBytes(id)));

/** A message in its place. `link` is missing if it does not open. */
export interface InOrder {
  id: string;
  link?: string;
}

export interface Followed {
  /**
   * For the next message that one writes, and for a closing. Always one's own reckoning
   * from all ids in their order, never what others name. Otherwise two false messages
   * could hide a third from somebody for good.
   */
  link: string;
  /** Something is missing right before these. */
  gaps: string[];
  /** These name a wrong place, and everything around them fits. */
  odd: string[];
  /** Something is missing at the end. Only a closing can say so. */
  cut: boolean;
}

/**
 * Follows the chain through all messages in the order of their places, also removed
 * ones and those that do not open. `end` is the last link, if a closing names it.
 */
export async function followChain(
  start: string,
  messages: readonly InOrder[],
  end?: string,
): Promise<Followed> {
  const gaps: string[] = [];
  const odd: string[] = [];
  let link = start;
  // One that does not fit is either wrong itself or has a gap before it. The next one
  // that opens tells which.
  let doubt: { id: string; other: string } | undefined;
  // The chain of those who have what is missing here. It only keeps one gap from being
  // marked again at every message after it.
  let theirs: string | undefined;
  const fits = (named: string): boolean => {
    if (named === link || named === theirs) {
      if (doubt) odd.push(doubt.id);
    } else if (doubt) {
      gaps.push(doubt.id);
      theirs = doubt.other;
      if (named !== theirs) return false;
    } else {
      return false;
    }
    doubt = undefined;
    return true;
  };
  for (const { id, link: named } of messages) {
    if (named !== undefined && !fits(named)) doubt = { id, other: named };
    link = await nextLink(link, id);
    if (theirs !== undefined) theirs = await nextLink(theirs, id);
    if (doubt) doubt.other = await nextLink(doubt.other, id);
  }
  const cut = end !== undefined && !fits(end);
  if (end === undefined && doubt) gaps.push(doubt.id);
  return { link, gaps, odd, cut };
}

/** What the host signs about who plays, with which AI service. */
export interface PlayerList {
  number: number;
  /** Hash of the closing of the vault before this one. */
  closing: string | null;
  /** Player id. */
  host: string;
  /** The AI service that reads the story, in the words that the players agree to. */
  service: string;
  /** Whether the story holds sexual content. */
  holds: boolean;
  players: readonly Player[];
}

/** What a browser keeps of the newest list it has seen, here and in its own record. */
export interface SeenList {
  number: number;
  hash: string;
}

/** Always higher than the one before, also after a restored backup. */
export const nextNumber = (last: number, now: number = Date.now()): number =>
  Math.max(last + 1, now);

const listPlace = (vault: string) => recordPlace("players", { id: vault, version: 1 });

export async function sealPlayers(
  shared: OpenVault,
  me: Me,
  story: string,
  { number, closing, service, holds, players }: Omit<PlayerList, "host">,
): Promise<{ blob: Bytes; seen: SeenList }> {
  const list: PlayerList = {
    number,
    closing,
    host: me.player.player,
    service,
    holds,
    players: players.map(plainPlayer),
  };
  const body = text(JSON.stringify(list));
  // What it refuses to read it must not write.
  readList(body, me.player);
  const context = [idBytes(story), idBytes(shared.id)];
  const content = await me.sign(PURPOSE.players, context, body);
  const blob = await shared.seal(listPlace(shared.id), content);
  return { blob, seen: { number, hash: toBase64(await hash("list", body)) } };
}

/**
 * `host` is the one that this browser already trusts, `last` what it has seen.
 * Throws `old_list` or `two_lists` if the server serves something else.
 */
export async function openPlayers(
  shared: OpenVault,
  story: string,
  host: Player,
  blob: Uint8Array,
  last?: SeenList,
): Promise<{ list: PlayerList; table: Table; seen: SeenList }> {
  const content = await shared.open(listPlace(shared.id), blob);
  const context = [idBytes(story), idBytes(shared.id)];
  await verify(host.signing, PURPOSE.players, context, content);
  const body = signedBody(PURPOSE.players, content);
  const list = readList(body, host);
  const seen = { number: list.number, hash: toBase64(await hash("list", body)) };
  if (last) {
    if (seen.number < last.number) throw new VaultError("old_list");
    if (seen.number === last.number && seen.hash !== last.hash) throw new VaultError("two_lists");
  }
  const { players, number } = list;
  return { list, table: { story, host: plainPlayer(host), players, number }, seen };
}

function readList(body: Uint8Array, host: Player): PlayerList {
  const list = readJson(body, {
    number: isNumber,
    closing: (value) => value === null || isHash(value),
    host: isId,
    service: isText,
    holds: (value) => typeof value === "boolean",
    players: arePlayers,
  }) as unknown as PlayerList;
  if (list.host !== host.player || !list.players.some((one) => samePlayer(one, host))) {
    throw new VaultError("damaged");
  }
  return list;
}

/** What a player says yes to, with the number of the list they had. */
export type Agreed = Pick<PlayerList, "number" | "service" | "holds">;

/** The content of a `yes`. */
export const yesTo = ({ number, service, holds }: Agreed): Bytes =>
  text(JSON.stringify({ number, service, holds }));

/**
 * `since` is the number of the list that was in use when the host asked. The host keeps
 * it. A yes from before that, or to another service or statement, is none. It stays
 * good when the list changes only because somebody came or left.
 */
export function saysYesTo(
  content: Uint8Array,
  { since, service, holds }: Omit<Agreed, "number"> & { since: number },
): boolean {
  const said = readJson(content, {
    number: isNumber,
    service: isText,
    holds: (value) => typeof value === "boolean",
  });
  return (
    (said.number as number) >= since && said.service === service && said.holds === holds
  );
}

/** How a vault ended. After it only what stands here counts, and removals. */
export interface Closing {
  vault: string;
  table: Table;
  /** The last link of the chain. */
  link: string;
  /** Hash of the closing of the vault before, for whoever has that key too. */
  before: string | null;
  /** Whether this exact record was there at the end, or is a removal. */
  holds(place: RecordPlace, blob: Uint8Array, read: Read): Promise<boolean>;
  /** Ids that were there at the end and are not among these: something is held back. */
  missing(ids: Iterable<string>): string[];
}

interface ClosingPart {
  vault: string;
  number: number;
  link: string;
  before: string | null;
  players: Player[];
  part: number;
  parts: number;
  records: string;
}

/** A part of a closing, as the server keeps it. */
export interface SealedClosing {
  id: string;
  blob: Bytes;
}

const ENTRY_BYTES = 16 + 4 + 32;
const ENTRIES = 8000;

const closingHash = async (parts: readonly Uint8Array[]): Promise<string> =>
  toBase64(await hash("closing", ...(await Promise.all(parts.map((part) => sha256(part))))));

/**
 * Ends the vault `shared`, before the host makes the next list. `records` is everything
 * that the host has and that counts, removed ones too. `hash` goes into the next list.
 */
export async function closeVault(
  shared: OpenVault,
  me: Me,
  { story, players, number }: Table,
  link: string,
  before: string | null,
  records: readonly (RecordPlace & { blob: Uint8Array })[],
  entries = ENTRIES,
): Promise<{ parts: SealedClosing[]; hash: string }> {
  const listed = await Promise.all(
    records.map(async ({ id, version, blob }) =>
      join(idBytes(id), versionBytes(version), await sha256(blob)),
    ),
  );
  const count = Math.max(1, Math.ceil(listed.length / entries));
  const parts: SealedClosing[] = [];
  for (let part = 0; part < count; part += 1) {
    const said: ClosingPart = {
      vault: shared.id,
      number,
      link,
      before,
      players: players.map(plainPlayer),
      part,
      parts: count,
      records: toBase64(join(...listed.slice(part * entries, (part + 1) * entries))),
    };
    const own = await ownId(me);
    const place = { id: own.id, version: 1 };
    const random = exactBytes(own.random, 16);
    const body = recordBody(me, CONTENT, random, link, number, text(JSON.stringify(said)));
    const context = recordContext(story, shared.id, "closing", place, undefined);
    const content = await me.sign(PURPOSE.closing, context, body);
    parts.push({ id: own.id, blob: await shared.seal(recordPlace("closing", place), content) });
  }
  return { parts, hash: await closingHash(parts.map(({ blob }) => blob)) };
}

/**
 * `named` is the hash from the list of players, or from the closing after this one.
 * Throws `damaged` if the parts are not exactly those: then show nothing of this vault.
 */
export async function openClosing(
  shared: OpenVault,
  story: string,
  host: Player,
  named: string,
  parts: readonly SealedClosing[],
): Promise<Closing> {
  if ((await closingHash(parts.map(({ blob }) => blob))) !== named) throw new VaultError("damaged");
  const listed = new Map<string, Bytes>();
  let first: ClosingPart | undefined;
  for (const [at, { id, blob }] of parts.entries()) {
    const place = { id, version: 1 };
    const content = await shared.open(recordPlace("closing", place), blob);
    const context = recordContext(story, shared.id, "closing", place, undefined);
    const trusted = { story, host, players: [host], number: Number.MAX_SAFE_INTEGER };
    const read = await readRecord(trusted, PURPOSE.closing, context, id, content, () => true);
    const said = readJson(read.content, {
      vault: (value) => value === shared.id,
      number: isNumber,
      link: isHash,
      before: (value) => value === null || isHash(value),
      players: arePlayers,
      part: (value) => value === at,
      parts: (value) => value === parts.length,
      records: isText,
    }) as unknown as ClosingPart;
    first ??= said;
    let bytes: Bytes;
    try {
      bytes = fromBase64(said.records);
    } catch {
      throw new VaultError("damaged");
    }
    if (bytes.length % ENTRY_BYTES !== 0) throw new VaultError("damaged");
    for (let from = 0; from < bytes.length; from += ENTRY_BYTES) {
      const entry = bytes.slice(from, from + ENTRY_BYTES);
      listed.set(idFrom(entry), entry);
    }
  }
  if (!first?.players.some((one) => samePlayer(one, host))) throw new VaultError("damaged");
  const { players, number, link, before } = first;
  return {
    vault: shared.id,
    table: { story, host: plainPlayer(host), players, number },
    link,
    before,
    async holds({ id, version }, blob, read) {
      if (read.removed) return true;
      const entry = listed.get(id);
      return (
        entry !== undefined &&
        same(entry, join(idBytes(id), versionBytes(version), await sha256(blob)))
      );
    },
    missing(ids) {
      const here = new Set(ids);
      return [...listed.keys()].filter((id) => !here.has(id));
    },
  };
}

function versionBytes(version: number): Bytes {
  if (!Number.isInteger(version) || version < 1 || version > 0xffff_ffff) {
    throw new RangeError("A record version is a whole number from 1");
  }
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, version);
  return bytes;
}
