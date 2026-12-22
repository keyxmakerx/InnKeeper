import {
  fromBase64,
  openOldVault,
  type OpenVault,
  type Place,
  toBase64,
  VaultError,
  vaultOf,
} from "../vault";

/**
 * After "change my vault key", records from before still wait to be sealed with
 * the new key. Two kinds of settings records, sealed with it, say how to read
 * them until then. `docs/vault-format.md` explains why it takes both.
 */
export interface OldKey {
  about: "old key";
  vault: string;
  /** Base64. Stays, because pictures are not sealed again. */
  key: string;
}

export interface OldRecords {
  about: "old key records";
  vault: string;
  /** Each record's id and the hash of what the server had. */
  records: [id: string, hash: string][];
}

/** So that one list stays well below the limit for a record. */
export const LISTED_AT_ONCE = 8000;

/** Whether it says that it is one of the two. Nobody else may use these names. */
export function claimsOldKeys(content: unknown): boolean {
  const { about } = (content ?? {}) as { about?: unknown };
  return about === "old key" || about === "old key records";
}

const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;
/** 32 bytes in base64. */
const KEY = /^[A-Za-z\d+/]{42}[AEIMQUYcgkosw048]=$/;

/**
 * Whether it really is one of the two. Someone who had the key could have
 * written anything, and a record of theirs must not stop the others.
 */
export function isAboutOldKeys(content: unknown): content is OldKey | OldRecords {
  if (!claimsOldKeys(content)) return false;
  const { about, vault, key, records } = content as Record<string, unknown>;
  if (typeof vault !== "string" || !UUID.test(vault)) return false;
  if (about === "old key") return typeof key === "string" && KEY.test(key);
  const isPair = (pair: unknown) =>
    Array.isArray(pair) && pair.length === 2 && pair.every((part) => typeof part === "string");
  return Array.isArray(records) && records.every(isPair);
}

export async function hashOf(blob: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(blob));
  return toBase64(new Uint8Array(hash));
}

interface List {
  vault: string;
  hashes: Map<string, string>;
  /** Not yet seen sealed with the new key. */
  left: Set<string>;
  /** Not looked at since this page opened. */
  next: Set<string>;
}

/** Splits what is there now into lists that fit into a record. */
export class Listing {
  private readonly lists = new Map<string, OldRecords[]>();

  async add(vault: string, id: string, blob: string): Promise<void> {
    const lists = this.lists.get(vault) ?? [];
    this.lists.set(vault, lists);
    let list = lists.at(-1);
    if (!list || list.records.length === LISTED_AT_ONCE) {
      list = { about: "old key records", vault, records: [] };
      lists.push(list);
    }
    list.records.push([id, await hashOf(blob)]);
  }

  all(): OldRecords[] {
    return [...this.lists.values()].flat();
  }
}

/** The older vaults of the one in use, and what each may still open. */
export class OldVaults {
  /** More than one key can claim to be of the same vault. Each gets its try. */
  private readonly open = new Map<string, Map<string, OpenVault>>();
  private readonly lists = new Map<string, List>();

  constructor(private readonly now: OpenVault) {}

  /**
   * Takes in the content of the settings record `id`. The caller has opened it
   * with the vault in use: one that an older key opens could be anybody's.
   * Returns whether that was new.
   */
  async learn(id: string, content: OldKey | OldRecords): Promise<boolean> {
    if (content.about === "old key") {
      const { vault, key } = content;
      const known = this.open.get(vault) ?? new Map<string, OpenVault>();
      if (vault === this.now.id || known.has(key)) return false;
      known.set(key, await openOldVault(vault, key, this.now));
      this.open.set(vault, known);
    } else {
      if (this.lists.has(id)) return false;
      const hashes = new Map(content.records);
      const [left, next] = [new Set(hashes.keys()), new Set(hashes.keys())];
      this.lists.set(id, { vault: content.vault, hashes, left, next });
    }
    return true;
  }

  /**
   * Whoever knows the old key could have made a record with it since. So one from
   * the server opens only if it is the one that was there at the change. `own`: a
   * change that this browser made and has not sent.
   */
  async read(at: Place, text: string, own: boolean): Promise<Uint8Array<ArrayBuffer>> {
    const blob = fromBase64(text);
    const vault = await vaultOf(blob);
    if (!own && !(await this.isListed(vault, at.id, text))) throw new VaultError("other_vault");
    return this.openWith(vault, at, blob);
  }

  private async openWith(
    vault: string,
    at: Place,
    blob: Uint8Array,
  ): Promise<Uint8Array<ArrayBuffer>> {
    let problem: unknown = new VaultError("other_vault");
    for (const old of this.open.get(vault)?.values() ?? []) {
      try {
        return await old.open(at, blob);
      } catch (error) {
        problem = error;
      }
    }
    throw problem;
  }

  private async isListed(vault: string, id: string, text: string): Promise<boolean> {
    const about = [...this.lists.values()].filter((list) => list.vault === vault);
    const known = about.flatMap((list) => list.hashes.get(id) ?? []);
    return known.length > 0 && known.includes(await hashOf(text));
  }

  /** Pictures are on no list: see the limits in `docs/vault-format.md`. */
  async picture(at: Place, blob: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
    return this.openWith(await vaultOf(blob), at, blob);
  }

  /** Whether an older key sealed this, and not the one in use. */
  async sealed(blob: string | null | undefined): Promise<boolean> {
    if (!blob || this.open.size === 0) return false;
    try {
      return this.open.has(await vaultOf(fromBase64(blob)));
    } catch {
      return false;
    }
  }

  /** Every key, to show the server that it is here. */
  *keys(): Generator<OpenVault> {
    for (const known of this.open.values()) yield* known.values();
  }

  /** Whether the vault in use has a key for this one. */
  knows(vault: string): boolean {
    return this.open.has(vault);
  }

  /** The next records to look at, or none. */
  next(most: number): string[] {
    const ids: string[] = [];
    for (const { next } of this.lists.values()) {
      for (const id of next) if (ids.push(id) === most) return ids;
    }
    return ids;
  }

  /** `settled`: sealed with the new key now, or deleted. Others keep their list,
   * and the next start looks at them again. */
  looked(id: string, settled: boolean): void {
    for (const { next, left } of this.lists.values()) {
      next.delete(id);
      if (settled) left.delete(id);
    }
  }

  /** The lists that have nothing left to say. */
  done(): string[] {
    return [...this.lists].filter(([, { left }]) => left.size === 0).map(([id]) => id);
  }

  /** The records on one list. */
  listed(list: string): string[] {
    return [...(this.lists.get(list)?.hashes.keys() ?? [])];
  }

  /** They have their old seal back, from a restored backup. */
  lookAgain(ids: readonly string[]): void {
    for (const { hashes, left, next } of this.lists.values()) {
      for (const id of ids) {
        if (!hashes.has(id)) continue;
        left.add(id);
        next.add(id);
      }
    }
  }

  /** Once a list is deleted, what stood on it opens no more. */
  forgetList(id: string): void {
    this.lists.delete(id);
  }
}
