import type { Collection } from "../../protocol/Collection";
import type { SealedRecord } from "../data";
import { fromBase64, type OpenVault, type Place, toBase64, type WrappedCopy } from "../vault";

/**
 * A person's own copy: one file with everything as their vault sealed it, and
 * the wrapped keys that a password or recovery code opens. `docs/vault-format.md`
 * has the layout. Whoever finds the file learns what the server knows too: how
 * many things there are, of which kind and how large.
 */

type Bytes = Uint8Array<ArrayBuffer>;

const MAGIC = new TextEncoder().encode("InnKeeper copy 1\n");
const ENTRY = { head: 1, records: 2, picture: 3, end: 4 } as const;
/** One byte for the kind and four for the length. */
const FRONT = 5;
const ID_BYTES = 16;
/** We write two at most, and each costs a slow hash of the password. */
const MOST_COPIES = 8;
/** A sealed picture is the largest thing there is. */
const MOST = (16 << 20) + (1 << 16);

export interface Head {
  /** Of this file. The seal of its end is bound to it. */
  id: string;
  vault: string;
  copies: WrappedCopy[];
}

export interface End {
  about: "copy";
  /** Milliseconds since 1970, by the clock of the browser that made it. */
  made: number;
  records: number;
  pictures: number;
  /** Hash over the hashes of all entries, base64. */
  whole: string;
}

export interface SealedPicture {
  id: string;
  record: string;
  blob: Bytes;
}

/** Not one of our files, or too damaged to go on reading. */
export class NotACopy extends Error {}

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

function idBytes(id: string): Bytes {
  if (!UUID.test(id)) throw new TypeError("Not an id");
  return Uint8Array.from(id.replaceAll("-", "").match(/../g)!, (pair) => parseInt(pair, 16));
}

function idFrom(bytes: Bytes): string {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

const endPlace = (id: string): Place => ({ collection: "settings", id, parent: null, version: 1 });

/** Adds up what is in the file, so that a missing piece shows. */
class Sum {
  private readonly hashes: Bytes[] = [];

  async add(kind: number, data: Bytes): Promise<void> {
    const all = new Uint8Array(data.length + 1);
    all[0] = kind;
    all.set(data, 1);
    this.hashes.push(new Uint8Array(await crypto.subtle.digest("SHA-256", all)));
  }

  async all(): Promise<string> {
    const joined = new Uint8Array(await new Blob(this.hashes).arrayBuffer());
    return toBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", joined)));
  }
}

export class CopyWriter {
  /** Blobs and not bytes, so that the browser can move them out of memory. */
  private readonly parts: Blob[] = [new Blob([MAGIC])];
  private readonly sum = new Sum();
  records = 0;
  pictures = 0;

  private constructor(private readonly id: string) {}

  static async begin(vault: string, copies: readonly WrappedCopy[]): Promise<CopyWriter> {
    const writer = new CopyWriter(crypto.randomUUID());
    await writer.add(ENTRY.head, json({ id: writer.id, vault, copies } satisfies Record<keyof Head, unknown>));
    return writer;
  }

  async addRecords(records: readonly SealedRecord[]): Promise<void> {
    let batch: SealedRecord[] = [];
    let size = 0;
    for (const record of records) {
      if (size > 0 && size + record.blob.length > MOST / 4) {
        await this.add(ENTRY.records, json(batch));
        [batch, size] = [[], 0];
      }
      batch.push(record);
      size += record.blob.length;
    }
    if (batch.length > 0) await this.add(ENTRY.records, json(batch));
    this.records += records.length;
  }

  async addPicture({ id, record, blob }: SealedPicture): Promise<void> {
    const data = new Uint8Array(2 * ID_BYTES + blob.length);
    data.set(idBytes(id));
    data.set(idBytes(record), ID_BYTES);
    data.set(blob, 2 * ID_BYTES);
    await this.add(ENTRY.picture, data);
    this.pictures += 1;
  }

  /** Closes it with a seal that only the person's vault can make. */
  async end(vault: OpenVault): Promise<Blob> {
    const { records, pictures } = this;
    const whole = await this.sum.all();
    const end: End = { about: "copy", made: Date.now(), records, pictures, whole };
    this.push(ENTRY.end, await vault.seal(endPlace(this.id), json(end)));
    return new Blob(this.parts, { type: "application/octet-stream" });
  }

  private async add(kind: number, data: Bytes): Promise<void> {
    await this.sum.add(kind, data);
    this.push(kind, data);
  }

  private push(kind: number, data: Bytes): void {
    const front = new Uint8Array(FRONT);
    front[0] = kind;
    new DataView(front.buffer).setUint32(1, data.length);
    this.parts.push(new Blob([front, data]));
  }
}

export type Entry = { records: SealedRecord[] } | { picture: SealedPicture };

/** Reads a file somebody chose. Anyone can have written it, so all of it is checked. */
export class CopyReader {
  private constructor(
    private readonly file: Blob,
    readonly head: Head,
    private readonly start: number,
  ) {}

  static async open(file: Blob): Promise<CopyReader> {
    const magic = await bytesOf(file.slice(0, MAGIC.length));
    if (magic.length !== MAGIC.length || magic.some((byte, at) => byte !== MAGIC[at])) {
      throw new NotACopy();
    }
    const first = await entryAt(file, MAGIC.length);
    if (first?.kind !== ENTRY.head) throw new NotACopy();
    return new CopyReader(file, headFrom(parse(first.data)), MAGIC.length);
  }

  /** Everything in the order it was written, without what cannot be read. Stops
   * where the file breaks off. */
  async *entries(): AsyncGenerator<Entry> {
    for await (const { kind, data } of this.raw()) {
      if (kind === ENTRY.records) yield { records: recordsFrom(data) };
      if (kind === ENTRY.picture && data.length > 2 * ID_BYTES) {
        const id = idFrom(data.slice(0, ID_BYTES));
        const record = idFrom(data.slice(ID_BYTES, 2 * ID_BYTES));
        yield { picture: { id, record, blob: data.slice(2 * ID_BYTES) } };
      }
    }
  }

  /** What its end says, if that is there and true. Undefined for a file that was
   * cut short or changed. */
  async check(vault: OpenVault): Promise<End | undefined> {
    const sum = new Sum();
    for await (const { kind, data } of this.raw()) {
      if (kind !== ENTRY.end) {
        await sum.add(kind, data);
        continue;
      }
      try {
        const end = parse(await vault.open(endPlace(this.head.id), data)) as Partial<End>;
        const fine = end.about === "copy" && end.whole === (await sum.all());
        return fine && typeof end.made === "number" ? (end as End) : undefined;
      } catch {
        return undefined;
      }
    }
    return undefined;
  }

  private async *raw(): AsyncGenerator<{ kind: number; data: Bytes }> {
    for (let at = this.start; ; ) {
      const entry = await entryAt(this.file, at);
      if (!entry) return;
      yield entry;
      if (entry.kind === ENTRY.end) return;
      at += FRONT + entry.data.length;
    }
  }
}

async function entryAt(file: Blob, at: number): Promise<{ kind: number; data: Bytes } | undefined> {
  const front = await bytesOf(file.slice(at, at + FRONT));
  if (front.length < FRONT) return undefined;
  const length = new DataView(front.buffer).getUint32(1);
  if (length > MOST) return undefined;
  const data = await bytesOf(file.slice(at + FRONT, at + FRONT + length));
  return data.length === length ? { kind: front[0]!, data } : undefined;
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

const json = (value: unknown): Bytes => new TextEncoder().encode(JSON.stringify(value));

function parse(data: Bytes): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
  } catch {
    // The parser's own error would quote the text.
    throw new NotACopy();
  }
}

type Loose = Record<string, unknown>;
const isId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const isObject = (value: unknown): value is Loose => typeof value === "object" && value !== null;

function isBase64(value: unknown): value is string {
  if (typeof value !== "string" || value === "") return false;
  try {
    fromBase64(value);
    return true;
  } catch {
    return false;
  }
}

const KINDS: readonly unknown[] = ["password", "passkey", "recovery"] satisfies WrappedCopy["kind"][];

function headFrom(value: unknown): Head {
  const { id, vault, copies } = isObject(value) ? value : ({} as Loose);
  const isCopy = (one: unknown): one is WrappedCopy =>
    isObject(one) && isId(one.method) && isId(one.vault) && KINDS.includes(one.kind) && isBase64(one.blob);
  if (!isId(id) || !isId(vault) || !Array.isArray(copies)) throw new NotACopy();
  if (copies.length > MOST_COPIES || !copies.every(isCopy)) {
    throw new NotACopy();
  }
  return { id, vault, copies: copies.filter((copy) => copy.vault === vault) };
}

/** The server refuses any other, which would hold up every later change. */
const COLLECTIONS: Record<Collection, true> = {
  character: true,
  chat: true,
  message: true,
  persona: true,
  lorebook: true,
  lore: true,
  preset: true,
  provider: true,
  settings: true,
  memory: true,
  map: true,
  own: true,
  scene: true,
  kind: true,
  share: true,
  together: true,
};

function recordsFrom(data: Bytes): SealedRecord[] {
  let value: unknown;
  try {
    value = parse(data);
  } catch {
    return [];
  }
  const isRecord = (one: unknown): one is SealedRecord =>
    isObject(one) &&
    isId(one.id) &&
    (one.parent === null || isId(one.parent)) &&
    typeof one.collection === "string" &&
    Object.hasOwn(COLLECTIONS, one.collection) &&
    Number.isInteger(one.version) &&
    isBase64(one.blob);
  return Array.isArray(value) ? value.filter(isRecord) : [];
}
