import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Scene } from "../../protocol/Scene";
import type { Section } from "../../protocol/Section";
import { initSync } from "../../wasm/inn_wasm";
import { copyExample, examples } from "../characters/examples";
import { newPersona } from "../characters/personas";
import { recordsOf } from "../characters/records";
import { screenAt } from "../shell/address";
import Begin from "./Begin.svelte";
import { toldTo } from "./begin";
import { beginningOf } from "./excerpt";
import { pretendData } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: new Uint8Array(readFileSync(file)) });
});

let leave = () => {};
afterEach(() => leave());

/** What the page says about the inn's scene after this change to it. */
async function open(change: (scene: Scene) => Partial<Scene>) {
  const { data, store } = pretendData();
  const records = recordsOf(await copyExample(examples[0]!, []));
  const last = records.pop()!;
  const before = last.content as Scene;
  const scene = { ...before, ...change(before) };
  const persona = newPersona("Sam", "Tall.");
  await store.saveAll([
    ...records,
    { ...last, content: scene },
    { id: persona.id, collection: "persona", parent: null, content: persona },
  ]);
  const page = mount(Begin, { target: document.body, props: { data, scene: scene.id } });
  leave = () => void unmount(page);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Begin the story"));
  return () => document.body.textContent!.replace(/\s+/g, " ");
}
const section = (more: Partial<Section>): Section => ({
  id: crypto.randomUUID(),
  title: "",
  text: "",
  reader: "everyone",
  locked: false,
  place: null,
  shows: null,
  ...more,
});
const LONG = `${"The bell rings and the hall fills. ".repeat(20)}Then the tide turns.`;

test("a scene with nobody in it shows its situation and its only opening", async () => {
  const text = await open(({ openings }) => ({
    cast: [],
    sections: [section({ title: "The guild", text: "It settles every quarrel." })],
    openings: [{ ...openings[0]!, title: "Rain", text: `{{user}} waits. ${LONG}`, speaker: null, stage: [] }],
  }));
  expect(text()).toContain("Nobody is in it yet. The narrator plays everybody you meet.");
  expect(text()).toContain("It settles every quarrel.");
  for (const name of ["Change it first", "Add people"]) {
    const link = [...document.querySelectorAll("a")].find((one) => one.textContent?.includes(name));
    expect(screenAt(new URL(link!.href).hash)).toMatchObject({ name: "change" });
  }
  expect(text()).toContain("Sam waits. The bell rings");
  expect(text()).not.toContain("kept from whoever plays");
  // All of a long one at a press, and back.
  expect(text()).not.toContain("the tide turns");
  const all = document.querySelector<HTMLButtonElement>('button[aria-label="Show all: Rain"]')!;
  all.click();
  flushSync();
  expect(text()).toContain("Then the tide turns.");
  all.click();
  flushSync();
  expect(text()).not.toContain("the tide turns");
});

test("nothing that somebody may not read is on the page", async () => {
  const text = await open(() => ({
    cast: [],
    narrator: { style: "none", instructions: "Mention the cellar." },
    sections: [
      section({ text: "Snow falls." }),
      section({ title: "The truth", text: "Marta did it.", reader: "narrator" }),
      section({ title: "The mark", text: "Osric knows.", reader: "character" }),
      section({ title: "My plan", text: "They all leave.", reader: "nobody" }),
    ],
  }));
  expect(text()).toContain("Snow falls.");
  expect(text()).toContain("Some of it is kept from whoever plays.");
  expect(text()).not.toMatch(/truth|Marta did it|mark|Osric knows|My plan|all leave|cellar/);
  expect(text()).toContain("nobody would answer you");
});

test("what only the narrator knows is read at a press, and then everyone can be told", async () => {
  const text = await open(() => ({
    sections: [
      section({ title: "The flood", text: "It lasts three days.", reader: "narrator" }),
      section({ title: "Secrets", text: "Marta did it.", reader: "narrator" }),
    ],
  }));
  const press = (label: string, at = 0) => {
    [...document.querySelectorAll("button")].filter((one) => one.textContent?.trim() === label)[at]!.click();
    flushSync();
  };
  expect(text()).not.toMatch(/flood|three days|Secrets|Marta did it|kept from whoever plays/);
  press("Read it", 1);
  expect(text()).toContain("Marta did it.");
  // Something that is called a secret stays one.
  expect(text()).not.toContain("Tell everyone in the story");
  press("Read it");
  expect(text()).toContain("It lasts three days.");
  press("Tell everyone in the story");
  expect(text()).toContain("Everyone in the story is told this.");
  press("Take it back");
  expect(text()).not.toContain("Everyone in the story is told this.");
  expect(text()).toContain("Tell everyone in the story");
});

test("only the texts that were picked are for everyone, and the scene keeps them as they are", () => {
  const all = [
    section({ title: "The storm", reader: "narrator" }),
    section({ title: "Her secret", reader: "narrator" }),
    section({ title: "Geheimnis", reader: "narrator" }),
    section({ title: "My plan", reader: "nobody" }),
    section({ title: "The road", reader: "narrator" }),
  ];
  const readers = toldTo(all, all.slice(0, 4).map(({ id }) => id)).map(({ reader }) => reader);
  expect(readers).toEqual(["everyone", "narrator", "narrator", "nobody", "narrator"]);
  expect(all[0]!.reader).toBe("narrator");
});

test("of several openings the chosen one can be read whole", async () => {
  const text = await open(({ openings }) => ({
    openings: [
      { ...openings[0]!, id: crypto.randomUUID(), title: "Rain", text: LONG },
      { ...openings[0]!, id: crypto.randomUUID(), title: "Snow", text: "It snows." },
    ],
  }));
  expect(text().match(/The bell rings/g)).toHaveLength(5);
  document.querySelector<HTMLButtonElement>('button[aria-label="Show all: Rain"]')!.click();
  flushSync();
  expect(text()).toContain("Then the tide turns.");
  document.querySelector<HTMLInputElement>('input[type="radio"][aria-labelledby$="-1"]')!.click();
  flushSync();
  expect(text()).not.toContain("the tide turns");
  expect(document.querySelector('button[aria-label^="Show all: Snow"]')).toBeNull();
});

test("a text ends after a word, and only if that hides something worth a press", () => {
  expect(beginningOf(LONG)).toMatch(/ (?:rings|The|bell|and|the|hall|fills\.)…$/);
  expect(beginningOf("a".repeat(490))).toBeUndefined();
  expect([...beginningOf("🦉".repeat(900))!]).toHaveLength(421);
});
