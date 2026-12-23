import { readFileSync } from "node:fs";
import { flushSync, mount, unmount } from "svelte";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { Written } from "../characters/collection/files";
import { playInn } from "../chat/testing";
import SaveAsText from "./SaveAsText.svelte";

const saved = vi.hoisted((): { files: Written[] } => ({ files: [] }));
vi.mock("../characters/collection/files", async (original) => ({
  ...(await original<object>()),
  download: (file: Written) => void saved.files.push(file),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  initSync({ module: readFileSync("src/wasm/inn_wasm_bg.wasm") });
});

test("what happened without one's own is covered in the file too", async () => {
  const { story, data, who } = await playInn();
  const { Marta } = who;
  const say = async (text: string, known: string[]) => {
    const said = { ...story.message({ from: Marta, name: "Marta", text }, story.branch.at(-1)!.id), present: { known } };
    await story.save([said], (now) => ({ ...now, newest: said.id }));
  };
  const { playing } = story.saved!;
  await say("The key lies under the third step.", [Marta.character]);
  await say("Supper is ready.", [Marta.character, playing]);

  const props = { data, story: story.id, onclose: () => {} };
  const page = mount(SaveAsText, { target: document.body, props });
  const press = (name: string) => {
    const found = [...document.querySelectorAll("button")].find((one) => one.textContent?.includes(name));
    flushSync(() => found!.click());
  };
  press("Save the file");
  await vi.waitFor(() => expect(saved.files).toHaveLength(1));
  const text = await saved.files[0]!.file.text();
  expect(text).toContain("Supper is ready.");
  expect(text).toContain("A part that is covered for you.");
  expect(text).not.toContain("third step");
  await unmount(page);
});
