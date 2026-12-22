import { flushSync, mount, unmount } from "svelte";
import { expect, test } from "vitest";
import type { LedgerPage } from "./ledger";
import LedgerSheet from "./LedgerSheet.svelte";
import Wardrobe from "./Wardrobe.svelte";

const none = () => {};
const field = (label: string) =>
  [...document.querySelectorAll("label")].find((one) => one.textContent?.trim() === label)!
    .control as HTMLInputElement;

function type(label: string, text: string) {
  const input = field(label);
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
}
const press = (name: RegExp) => {
  [...document.querySelectorAll("button")].find((one) => name.test(one.textContent!))!.click();
  flushSync();
};

const page = (): LedgerPage => ({
  who: { id: "a", name: "Wren" },
  place: "The hall",
  lines: [
    { id: "doing", name: "Doing", text: "" },
    { id: "clothing", name: "Clothing", pieces: [{ id: "b", name: "", state: "worn" }] },
  ],
});

test("what is typed in the Ledger stays when the page is drawn again", async () => {
  const props = $state({ page: page(), onchange: none, onremove: none, onallow: none });
  const sheet = mount(LedgerSheet, { target: document.body, props });
  flushSync();
  for (const [row, label] of [[/^\s*Doing/, "Doing"], [/New piece/, "What it is"]] as const) {
    press(row);
    type(label, "Apron");
    props.page = page();
    flushSync();
    expect(field(label).value).toBe("Apron");
  }
  await unmount(sheet);
});

test("so does the name of an outfit", async () => {
  const outfits = () => [{ id: "a", name: "Kitchen", pieces: [] }];
  const props = $state({ outfits: outfits(), onchange: none, onremove: none });
  const wardrobe = mount(Wardrobe, { target: document.body, props });
  flushSync();
  press(/Kitchen/);
  type("Name of this outfit", "Festival");
  props.outfits = outfits();
  flushSync();
  expect(field("Name of this outfit").value).toBe("Festival");
  await unmount(wardrobe);
});
