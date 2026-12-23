import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { ModelRef } from "../../protocol/ModelRef";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { initSync } from "../../wasm/inn_wasm";
import { AiError, makePicture } from "../ai";
import type { Choice, Models } from "../ai/mine.svelte";
import Paint, { type Subject } from "./Paint.svelte";

vi.mock("../ai", async (original) => ({
  ...(await original<typeof import("../ai")>()),
  makePicture: vi.fn(),
  pictureWords: async () => "Nobody under 18",
}));
vi.mock("./pictures.svelte", async (original) => ({
  ...(await original<typeof import("./pictures.svelte")>()),
  redraw: async (file: Blob) => new Uint8Array(await file.arrayBuffer()),
}));

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
Element.prototype.scrollIntoView = () => {};

const painting = vi.mocked(makePicture);
beforeEach(() => {
  let at = 0;
  URL.createObjectURL = () => `blob:${at++}`;
  URL.revokeObjectURL = vi.fn();
  painting.mockReset();
  painting.mockImplementation(async () => new Blob(["painted"]));
});
let stop = () => {};
afterEach(() => stop());

const service: ServiceRef = { own: crypto.randomUUID() };
const painter = {
  name: "Brush",
  service: "Attic",
  ref: { service, model: "brush" },
  target: { own: { base_url: "http://127.0.0.1:9/v1" } },
} as Choice;

/** `usual` is the model that the user picked for pictures, which may be gone. */
function show(subject: Partial<Subject> = {}, allow = true, usual: ModelRef | null = null) {
  const readers: ServiceRef[] = [];
  const onkeep = vi.fn(async (_picture: Uint8Array, _words: string) => {});
  const page = mount(Paint, {
    target: document.body,
    props: {
      subject: { title: "A door", shape: "wide", people: [], ...subject },
      models: {
        painters: [painter],
        ready: true,
        wantedFor: () => usual,
        forJob: () => undefined,
      } as unknown as Models,
      get readers() {
        return [...readers];
      },
      inStory: true,
      onallow: async (one: ServiceRef) => {
        await settle();
        if (allow) readers.push(one);
      },
      onkeep,
      onclose: () => {},
    },
  });
  stop = () => void unmount(page);
  flushSync();
  return { onkeep };
}
const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((done) => setTimeout(done));
  flushSync();
};
async function bring() {
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  const file = new File(["mine"], "door.png", { type: "image/png" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
}
const text = () => document.body.textContent!.replace(/\s+/g, " ");
async function press(name: string) {
  const all = [...document.querySelectorAll("button")];
  all.find((one) => one.textContent!.includes(name))!.click();
  await settle();
}
async function type(label: string, words: string) {
  const named = [...document.querySelectorAll("label")].find((one) => one.textContent!.includes(label))!;
  const field = document.getElementById(named.htmlFor) as HTMLTextAreaElement;
  field.value = words;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
}

test("the picture service is allowed first, and what it was told is kept with the picture", async () => {
  const { onkeep } = show();
  expect(text()).toContain("New for this story");
  await type("What Attic is told", "A low door.");
  await press("Allow and paint with Attic");
  await settle();
  expect(painting).toHaveBeenCalledTimes(1);
  const [, asked, readers] = painting.mock.calls[0]!;
  expect(asked).toEqual({ description: "A low door.", shape: "wide", intimate: false });
  expect(readers).toEqual([service]);
  await type("What Attic is told", "Something else.");
  await press("Keep this one");
  expect(onkeep).toHaveBeenCalledWith(expect.any(Uint8Array), "A low door.");
});

test("nothing is asked for once the sheet is closed while a permission is saved", async () => {
  show();
  await type("What Attic is told", "A low door.");
  const pressed = press("Allow and paint with Attic");
  stop();
  stop = () => {};
  await pressed;
  await settle();
  expect(painting).not.toHaveBeenCalled();
});

test("a program that writes descriptions down is used only if the user says so", async () => {
  painting.mockImplementation(async (_target, _picture, _readers, { anyway } = {}) => {
    if (!anyway) throw new AiError("keeps_record");
    return new Blob(["painted"]);
  });
  show();
  await type("What Attic is told", "A low door.");
  await press("Allow and paint with Attic");
  await settle();
  expect(text()).toContain("It writes down what you ask for");
  await press("Paint it anyway");
  await settle();
  expect(painting.mock.calls.map(([, , , how]) => how?.anyway)).toEqual([false, true]);
  expect(text()).toContain("Keep this one");
});

test("a picture of one's own asks what it shows, where that is wanted", async () => {
  const { onkeep } = show({ asksWhatItShows: true });
  await bring();
  expect(onkeep).not.toHaveBeenCalled();
  await type("What it shows", " The door of the inn ");
  await press("Keep this one");
  expect(onkeep).toHaveBeenCalledWith(expect.any(Uint8Array), "The door of the inn");
  stop();

  const other = show();
  await bring();
  expect(other.onkeep).toHaveBeenCalledWith(expect.any(Uint8Array), "");
  expect(painting).not.toHaveBeenCalled();
});

test("each picture of one's own keeps its own words", async () => {
  const { onkeep } = show({ asksWhatItShows: true });
  await bring();
  await type("What it shows", "The door of the inn");
  await bring();
  await type("What it shows", "The stairs");
  document.querySelector<HTMLButtonElement>('[aria-label="Number 1"]')!.click();
  await settle();
  await press("Keep this one");
  expect(onkeep).toHaveBeenCalledWith(expect.any(Uint8Array), "The door of the inn");
});

test("a painter that was picked and is gone is not replaced", async () => {
  show({}, true, { service: { own: crypto.randomUUID() }, model: "easel" });
  expect(text()).toContain("The one that usually paints is not there.");
  expect(text()).not.toContain("paint with Attic");
  expect(painting).not.toHaveBeenCalled();
});
