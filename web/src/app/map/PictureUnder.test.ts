import { readFileSync } from "node:fs";
import { mount, unmount } from "svelte";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { initSync } from "../../wasm/inn_wasm";
import { makePicture } from "../ai";
import { storyRecords } from "../characters/story/testing";
import { pretendData } from "../chat/testing";
import { MapPage } from "./page.svelte";
import HowDrawn from "./HowDrawn.svelte";
import PictureUnder from "./PictureUnder.svelte";

const { attic } = vi.hoisted(() => ({ attic: { own: "5d0a3f0e-6a0e-4a53-9f43-0f6d5a3c8b11" } }));

vi.mock("../ai", async (original) => ({
  ...(await original<typeof import("../ai")>()),
  makePicture: vi.fn(),
  pictureWords: async () => "Nobody under 18",
}));
vi.mock("../ai/mine.svelte", async (original) => ({
  ...(await original<typeof import("../ai/mine.svelte")>()),
  Models: class {
    ready = true;
    offered = [];
    services = [{ id: attic.own, base_url: "http://127.0.0.1:9/v1" }];
    painters = [{ name: "Brush", service: "Attic", ref: { service: attic, model: "brush" }, target: { own: this.services[0] } }];
    wantedFor() {
      return null;
    }
    close() {}
  },
}));

beforeAll(() => {
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  Element.prototype.scrollIntoView = () => {};
});
let stop = () => {};
afterEach(() => stop());

const press = async (name: string) => {
  const found = () => [...document.querySelectorAll("button")].find(({ textContent }) => textContent?.trim() === name);
  await vi.waitFor(() => expect(found(), name).toBeTruthy());
  found()!.click();
};

test("in a shared story the others are asked before a picture service hears of the map", async () => {
  const { data, store } = pretendData();
  const records = await storyRecords();
  const { id } = records.at(-1)!;
  // What the host allowed on their own does not count.
  const chat = records.at(-1)!;
  const readers: ServiceRef[] = [attic];
  const person = { player: crypto.randomUUID(), gone: false, agreed: { services: [], explicit: false } };
  const book = { role: "host", chat: id, described: [], wanted: [] as ServiceRef[], people: [person] };
  const mark = crypto.randomUUID();
  await store.saveAll([
    ...records.slice(0, -1),
    { ...chat, content: { ...(chat.content as SavedRoleplay), readers } },
    { id: mark, collection: "together", parent: null, content: book },
  ]);
  const page = new MapPage(data, id);
  await page.open();
  const shown = mount(PictureUnder, { target: document.body, props: { page, onlaid: () => {} } });
  stop = () => {
    void unmount(shown);
    page.close();
  };

  await press("Choose a picture");
  await press("Ask the others");
  const wanted = async () => {
    const item = await data.get<typeof book>(mark);
    return item?.state === "open" ? item.content.wanted : undefined;
  };
  await vi.waitFor(async () => expect(await wanted()).toEqual([attic]));
  expect(makePicture).not.toHaveBeenCalled();
});

test("the picture is only for whoever began the story, and everybody else sees the map drawn", async () => {
  const { data, store } = pretendData();
  const records = await storyRecords();
  await store.saveAll(records);
  for (const guest of [false, true]) {
    const page = new MapPage(data, records.at(-1)!.id, undefined, () => ({ guest, asked: () => ({ told: null }) }));
    await page.open();
    page.lookOnly = "painted";
    const shown = mount(HowDrawn, { target: document.body, props: { page, onlaid: () => {} } });
    stop = () => {
      void unmount(shown);
      page.close();
    };
    await vi.waitFor(() => expect(document.body.textContent).toContain("Flat, seen from above."));
    const looks = [...document.querySelectorAll<HTMLInputElement>("input[type=radio]")];
    expect(looks.map(({ value }) => value)).toEqual(["drawn", "raised", ...(guest ? [] : ["painted"])]);
    expect(looks.find(({ checked }) => checked)?.value).toBe(guest ? "drawn" : "painted");
    expect(document.body.textContent?.includes("Choose a picture")).toBe(!guest);
    expect(document.body.textContent?.includes("see the map drawn, without a picture")).toBe(!guest);
    stop();
  }
  stop = () => {};
});
