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
