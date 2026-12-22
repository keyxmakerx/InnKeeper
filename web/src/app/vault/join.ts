import { openBox, sealBox } from "./box";
import { type Bytes, fromBase64, randomBytes, toBase64 } from "./bytes";
import { VaultError } from "./error";
import { pad, unpad } from "./share";
import {
  exactBytes,
  hash,
  idBytes,
  isAnything,
  isId,
  isNumber,
  isPlayer,
  isText,
  join,
  type Me,
  numberBytes,
  type Player,
  PURPOSE,
  publicBytes,
  readJson,
  readNumber,
  same,
  sha256,
  signedBody,
  text,
  verify,
} from "./signed";

/** Coming into a story: the link, the invite, asking, the code and the key. */

const FORMAT = 0x42;
const SECRET_BYTES = 32;
const FINGERPRINT_BYTES = 16;
const CHECK_BYTES = 32;
const NONCE_BYTES = 12;
const BODY_AT = 1 + CHECK_BYTES + NONCE_BYTES;
const KEY_BYTES = 32;

const START = "#join=";

/** The random id and key of a story's vault. */
export interface StoryKey {
  vault: string;
  /** Base64. */
  key: string;
}

export const newStoryKey = (): StoryKey => ({
  vault: crypto.randomUUID(),
  key: toBase64(randomBytes(KEY_BYTES)),
});

export interface Invite {
  story: string;
  host: Player;
  /** The last moment it counts, in milliseconds. */
  until: number;
  /** Whatever the page shows before joining. Look at it like at a stranger's words. */
  about: unknown;
}

/** Locks an invite under a new random link. The host keeps `link` in their own vault. */
export async function sealInvite(
  me: Me,
  { story, until, about }: Omit<Invite, "host">,
): Promise<{ link: string; findHash: string; blob: Bytes }> {
  const secret = randomBytes(SECRET_BYTES);
  const link = toLinkText(join(secret, await fingerprint(me.player)));
  const values = await valuesFrom(secret);
  const body = text(JSON.stringify({ story, host: me.player, until, about }));
  const context = [idBytes(story), values.findHash];
  const padded = pad(await me.sign(PURPOSE.invite, context, body));
  const nonce = randomBytes(NONCE_BYTES);
  const how = sealing(nonce, values.check);
  const sealed = await crypto.subtle.encrypt(how, values.key, padded);
  padded.fill(0);
  const blob = join(Uint8Array.of(FORMAT), values.check, nonce, new Uint8Array(sealed));
  return { link, findHash: toBase64(values.findHash), blob };
}

/** Base64. Send this to fetch the invite. It cannot open it. */
export async function inviteFinder(link: string): Promise<string> {
  return toBase64((await valuesFrom(readLink(link).secret)).find);
}

/** Throws `damaged` unless the host whom the link names signed exactly this. */
export async function openInvite(link: string, blob: Uint8Array): Promise<Invite> {
  if (blob.length > 0 && blob[0] !== FORMAT) throw new VaultError("unsupported");
  if (blob.length < BODY_AT + 256 + 16) throw new VaultError("damaged");
  const { secret, print } = readLink(link);
  const { check, key, findHash } = await valuesFrom(secret);
  if (!same(check, blob.subarray(1, 1 + CHECK_BYTES))) throw new VaultError("damaged");
  const nonce = Uint8Array.from(blob.subarray(1 + CHECK_BYTES, BODY_AT));
  let padded: Bytes;
  try {
    const body = Uint8Array.from(blob.subarray(BODY_AT));
    padded = new Uint8Array(await crypto.subtle.decrypt(sealing(nonce, check), key, body));
  } catch {
    throw new VaultError("damaged");
  }
  const content = unpad(padded);
  const { story, host, until, about } = readJson(signedBody(PURPOSE.invite, content), {
    story: isId,
    host: isPlayer,
    until: isNumber,
    about: isAnything,
  }) as unknown as Invite;
  if (!same(await fingerprint(host), print)) throw new VaultError("damaged");
  await verify(host.signing, PURPOSE.invite, [idBytes(story), findHash], content);
  return { story, host, until, about };
}

/** What a new player tells the host, and nobody else can read. */
export interface Ask {
  player: Player;
  /** What they call themselves. */
  name: string;
  about: unknown;
}

const askContext = (story: string, findHash: Bytes, host: Player) => [
  idBytes(story),
  findHash,
  idBytes(host.player),
  publicBytes(host.signing),
  publicBytes(host.receiving),
];

export async function sealAsk(
  me: Me,
  link: string,
  { story, host }: Invite,
  { name, about }: Omit<Ask, "player">,
): Promise<Bytes> {
  const { findHash, ask } = await valuesFrom(readLink(link).secret);
  const body = text(JSON.stringify({ player: me.player, name, about }));
  const sign = () => me.sign(PURPOSE.ask, askContext(story, findHash, host), body);
  return sealBox(PURPOSE.ask, story, host, sign, ask);
}

/** For the host, with a link of their own that is still open. */
export async function openAsk(
  me: Me,
  story: string,
  link: string,
  blob: Uint8Array,
): Promise<Ask> {
  const { findHash, ask } = await valuesFrom(readLink(link).secret);
  const { content } = await openBox(PURPOSE.ask, story, me, blob, ask);
  const { player, name, about } = readJson(signedBody(PURPOSE.ask, content), {
    player: isPlayer,
    name: isText,
    about: isAnything,
  }) as unknown as Ask;
  const context = askContext(story, findHash, me.player);
  await verify(player.signing, PURPOSE.ask, context, content);
  return { player, name, about };
}

const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** The code that the host and the new player compare, by another way than the link. */
export async function codeOf(
  link: string,
  story: string,
  host: Player,
  player: Player,
  name: string,
): Promise<string> {
  const { findHash } = await valuesFrom(readLink(link).secret);
  const whole = await hash(
    "code",
    idBytes(story),
    findHash,
    publicBytes(host.signing),
    publicBytes(host.receiving),
    idBytes(player.player),
    publicBytes(player.signing),
    publicBytes(player.receiving),
    text(name),
  );
  const bits = new DataView(whole.buffer).getBigUint64(0) >> 4n;
  const letters = Array.from(
    { length: 12 },
    (_, at) => LETTERS[Number((bits >> BigInt(5 * (11 - at))) & 31n)],
  ).join("");
  return letters.replace(/(.{4})(?=.)/g, "$1-");
}

const handContext = (story: string, vault: string, host: Player, player: Player, box: Bytes) => [
  idBytes(story),
  idBytes(vault),
  idBytes(host.player),
  publicBytes(host.signing),
  publicBytes(host.receiving),
  idBytes(player.player),
  publicBytes(player.signing),
  publicBytes(player.receiving),
  box,
];

/** Gives one player the key of one vault. `number` is that of the list of players. */
export function handOver(
  me: Me,
  story: string,
  { vault, key }: StoryKey,
  number: number,
  player: Player,
): Promise<Bytes> {
  const body = join(numberBytes(number), exactBytes(key, KEY_BYTES));
  return sealBox(PURPOSE.handOver, story, player, (box) =>
    me.sign(PURPOSE.handOver, handContext(story, vault, me.player, player, box), body),
  );
}

/** `host` comes from the invite, or from one's own record of the story. */
export async function takeOver(
  me: Me,
  story: string,
  vault: string,
  host: Player,
  blob: Uint8Array,
): Promise<{ key: StoryKey; number: number }> {
  const { content, key: box } = await openBox(PURPOSE.handOver, story, me, blob);
  const context = handContext(story, vault, host, me.player, box);
  await verify(host.signing, PURPOSE.handOver, context, content);
  const body = signedBody(PURPOSE.handOver, content);
  if (body.length !== 8 + KEY_BYTES) throw new VaultError("damaged");
  return { key: { vault, key: toBase64(body.subarray(8)) }, number: readNumber(body, 0) };
}

/** The link to pass on. The part after `#` never reaches the server. */
export const joinLink = (origin: string, link: string): string => `${origin}/${START}${link}`;

/** Finds the secret part in a pasted link. Undefined if it is no link to join. */
export function readJoinLink(pasted: string): string | undefined {
  const at = pasted.indexOf(START);
  if (at < 0) return undefined;
  const link = pasted.slice(at + START.length).trim();
  try {
    readLink(link);
    return link;
  } catch {
    return undefined;
  }
}

/**
 * Takes the secret out of the page's address. Call it before anything else runs, as
 * with `takeShareFromAddress`. Broken links are cleared too.
 */
export function takeJoinFromAddress(): string | undefined {
  if (!location.hash.startsWith(START)) return undefined;
  const link = readJoinLink(location.hash);
  // The whole address, because a path that starts with // would name another site.
  history.replaceState(null, "", location.href.slice(0, -location.hash.length));
  return link;
}

const fingerprint = async ({ signing }: Player): Promise<Bytes> =>
  (await hash("host", publicBytes(signing))).slice(0, FINGERPRINT_BYTES);

async function valuesFrom(secret: Bytes) {
  const source = await crypto.subtle.importKey("raw", secret, "HKDF", false, [
    "deriveBits",
    "deriveKey",
  ]);
  const by = (label: string) => ({
    name: "HKDF",
    hash: "SHA-256",
    salt: new Uint8Array(0),
    info: text(`innkeeper/v1/${label}`),
  });
  const bits = async (label: string) =>
    new Uint8Array(await crypto.subtle.deriveBits(by(label), source, 256));
  const [find, check, ask, key] = await Promise.all([
    bits("join-find"),
    bits("join-check"),
    bits("join-ask"),
    crypto.subtle.deriveKey(
      by("join-invite"),
      source,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    ),
  ]);
  return { find, findHash: await sha256(find), check, ask, key };
}

const sealing = (iv: Bytes, check: Bytes): AesGcmParams => ({
  name: "AES-GCM",
  iv,
  additionalData: join(text("innkeeper/invite"), Uint8Array.of(FORMAT), check),
});

// 48 bytes are 64 letters exactly, so there is one way only to write a link.
const toLinkText = (bytes: Bytes): string =>
  toBase64(bytes).replaceAll("+", "-").replaceAll("/", "_");

function readLink(link: string): { secret: Bytes; print: Bytes } {
  if (!/^[\w-]{64}$/.test(link)) throw new VaultError("damaged");
  const bytes = fromBase64(link.replaceAll("-", "+").replaceAll("_", "/"));
  return { secret: bytes.slice(0, SECRET_BYTES), print: bytes.slice(SECRET_BYTES) };
}
