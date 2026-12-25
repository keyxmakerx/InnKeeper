import { readFileSync } from "node:fs";
import { flushSync, mount, unmount } from "svelte";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { OwnPiece } from "../../protocol/OwnPiece";
import { playInn, pretendData } from "../chat/testing";
import { Taste } from "../taste/taste.svelte";
import { isNew, seen } from "./seen.svelte";
import WorthPage from "./WorthPage.svelte";

beforeAll(() => void initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") }));

test("it shows what was noticed, takes the answer, and says when nothing is left", async () => {
  localStorage.clear();
  const { data } = pretendData();
  const taste = new Taste(data);
  await taste.loaded;
  taste.notice({ code: "clues", home: false });
  await vi.waitFor(() => expect(taste.unsaved).toBe(false));
  expect(isNew(taste.waiting)).toBe(true);

  const page = mount(WorthPage, { target: document.body, props: { data } as never });
  await vi.waitFor(() => expect(document.body.textContent).toContain("You seem to enjoy:"));
  expect(document.body.textContent).not.toContain("Nothing waits for you here.");
  const no = [...document.querySelectorAll("button")].find((one) => one.textContent?.includes("Not me"));
  flushSync(() => no!.click());
  expect(document.body.textContent).toContain("Nothing waits for you here.");
  await vi.waitFor(() => expect(taste.waiting).toBeNull());
  await unmount(page);
  expect(seen.at).toBeGreaterThan(0);
  taste.close();
});

/** The page of a story in which something waits from the Scribe and from the taste. */
async function inStory(change: (inn: Awaited<ReturnType<typeof playInn>>, own: OwnPiece) => unknown) {
  const inn = await playInn();
  const taste = new Taste(inn.data);
  await taste.loaded;
  taste.notice({ code: "clues", home: false });
  await vi.waitFor(() => expect(taste.unsaved).toBe(false));
  const marta = inn.story.pieceHere(inn.who.Marta.character)!;
  const own: OwnPiece = {
    id: crypto.randomUUID(), piece: marta.id, what: "character", book: null, own_picture: false, from: null, turn: 1,
    now: { piece: { ...marta, summary: "Hid the silver key" } }, change: crypto.randomUUID(), written: 1, by: "ai",
    state: "waits", did: "updated", because: [], original: null, gone: [],
  };
  await change(inn, own);
  await inn.data.save({ id: own.id, collection: "own", parent: inn.story.id, content: own });
  const target = document.body.appendChild(document.createElement("div"));
  const page = mount(WorthPage, { target, props: { data: inn.data, story: inn.story.id } as never });
  await vi.waitFor(() => expect(target.textContent).toContain("The Scribe wasn’t sure"));
  const close = async () => {
    await unmount(page);
    taste.close();
    target.remove();
  };
  return { target, close };
}

test("in a story of the user's alone both parts wait there", async () => {
  const { target, close } = await inStory(() => {});
  await vi.waitFor(() => expect(target.textContent).toContain("You seem to enjoy:"));
  expect(target.textContent).toContain("Hid the silver key");
  await close();
});

test("in a story with others the page tells nothing of the taste", async () => {
  const { target, close } = await inStory(({ data, story }) =>
    data.save({
      collection: "together",
      parent: null,
      content: { role: "host", chat: story.id, described: [], wanted: [], people: [] },
    }),
  );
  expect(target.textContent).toContain("Hid the silver key");
  expect(target.textContent).not.toMatch(/You seem to enjoy|Your taste/);
  await close();
});

test.each(["is about a spoiler", "comes from where the user's persona was not"])("what %s is covered until they want it", async (why) => {
  const { target, close } = await inStory(async ({ story, who: { Marta } }, own) => {
    if (why === "is about a spoiler") return void ("piece" in own.now && (own.now.piece.spoiler = true));
    const said = { ...story.message({ from: Marta, name: "Marta", text: "Quiet now." }, story.branch.at(-1)!.id), present: { known: [Marta.character] } };
    await story.save([said], (now) => ({ ...now, newest: said.id }));
    own.because = [{ message: said.id, revision: said.revision }];
  });
  expect(target.textContent).toContain("A surprise");
  expect(target.textContent).not.toMatch(/silver key|Marta|Take it/);
  const show = [...target.querySelectorAll("button")].find((one) => one.textContent?.includes("Show it anyway"));
  flushSync(() => show!.click());
  expect(target.textContent).toContain("Hid the silver key");
  expect(target.textContent).toContain("Take it");
  await close();
});
