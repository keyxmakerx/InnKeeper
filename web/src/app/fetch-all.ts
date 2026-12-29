/**
 * Pictures that come with the app, by address. Ask for all that somebody could choose
 * from, so that the requests in a proxy's log do not tell which one was taken.
 */
export async function fetchAll(urls: readonly string[]): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  return new Map(
    await Promise.all(
      urls.map(async (url) => {
        const answer = await fetch(url);
        if (!answer.ok) throw new Error("No picture");
        return [url, new Uint8Array(await answer.arrayBuffer())] as const;
      }),
    ),
  );
}

/**
 * One of them, as long as the longest: a part that no browser reads fills it up. So the size of
 * what is saved does not tell which one it is. Only WebP is known here.
 */
export function evenly(all: ReadonlyMap<string, Uint8Array<ArrayBuffer>>, url: string): Uint8Array<ArrayBuffer> | undefined {
  const file = all.get(url);
  const wordAt = (at: number) => String.fromCharCode(...(file?.subarray(at, at + 4) ?? []));
  if (!file || wordAt(0) !== "RIFF" || wordAt(8) !== "WEBP") return file;
  const HEAD = 8;
  const filled = new Uint8Array(Math.max(...[...all.values()].map(({ length }) => length)) + HEAD);
  filled.set(file);
  filled.set(new TextEncoder().encode("FILL"), file.length);
  const view = new DataView(filled.buffer);
  view.setUint32(file.length + 4, filled.length - file.length - HEAD, true);
  view.setUint32(4, filled.length - HEAD, true);
  return filled;
}
