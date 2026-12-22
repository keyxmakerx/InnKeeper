import { type Bytes, fromBase64, randomBytes, toBase64 } from "./bytes";
import { VaultError } from "./error";
import { lockCount, onLock } from "./lock";
import type { OpenVault } from "./vault";

/**
 * Keys and signatures of the people in one story. `docs/vault-format.md` has the
 * layout, under "A story with several people".
 */

/** First byte of signed content. It is only ever found inside a lock. */
const FORMAT = 0x41;
const SIGNATURE_BYTES = 64;
const BODY_AT = 2 + SIGNATURE_BYTES;
const PUBLIC_BYTES = 65;
const ID_BYTES = 16;

const CURVE = "P-256";
const ECDSA = { name: "ECDSA", namedCurve: CURVE } as const;
const ECDH = { name: "ECDH", namedCurve: CURVE } as const;
const SIGNING = { name: "ECDSA", hash: "SHA-256" } as const;

/** What a signature is for. Nothing signed for one purpose passes for another. */
export const PURPOSE = {
  record: 1,
  closing: 2,
  yes: 3,
  players: 4,
  invite: 5,
  ask: 6,
  handOver: 7,
} as const;
export type Purpose = (typeof PURPOSE)[keyof typeof PURPOSE];

const LABEL: Record<Purpose, string> = {
  1: "record",
  2: "closing",
  3: "yes",
  4: "players",
  5: "invite",
  6: "ask",
  7: "hand-over",
};

/** Somebody in a story. The id and both pairs are made for this story only. */
export interface Player {
  player: string;
  /** Public keys, base64. */
  signing: string;
  receiving: string;
}

/** For the member's own record of the story, and nowhere else. Base64. */
export interface PlayerSecrets {
  signing: string;
  receiving: string;
  /** Makes ids that nobody else can work out. */
  ids: string;
}

export const text = (words: string): Bytes => new TextEncoder().encode(words);
export const NOTHING = new Uint8Array(0);

export function join(...parts: readonly Uint8Array[]): Bytes {
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

export const same = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, at) => byte === other[at]);

/** Every field with its length, so that no two lists of fields give the same bytes. */
export function fields(...values: readonly Uint8Array[]): Bytes {
  return join(
    ...values.flatMap((value) => {
      const length = new Uint8Array(4);
      new DataView(length.buffer).setUint32(0, value.length);
      return [length, value];
    }),
  );
}

/** Eight bytes. JavaScript cannot tell larger numbers apart, so they are refused. */
export function numberBytes(value: number): Bytes {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Not a whole number");
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(value));
  return bytes;
}

export function readNumber(bytes: Uint8Array, at: number): number {
  const value = Number(new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(at));
  if (!Number.isSafeInteger(value)) throw new VaultError("damaged");
  return value;
}

const ID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;
export const isId = (value: unknown): value is string =>
  typeof value === "string" && ID.test(value);

export function idBytes(id: string): Bytes {
  if (!isId(id)) throw new VaultError("damaged");
  return Uint8Array.from(id.replaceAll("-", "").match(/../g) ?? [], (pair) =>
    Number.parseInt(pair, 16),
  );
}

export function idFrom(bytes: Uint8Array): string {
  const hex = Array.from(bytes.subarray(0, ID_BYTES), (byte) => byte.toString(16).padStart(2, "0"));
  return hex.join("").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

const tagged = (label: string): Bytes => text(`innkeeper/together/${label}\0`);

export async function sha256(...parts: readonly Uint8Array[]): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", join(...parts)));
}

export const hash = (label: string, ...values: readonly Uint8Array[]): Promise<Bytes> =>
  sha256(tagged(label), fields(...values));

/** Reads base64 of a known length. Only one way to write it counts. */
export function exactBytes(value: unknown, length: number): Bytes {
  if (typeof value === "string") {
    try {
      const bytes = fromBase64(value);
      if (bytes.length === length && toBase64(bytes) === value) return bytes;
    } catch {
      // Not base64.
    }
  }
  throw new VaultError("damaged");
}

export const publicBytes = (key: string): Bytes => exactBytes(key, PUBLIC_BYTES);

type Shape = Record<string, (value: unknown) => boolean>;

/** An object with exactly these fields. */
export function shaped(value: unknown, shape: Shape): Record<string, unknown> {
  const names = Object.keys(shape);
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const given = value as Record<string, unknown>;
    if (
      Object.keys(given).length === names.length &&
      names.every((name) => Object.hasOwn(given, name) && shape[name]?.(given[name]))
    ) {
      return given;
    }
  }
  throw new VaultError("damaged");
}

/** The body of signed content that holds JSON. */
export function readJson(body: Uint8Array, shape: Shape): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new VaultError("damaged");
  }
  return shaped(value, shape);
}

export const isText = (value: unknown): value is string => typeof value === "string";
export const isNumber = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
export const isAnything = (value: unknown): boolean => value !== undefined;
const isKey = (value: unknown): boolean => {
  try {
    return publicBytes(value as string).length > 0;
  } catch {
    return false;
  }
};
export const isHash = (value: unknown): value is string => {
  try {
    return exactBytes(value, 32).length > 0;
  } catch {
    return false;
  }
};
export const isPlayer = (value: unknown): value is Player => {
  try {
    shaped(value, { player: isId, signing: isKey, receiving: isKey });
    return true;
  } catch {
    return false;
  }
};
/** At least one, and nobody twice. */
export const arePlayers = (value: unknown): value is Player[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(isPlayer) &&
  ["player", "signing", "receiving"].every(
    (name) => new Set(value.map((one) => one[name as keyof Player])).size === value.length,
  );

export const samePlayer = (one: Player, other: Player): boolean =>
  one.player === other.player &&
  one.signing === other.signing &&
  one.receiving === other.receiving;

/** Leaves out whatever else the caller's object holds, a name for example. */
export const plainPlayer = ({ player, signing, receiving }: Player): Player => ({
  player,
  signing,
  receiving,
});

/** New keys for one story. Save the secrets in one's own vault first of all. */
export async function newPlayer(): Promise<{ me: Player; secrets: PlayerSecrets }> {
  const [signing, receiving] = await Promise.all([
    crypto.subtle.generateKey(ECDSA, true, ["sign", "verify"]),
    crypto.subtle.generateKey(ECDH, true, ["deriveBits"]),
  ]);
  const out = async (format: "raw" | "pkcs8", key: CryptoKey) =>
    toBase64(new Uint8Array(await crypto.subtle.exportKey(format, key)));
  return {
    me: {
      player: crypto.randomUUID(),
      signing: await out("raw", signing.publicKey),
      receiving: await out("raw", receiving.publicKey),
    },
    secrets: {
      signing: await out("pkcs8", signing.privateKey),
      receiving: await out("pkcs8", receiving.privateKey),
      ids: toBase64(randomBytes(32)),
    },
  };
}

/** Oneself in one story, with keys that can be used and not read. */
export class Me {
  readonly player: Player;
  #keys: { signing: CryptoKey; receiving: CryptoKey; ids: CryptoKey } | undefined;

  private constructor(
    player: Player,
    keys: { signing: CryptoKey; receiving: CryptoKey; ids: CryptoKey },
    beside: OpenVault,
  ) {
    this.player = player;
    this.#keys = keys;
    const stop = onLock((vaults) => {
      if (vaults && !vaults.includes(beside.id)) return;
      this.#keys = undefined;
      stop();
    });
  }

  /** `beside` is one's own vault. The keys are gone when it locks. */
  static async from(player: Player, secrets: PlayerSecrets, beside: OpenVault): Promise<Me> {
    const before = lockCount();
    if (!isPlayer(plainPlayer(player))) throw new VaultError("damaged");
    let keys: { signing: CryptoKey; receiving: CryptoKey; ids: CryptoKey };
    try {
      const [signing, receiving, ids] = await Promise.all([
        crypto.subtle.importKey("pkcs8", fromBase64(secrets.signing), ECDSA, false, ["sign"]),
        crypto.subtle.importKey("pkcs8", fromBase64(secrets.receiving), ECDH, false, [
          "deriveBits",
        ]),
        crypto.subtle.importKey(
          "raw",
          exactBytes(secrets.ids, 32),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        ),
      ]);
      keys = { signing, receiving, ids };
    } catch {
      throw new VaultError("damaged");
    }
    if (beside.locked || lockCount() !== before) throw new VaultError("locked");
    return new Me(plainPlayer(player), keys, beside);
  }

  get locked(): boolean {
    return this.#keys === undefined;
  }

  #open() {
    if (!this.#keys) throw new VaultError("locked");
    return this.#keys;
  }

  /** `context` in the order that the table in the format names. */
  async sign(
    purpose: Purpose,
    context: readonly Uint8Array[],
    body: Uint8Array,
  ): Promise<Bytes> {
    const signed = join(tagged(LABEL[purpose]), fields(...context, body));
    const signature = await crypto.subtle.sign(SIGNING, this.#open().signing, signed);
    return join(Uint8Array.of(FORMAT, purpose), new Uint8Array(signature), body);
  }

  /** What only oneself and the holder of the other key can work out. */
  async shared(withKey: Uint8Array): Promise<Bytes> {
    const { receiving } = this.#open();
    return agree(receiving, withKey);
  }

  /** The random part of an id. The same seed always gives the same one. */
  async idFor(seed: string): Promise<Bytes> {
    const named = join(tagged("seed"), text(seed));
    const mac = await crypto.subtle.sign("HMAC", this.#open().ids, named);
    return new Uint8Array(mac).slice(0, ID_BYTES);
  }
}

async function agree(mine: CryptoKey, theirs: Uint8Array): Promise<Bytes> {
  try {
    const other = await crypto.subtle.importKey("raw", Uint8Array.from(theirs), ECDH, false, []);
    const how = { name: "ECDH", public: other };
    return new Uint8Array(await crypto.subtle.deriveBits(how, mine, 256));
  } catch {
    // Not a point of the curve.
    throw new VaultError("damaged");
  }
}

/** A pair for one box. Its private half never leaves this function's answer. */
export async function boxPair(): Promise<{
  key: Bytes;
  shared: (withKey: Uint8Array) => Promise<Bytes>;
}> {
  const pair = await crypto.subtle.generateKey(ECDH, false, ["deriveBits"]);
  return {
    key: new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
    shared: (withKey) => agree(pair.privateKey, withKey),
  };
}

/** Takes signed content apart. It proves nothing before `verify`. */
export function signedBody(purpose: Purpose, content: Uint8Array): Bytes {
  if (content.length > 0 && content[0] !== FORMAT) throw new VaultError("unsupported");
  if (content.length < BODY_AT || content[1] !== purpose) throw new VaultError("damaged");
  return Uint8Array.from(content.subarray(BODY_AT));
}

/** Throws `damaged` unless the holder of `signing` signed exactly this. */
export async function verify(
  signing: string,
  purpose: Purpose,
  context: readonly Uint8Array[],
  content: Uint8Array,
): Promise<void> {
  const signed = join(tagged(LABEL[purpose]), fields(...context, signedBody(purpose, content)));
  const signature = Uint8Array.from(content.subarray(2, BODY_AT));
  let fits: boolean;
  try {
    const raw = publicBytes(signing);
    const key = await crypto.subtle.importKey("raw", raw, ECDSA, false, ["verify"]);
    fits = await crypto.subtle.verify(SIGNING, key, signature, signed);
  } catch {
    fits = false;
  }
  if (!fits) throw new VaultError("damaged");
}
