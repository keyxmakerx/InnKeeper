// @vitest-environment node
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Data } from "../data";
import { Device, loadVault, TestServer } from "../data/testing";
import { newPersona } from "../characters/personas";
import { storyRecords } from "../characters/story/testing";
import { branch, type Chosen, gather, Incomplete, pack, put, withoutAge } from "./gather";
import { arrive, keep, look, received, report, take } from "./received";
import { PretendShares } from "./testing";

// Nothing in node can draw, so a picture stays as it is.
vi.mock("../characters/pictures.svelte", async (original) => ({
  ...(await original<object>()),
  redraw: async (file: Blob) => new Uint8Array(await file.arrayBuffer()),
}));

let server: TestServer;
beforeAll(async () => {
  loadVault();
  server = await TestServer.start();
}, 300_000);
afterAll(() => server.stop());

const device = async () => (await Device.open(await server.signUp())).data;
const chosen: Chosen = {
  books: [],
  messages: true,
  without_my_name: true,
  note: false,
  instructions: false,
  explicit: false,
  adults_in_messages: false,
};
const open = async <T>(data: Data, id: string) => {
  const item = await data.get<T>(id);
  if (item?.state !== "open") throw new Error("not open");
  return item.content;
};

/** A story with two messages, one of which was swiped away, and a portrait. */
async function begun() {
  const data = await device();
  const records = await storyRecords();
  const story = records.at(-1)!.content as SavedRoleplay;
  const marta = records.find(({ collection }) => collection === "character")!.content as Piece;
  const message = (n: number, after: string | null, from: SavedMessage["from"], text: string) => ({
    id: crypto.randomUUID(),
    after,
    written: n,
    from,
    name: "",
    text,
    hidden: false,
    present: "unknown",
    out_of_character: null,
  });
  const first = message(1, null, { character: marta.id }, "You look cold, Robin.");
  const other = message(2, first.id, { persona: story.playing }, "Swiped away.");
  const second = message(3, first.id, { persona: story.playing }, "Frozen.");
  await data.saveAll([
    ...records.slice(0, -1),
    { id: story.id, collection: "chat", content: { ...story, newest: second.id } },
    ...[first, other, second].map((content) => ({
      id: content.id,
      collection: "message" as const,
      parent: story.id,
      content,
    })),
  ]);
  await data.sync();
  const picture = await data.savePicture(marta.id, new Uint8Array([1, 2, 3]));
  await data.save({ id: marta.id, collection: "character", content: { ...marta, picture } });
  return { data, story, marta };
}

test("a story goes from one person to another, and the link works once", async () => {
  const [{ data, story }, there, api] = [await begun(), await device(), new PretendShares()];
  const all = await gather(data, { story: story.id });
  expect(all.messages.map(({ text }) => text)).toEqual(["You look cold, Robin.", "Frozen."]);
  const books = all.books.map(({ book }) => book.id);
  const { share, sealed } = await pack(data, put(all, { ...chosen, books }));
  expect(share.pictures).toEqual(["AQID"]);
  expect(JSON.stringify(share)).not.toContain("Robin");
  await api.make(sealed.findHash, sealed.blob);

  // The answer is lost after the server gave the copy away.
  api.loseNext = true;
  await expect(take(there, api, sealed.secret)).rejects.toThrow("offline");
  const id = await take(there, api, sealed.secret);
  expect(await there.list("share")).toHaveLength(1);
  expect([...api.kept.values()][0]!.blob).toBeUndefined();
  expect(received(await open(there, id))!.last_day).not.toBeNull();
  await expect(take(await device(), api, sealed.secret)).rejects.toThrow("not_found");

  const { share: came, says } = await look(there, id);
  expect(came).toEqual(share);
  expect(says).toMatchObject({ explicit: false, messages: 2 });
  const quinn = newPersona("Quinn", "");
  await there.save({ id: quinn.id, collection: "persona", content: quinn });
  const { story: copy, lost } = await keep(there, id, came, quinn, []);
  expect(lost).toBe(0);
  const theirs = await gather(there, { story: copy! });
  expect(theirs.messages.map(({ text }) => text)).toEqual(["You look cold, Quinn.", "Frozen."]);
  expect(theirs.cast).toHaveLength(all.cast.length);
  const portrait = theirs.cast[0]!.piece.picture!;
  expect(portrait).not.toBeNull();
  expect([...(await there.loadPicture(portrait))]).toEqual([1, 2, 3]);
  expect(theirs.what).toMatchObject({ story: { readers: [], playing: quinn.id } });
  expect(received(await open(there, id))!.taken).toBe(true);

  await report(there, api, id);
  expect(api.reports).toEqual([sealed.secret]);
  expect(received(await open(there, id))!.reported).toBe(true);
});

test("when the server does not hear that all arrived, it is told later", async () => {
  const [{ data, marta }, there, api] = [await begun(), await device(), new PretendShares()];
  const all = await gather(data, { character: marta.id });
  const { sealed } = await pack(data, put(all, { ...chosen, messages: false }));
  await api.make(sealed.findHash, sealed.blob);
  const done = vi.spyOn(api, "done").mockRejectedValueOnce(new Error("lost"));
  const id = await take(there, api, sealed.secret);
  expect(received(await open(there, id))!.last_day).toBeNull();
  await arrive(there, api, id);
  expect(done).toHaveBeenCalledTimes(2);
  expect(received(await open(there, id))!.last_day).not.toBeNull();
  const { share } = await look(there, id);
  await keep(there, id, share, newPersona("Me", ""), []);
  const [copy] = await there.list<Piece>("character");
  expect(copy).toMatchObject({ content: { name: marta.name, creator: "someone who shared it with you" } });
});

test("a link that leads nowhere leaves nothing behind", async () => {
  const [data, api] = [await device(), new PretendShares()];
  const secret = Buffer.alloc(32, 7).toString("base64url");
  await expect(take(data, api, secret)).rejects.toThrow("not_found");
  expect(await data.list("share")).toEqual([]);
});

test("ages are asked of the people who go along, and only of them", async () => {
  const { data, story } = await begun();
  const all = await gather(data, { story: story.id });
  const names = (part: Partial<Chosen>) =>
    withoutAge(all, { ...chosen, ...part }).map(({ piece }) => piece.name);
  const cast = all.cast.filter(({ piece }) => piece.age === null).map(({ piece }) => piece.name);
  expect(names({ messages: false })).toEqual(cast);
  expect(names({})).toEqual([...cast, "Robin"]);
});

test("a branch with a hole in it is not shared as if it were whole", () => {
  const one = (id: string, after: string | null) => ({ id, after }) as SavedMessage;
  expect(branch([one("a", null), one("b", "a"), one("c", "a")], "c").map(({ id }) => id)).toEqual(["a", "c"]);
  expect(() => branch([one("b", "a")], "b")).toThrow(Incomplete);
  expect(branch([], null)).toEqual([]);
});
