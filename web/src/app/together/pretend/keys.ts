import { createHash } from "node:crypto";
import { fromBase64, toBase64, VaultError } from "../../vault";
import type { Bytes, Keys, ListSeen, Me, Member, Place, Players, PlayerSecrets, StoryKey, WireRecord } from "../parts";

/**
 * Stands in for the vault's part in tests. Nothing here is secret or signed: a
 * box is text that names the key it needs, and a public key is the hash of the
 * private one. It refuses what the real one refuses.
 */
const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("base64");
const write = (value: unknown): Bytes => new TextEncoder().encode(JSON.stringify(value));
const text = (bytes: Bytes) => new TextDecoder().decode(bytes);
const idFrom = (...parts: unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");
const valueOf = (seed: string) => hash("seed", seed);
const damaged = () => new VaultError("damaged");

function read<T>(bytes: Bytes): T {
  try {
    return JSON.parse(text(bytes)) as T;
  } catch {
    throw damaged();
  }
}

/** Private halves by their public ones, so that a signature can be checked. */
const privates = new Map<string, string>();
const sign = (secret: string, what: unknown) => hash(secret, what);
function check(key: string, what: unknown, signature: string): void {
  const secret = privates.get(key);
  if (secret === undefined || sign(secret, what) !== signature) throw damaged();
}

interface Box {
  /** What opens it. */
  needs: string;
  bound: unknown;
  body: string;
}
const lock = (needs: string, bound: unknown, body: unknown) => ({ needs: hash(needs), bound, body: JSON.stringify(body) }) satisfies Box;
function unlock<T>(box: Box, key: string, bound: unknown): T {
  if (box.needs !== hash(key) || JSON.stringify(box.bound) !== JSON.stringify(bound)) throw damaged();
  return JSON.parse(box.body) as T;
}
const forReader = (reader: Member, bound: unknown, body: unknown) => lock(privates.get(reader.keys.receiving)!, bound, body);

type Secrets = { secrets: PlayerSecrets };
const secretsOf = (me: Me) => (me.signer as Secrets).secrets;
const placeOf = ({ story, id, kind, version }: Place) => [story, id, kind, version];

interface Sealed {
  author: string;
  removed: boolean;
  value: string | null;
  list: number;
  chain: string;
  content: string;
}

const HOSTS = ["story", "cast", "ledger", "closing"];

/** The same in the vault's format. */
export const sealedHash = (blob: string) => hash("sealed", blob);

export const pretendKeys: Keys = {
  async newPlayer() {
    const [signing, receiving] = [crypto.randomUUID(), crypto.randomUUID()];
    const keys = { signing: hash("public", signing), receiving: hash("public", receiving) };
    privates.set(keys.signing, signing).set(keys.receiving, receiving);
    return { keys, secrets: { signing, receiving } };
  },
  async usePlayer(member, secrets) {
    return { ...member, signer: { secrets } satisfies Secrets };
  },
  newStoryKey: () => ({ vault: crypto.randomUUID(), key: crypto.randomUUID() }),
  newStart: () => hash(crypto.randomUUID()),
  ownId: async (story, keys, seed) => idFrom(story, keys.signing, valueOf(seed)),
  vaultOf: (blob) => read<{ vault: string }>(blob).vault,

  async seal({ vault, key }, place, me, { list, chain, from, content }) {
    const body: Sealed = {
      author: me.player,
      removed: content === undefined,
      value: from && ("seed" in from ? valueOf(from.seed) : from.value),
      list,
      chain,
      content: content ? text(content) : "",
    };
    const signature = sign(secretsOf(me).signing, [placeOf(place), vault, body]);
    return write({ vault, ...lock(key, placeOf(place), { body, signature }) });
  },
  async open({ vault, key }, place, players, blob) {
    const box = read<Box & { vault: string }>(blob);
    if (box.vault !== vault) throw new VaultError("other_vault");
    const { body, signature } = unlock<{ body: Sealed; signature: string }>(box, key, placeOf(place));
    const author = players.players.find(({ id, vaults }) => id === body.author && vaults.includes(vault));
    if (!author) throw damaged();
    check(author.keys.signing, [placeOf(place), vault, body], signature);
    const isHost = author.id === players.host;
    const owns = body.value !== null && idFrom(place.story, author.keys.signing, body.value) === place.id;
    if (!owns && !(isHost && body.removed)) throw damaged();
    if (!isHost && HOSTS.includes(place.kind)) throw damaged();
    const { removed, list, chain, value, content } = body;
    return { author: author.id, removed, list, chain, value, content: new TextEncoder().encode(content) };
  },
  async sealForTwo(place, me, readers, content) {
    const body = [placeOf(place), text(content)];
    const signature = sign(secretsOf(me).signing, body);
    return write(readers.map((reader) => forReader(reader, placeOf(place), { content: text(content), signature })));
  },
  async openForTwo(place, me, author, blob) {
    const mine = read<Box[]>(blob).find(({ needs }) => needs === hash(secretsOf(me).receiving));
    if (!mine) throw damaged();
    const { content, signature } = unlock<{ content: string; signature: string }>(mine, secretsOf(me).receiving, placeOf(place));
    check(author.keys.signing, [placeOf(place), content], signature);
    return new TextEncoder().encode(content);
  },
  nextLink: async (before, message) => hash("link", before, message),
  closeVault: async (vault, records, former) =>
    write({ vault, former, records: records.flatMap(({ id, version, blob }) => (blob ? [[id, version, sealedHash(blob)]] : [])) }),
  readClosing(content) {
    const { vault, former, records } = read<{ vault: string; former: Players["players"]; records: [string, number, string][] }>(content);
    const all = new Map(records.map(([id, version, seal]) => [id, `${version} ${seal}`]));
    return { vault, former, has: async ({ id, version, blob }: WireRecord) => blob !== null && all.get(id) === `${version} ${sealedHash(blob)}` };
  },

  async hand(keys, story, list, to, host) {
    const body = [story, list, keys, to.player, to.keys, host.player, host.keys];
    return write(forReader(to, story, { keys, list, signature: sign(secretsOf(host).signing, body) }));
  },
  async takeKeys(blob, story, me, host) {
    type Handed = { keys: StoryKey[]; list: number; signature: string };
    const { keys, list, signature } = unlock<Handed>(read<Box>(blob), secretsOf(me).receiving, story);
    check(host.keys.signing, [story, list, keys, me.player, me.keys, host.player, host.keys], signature);
    return keys;
  },
  async sealPlayers({ vault, key }, players, host) {
    const signature = sign(secretsOf(host).signing, players);
    return write({ vault, ...lock(key, "players", { players, signature }) });
  },
  async openPlayers(keys, story, { number, blob }, host, last) {
    const box = read<Box & { vault: string }>(fromBase64(blob));
    const key = keys.find(({ vault }) => vault === box.vault);
    if (!key) throw new VaultError("other_vault");
    type List = { players: Omit<Players, "hash">; signature: string };
    const { players, signature } = unlock<List>(box, key.key, "players");
    check(host.keys.signing, players, signature);
    const its = hash(players);
    if (players.number !== number || players.story !== story || players.host !== host.player || isOlder({ number, hash: its }, last)) {
      throw damaged();
    }
    return { ...players, hash: its };
  },

  async sealInvite(story, host, content) {
    const secret = crypto.randomUUID();
    const link = `${secret}.${hash("host", host.keys.signing).replace(/\W/g, "").slice(0, 16)}`;
    const body = { story, host: { player: host.player, keys: host.keys }, content: text(content) };
    const blob = write(lock(secret, "invite", { body, signature: sign(secretsOf(host).signing, body) }));
    return { link, findHash: findHash(await this.find(link)), blob };
  },
  find: async (link) => toBase64(new TextEncoder().encode(hash("find", link.split(".")[0]))),
  async openInvite(link, blob) {
    type Invite = { body: { story: string; host: Member; content: string }; signature: string };
    const [secret, print] = link.split(".");
    const { body, signature } = unlock<Invite>(read<Box>(blob), secret!, "invite");
    if (hash("host", body.host.keys.signing).replace(/\W/g, "").slice(0, 16) !== print) throw damaged();
    check(body.host.keys.signing, body, signature);
    return { ...body, content: new TextEncoder().encode(body.content) };
  },
  async sealAsk(link, story, host, me, content) {
    const body = { asker: { player: me.player, keys: me.keys }, content: text(content) };
    const signature = sign(secretsOf(me).signing, [body, link.split(".")[0], host.keys]);
    return write(forReader(host, [story, "ask"], { body, signature }));
  },
  async openAsk(link, story, host, player, blob) {
    type Ask = { body: { asker: Member; content: string }; signature: string };
    const { body, signature } = unlock<Ask>(read<Box>(blob), secretsOf(host).receiving, [story, "ask"]);
    check(body.asker.keys.signing, [body, link.split(".")[0], host.keys], signature);
    if (body.asker.player !== player) throw damaged();
    return { asker: body.asker, content: new TextEncoder().encode(body.content) };
  },
  async code(link, story, host, asker, name) {
    const letters = createHash("sha256")
      .update(JSON.stringify([link.split(".")[0], story, host.keys, asker.player, asker.keys, name]))
      .digest("hex")
      .replace(/\d/g, (digit) => "GHJKLMNPQR"[Number(digit)]!)
      .toUpperCase();
    return letters.slice(0, 12).replace(/(.{4})(?=.)/g, "$1-");
  },
};

export const findHash = (find: string) => hash("found", find);

function isOlder(list: ListSeen, last: ListSeen | null): boolean {
  if (!last) return false;
  return list.number < last.number || (list.number === last.number && list.hash !== last.hash);
}
