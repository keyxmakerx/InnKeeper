import type { Data } from "../data";
import type { OpenVault, WrappedCopy } from "../vault";
import { CopyWriter } from "./file";

/** So that pictures do not wait for each other, and few are in memory at once. */
const PICTURES_AT_ONCE = 4;

export interface Progress {
  records: number;
  pictures: number;
}

/** What did not open, and is not in the file. */
export interface Missing {
  /** Records from before a fresh start. */
  locked: number;
  damaged: number;
  pictures: number;
}

/**
 * Puts everything into one file. `copies` are the ways in that it gets. Stops
 * without a result once `signal` says so.
 */
export async function makeCopy(
  data: Data,
  vault: OpenVault,
  copies: readonly WrappedCopy[],
  onprogress: (progress: Progress) => void,
  signal: AbortSignal,
): Promise<{ file: Blob; missing: Missing } & Progress> {
  const writer = await CopyWriter.begin(vault.id, copies);
  const there = new Set<string>();
  const tell = () => onprogress({ records: writer.records, pictures: writer.pictures });
  const missing: Missing = { locked: 0, damaged: 0, pictures: 0 };
  for await (const { records, locked, damaged } of data.forCopy()) {
    signal.throwIfAborted();
    await writer.addRecords(records);
    for (const { id } of records) there.add(id);
    missing.locked += locked;
    missing.damaged += damaged;
    tell();
  }
  for await (const page of data.pictures()) {
    const wanted = page.filter(({ record }) => there.has(record));
    for (let at = 0; at < wanted.length; at += PICTURES_AT_ONCE) {
      signal.throwIfAborted();
      const some = wanted.slice(at, at + PICTURES_AT_ONCE);
      const blobs = await Promise.all(some.map(({ id }) => data.sealedPicture(id)));
      for (const [n, { id, record }] of some.entries()) {
        const blob = blobs[n];
        if (blob) await writer.addPicture({ id, record, blob });
        else missing.pictures += 1;
      }
      tell();
    }
  }
  const { records, pictures } = writer;
  return { file: await writer.end(vault), missing, records, pictures };
}
