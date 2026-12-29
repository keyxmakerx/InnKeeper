import { evenly, fetchAll } from "../../fetch-all";

/**
 * Painted faces that come with the app. This knows their addresses only, and a browser
 * fetches one when it is shown. A choice shows all of them, so that a proxy's log does not
 * tell which one was taken.
 */
const files = import.meta.glob<string>("./*.webp", { eager: true, query: "?url", import: "default" });

const nameOf = (path: string) => path.slice("./".length, -".webp".length);
const all = new Map(Object.entries(files).map(([path, url]) => [nameOf(path), url]));

export function faceOf(name: string): string {
  const url = all.get(name);
  if (!url) throw new RangeError("There is no such face");
  return url;
}

/** To choose from. Those with a word for a name were cut for one of our stories. */
export const faces: readonly string[] = [...all.keys()]
  .filter((name) => /^\d+$/.test(name))
  .sort((a, b) => Number(a) - Number(b))
  .map(faceOf);

/** For a row of them, in which somebody picks one. */
export const painted = faces.map((src, at) => ({ id: src, name: `Face ${at + 1}`, src }));

/** The file of one of them. All are asked for, so a log does not tell which was taken. */
export const fetchFace = async (src: string): Promise<Uint8Array<ArrayBuffer>> =>
  evenly(await fetchAll(faces), src)!;

/** Its number, which stays the same when a new version gives it another address. */
export const faceNumber = (src: string): string | undefined =>
  [...all].find(([name, url]) => url === src && /^\d+$/.test(name))?.[0];
/** Undefined if there is no such face to choose. */
export const numberedFace = (number: string | undefined): string | undefined =>
  number !== undefined && /^\d+$/.test(number) ? all.get(number) : undefined;
