import { expect, type Page, test } from "@playwright/test";
import { expectAccessible, open, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8091" });

const screens = ["library", "item-circus", "gate-manor", "publish", "share", "receive", "assistant", "pictures", "memory", "scribe", "scribe-history", "personas", "security", "conflict", "sent", "ledger", "clothes"];
const go = (page: Page, screen: string) => open(page, `/?screens#${screen}`);

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${size}, ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });
      for (const screen of screens) {
        test(`${screen} is readable, labelled and fits`, async ({ page }) => {
          const problems = await go(page, screen);
          await expectAccessible(page);
          expect(await page.locator("main").evaluate((main) => main.scrollWidth - main.clientWidth)).toBe(0);
          expect(problems).toEqual([]);
        });
      }

      test("what unfolds and what comes up is readable too", async ({ page }) => {
        await go(page, "memory");
        await page.getByRole("button", { name: /^Ivo promised/ }).click();
        await expect(page.getByRole("group", { name: "Who knows it" })).toBeVisible();
        await expectAccessible(page);

        await go(page, "scribe");
        await page.getByRole("button", { name: /^Written down: Wren/ }).click();
        await page.getByRole("button", { name: "Undo: Lore: The mill bridge" }).click();
        await expectAccessible(page);

        await go(page, "scribe-history");
        await page.getByRole("button", { name: /^The Scribe wasn’t sure/ }).click();
        await page.getByRole("button", { name: /^Everything the Scribe changed/ }).click();
        await expectAccessible(page);
        expect(await page.locator("main").evaluate((main) => main.scrollWidth - main.clientWidth)).toBe(0);

        await go(page, "library");
        await page.getByRole("button", { name: /^You see SFW/ }).click();
        await expectAccessible(page);

        await go(page, "personas");
        await page.getByRole("button", { name: "You play Mara. Change" }).click();
        await expectAccessible(page);

        await go(page, "assistant");
        await page.getByRole("button", { name: "Rewrite one section" }).click();
        await page.getByRole("button", { name: "Change Appearance" }).click();
        await expectAccessible(page);

        await go(page, "conflict");
        await page.getByRole("button", { name: "Take all: On your phone" }).click();
        await expectAccessible(page);

        await go(page, "ledger");
        await page.getByRole("button", { name: /^Wren/ }).click();
        await page.getByRole("button", { name: "Outfits" }).click();
        await page.getByRole("button", { name: "Put on Midwinter feast" }).click();
        await page.getByRole("radio", { name: "A number" }).check();
        await expectAccessible(page);

        await go(page, "clothes");
        await page.getByRole("button", { name: /^On the road/ }).click();
        await page.getByRole("button", { name: /^Wool scarf/ }).click();
        await expectAccessible(page);

        await go(page, "publish");
        await page.getByRole("radio", { name: "Edge" }).check();
        await expectAccessible(page);
      });
    });
  }
}

test("each part of a draft is kept or left by keyboard, and can be taken back", async ({ page }) => {
  await go(page, "assistant");
  await page.getByRole("button", { name: "Make a character with me" }).click();
  await page.getByRole("button", { name: "A rival" }).click();
  await page.getByRole("button", { name: "Their voice" }).click();
  const draft = page.getByRole("region", { name: "Draft: Sister Odile" });
  await draft.getByRole("button", { name: "Throw away Appearance" }).focus();
  await page.keyboard.press("Enter");
  await expect(draft.getByText("flour on a grey habit")).toHaveCount(0);
  const undo = draft.getByRole("button", { name: "Thrown away. Undo" });
  await expect(undo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(draft.getByText("flour on a grey habit")).toBeVisible();

  await draft.getByRole("button", { name: "Change How they talk" }).click();
  await draft.getByRole("textbox", { name: "How they talk, draft" }).fill("Loudly.");
  await draft.getByRole("button", { name: "Keep How they talk" }).click();
  await expect(draft.getByText("Loudly.")).toBeVisible();
  await draft.getByRole("button", { name: "Throw the rest away" }).click();
  await expect(draft.getByText("Thrown away. Undo")).toHaveCount(3);
  await expect(draft.getByText("Kept. Undo")).toHaveCount(1);
});

test("hidden themes and levels change what the library shows", async ({ page }) => {
  await go(page, "library");
  await expect(page.getByRole("link", { name: /Kaelen Voss/ })).toHaveCount(0);
  await page.getByRole("button", { name: /^You see SFW/ }).click();
  await page.getByRole("switch", { name: "NSFW" }).check();
  await page.getByRole("switch", { name: "Edge" }).check();
  await page.getByRole("button", { name: "Show 16 things" }).click();
  await expect(page.getByRole("link", { name: /Kaelen Voss/ })).toBeVisible();
  const card = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: /Kaelen Voss/ }) });
  await expect(card.getByText(/^(NSFW|Edge)$/)).toBeVisible();
  // Its theme "captivity" is still on the list of hidden ones.
  await expect(page.getByRole("link", { name: /Hollis Manor/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "You see SFW, NSFW, Edge. 1 hidden" })).toBeFocused();
});

test("an adult story needs an age for everyone", async ({ page }) => {
  await go(page, "publish");
  await page.getByRole("radio", { name: "NSFW" }).check();
  const age = page.getByLabel("Age of Tam");
  const publish = page.getByRole("button", { name: "Publish", exact: true });
  await page.getByLabel("I have looked through it").check();
  await page.getByLabel(/^Everyone in it is an adult/).check();
  for (const typed of ["", "17", "18.5", "-20", "old"]) {
    await age.fill(typed);
    await expect(age).toHaveAttribute("aria-invalid", "true");
    await expect(publish).toBeDisabled();
  }
  await age.fill("18");
  await expect(publish).toBeEnabled();
});

test("a conflict is settled by choosing each part", async ({ page }) => {
  await go(page, "conflict");
  const line = page.getByRole("group", { name: "In one line" });
  await expect(line.locator("mark")).toHaveText(["hard to lie to.", "and a very long memory."]);
  await line.getByRole("radio", { name: /^On your phone/ }).check();
  await expect(page.getByText("2 still to choose")).toBeVisible();
  await page.getByRole("group", { name: "How she talks" }).getByRole("radio", { name: "Keep both, one after the other" }).check();
  await page.getByRole("group", { name: "How important she is" }).getByRole("radio", { name: /^On this computer/ }).check();
  await page.getByRole("button", { name: "Keep these" }).click();
  await expect(page.getByRole("heading", { name: "Wren is whole again" })).toBeVisible();
});

test("a picture is made, stopped, chosen or brought in", async ({ page }) => {
  await go(page, "pictures");
  await page.getByRole("button", { name: "Paint it with Painter at home" }).click();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("Use a picture of your own")).toBeVisible();
  await page.getByRole("button", { name: "Paint it with Painter at home" }).click();
  await page.getByRole("button", { name: "Another" }).click();
  await expect(page.getByRole("img", { name: "Number 2 of 2" })).toBeVisible();
  await page.getByRole("button", { name: "Number 1" }).click();
  await expect(page.getByRole("img", { name: "Number 1 of 2" })).toBeVisible();
  await page.getByLabel("Use a picture of your own").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(page.getByText("your picture stands here now")).toHaveCount(0);
  await page.getByLabel("Use a picture of your own").setInputFiles({ name: "face.png", mimeType: "image/png", buffer: Buffer.from("x") });
  await expect(page.getByText("your picture stands here now")).toBeVisible();
});

test("answering as the one who was asked changes who is played", async ({ page }) => {
  await go(page, "personas");
  await expect(page.getByPlaceholder("What does Mara do?")).toBeVisible();
  await page.getByRole("button", { name: "Answer as Tam" }).click();
  await expect(page.getByPlaceholder("What does Tam do?")).toBeVisible();
  await expect(page.getByText("Ivo asks Tam")).toHaveCount(0);
  await page.getByRole("button", { name: "You play Tam. Change" }).click();
  await expect(page.getByRole("button", { name: /^Tam/ })).toHaveAttribute("aria-current", "true");
  await page.getByRole("radio", { name: "Leaves" }).first().check();
  await expect(page.getByText("Does not see what happens meanwhile.").first()).toBeVisible();
});

test("what the Scribe did is taken back and brought back by keyboard", async ({ page }) => {
  await go(page, "scribe");
  await page.getByRole("button", { name: /^Written down: Wren’s apron is off and 3 more/ }).focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog", { name: "Written down just now" });
  await panel.getByRole("button", { name: "Undo: Lore: The mill bridge" }).focus();
  await page.keyboard.press("Enter");
  const again = panel.getByRole("button", { name: "Bring back: Lore: The mill bridge" });
  await expect(again).toBeFocused();
  await expect(panel.getByText("Taken back. It is as it was before.")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(panel.getByText("Added below your text, only in this story.")).toBeVisible();
});

test("the Scribe's changes stand by date, fifty at a time, and can be narrowed", async ({ page }) => {
  await go(page, "scribe-history");
  await page.getByRole("button", { name: "Everything the Scribe changed 66" }).click();
  await expect(page.getByRole("region", { name: "Yesterday" }).getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Undo: Lore: The ferry" })).toHaveCount(0);
  await expect(page.locator("li time")).toHaveCount(50);
  await page.getByRole("button", { name: "Show more" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("li time")).toHaveCount(66);
  await expect(page.getByText("That is all of them.")).toBeFocused();
  await page.getByRole("radio", { name: "Lore" }).check({ force: true });
  await expect(page.locator("li time")).toHaveCount(23);
});

test("what the Scribe wasn't sure about can be answered or left, and the keyboard keeps its place", async ({ page }) => {
  await go(page, "scribe-history");
  await page.getByRole("button", { name: /^The Scribe wasn’t sure/ }).click();
  await page.getByRole("article", { name: "Do these say the same thing?" }).getByRole("button", { name: "They are two things" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Nothing was changed/)).toBeFocused();
  await page.getByRole("button", { name: "Leave them all as they are" }).click();
  await expect(page.getByText("Nothing is open with the Scribe any more.")).toBeFocused();
});

test("a face shows only what that person knows", async ({ page }) => {
  await go(page, "memory");
  await page.getByRole("group", { name: "Who remembers" }).getByRole("button", { name: "Tam" }).click();
  await expect(page.getByText("The cellar window is broken from the inside.")).toBeVisible();
  await expect(page.getByText(/^Ivo promised Mara/)).toHaveCount(0);
});

test("a memory is corrected, kept from change, told and undone", async ({ page }) => {
  await go(page, "memory");
  const line = (start: RegExp) => page.locator(".row").filter({ has: page.getByRole("button", { name: start }) });

  // A change to a locked memory waits, and answering it keeps the keyboard inside.
  await page.getByRole("button", { name: /^Wren cannot be lied to/ }).click();
  const charm = line(/^Wren cannot be lied to/);
  await charm.getByRole("button", { name: "Take it over" }).press("Enter");
  const words = charm.getByRole("textbox", { name: "What is remembered" });
  await expect(words).toHaveValue("Wren cannot be lied to while she wears the charm, or sleeps.");
  await expect(words).toBeFocused();
  await words.press("End");
  await words.pressSequentially(" Ever.");
  await expect(page.getByRole("button", { name: /or sleeps\. Ever\..*in your words/ })).toBeVisible();

  await charm.getByRole("textbox", { name: "In a word or two" }).fill("The charm");
  await expect(page.getByRole("button", { name: /Ever\..*The charm · Day 1/ })).toBeVisible();

  // Somebody who was not there is told only after a yes.
  await page.getByRole("button", { name: /^Tam’s left hand/ }).click();
  const hand = line(/^Tam’s left hand/);
  await expect(hand.getByRole("button", { name: "Ivo", exact: true })).toHaveAttribute("aria-pressed", "false");
  await hand.getByRole("button", { name: "Yes, Ivo knows" }).click();
  await expect(hand.getByRole("button", { name: "Ivo", exact: true })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: /^Ottoline trusts Wren again/ }).click();
  await page.getByRole("button", { name: "How it changed (2)" }).click();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Undo: Ottoline trusts Wren again, a little." }).last().click();
  await expect(page.getByRole("button", { name: /^Ottoline does not trust Wren/ })).toBeVisible();
  await page.getByRole("button", { name: /^Bring back: / }).click();
  await expect(page.getByRole("button", { name: /^Ottoline trusts Wren again/ })).toBeVisible();

  // Thirty messages cannot be hidden with one press.
  await line(/^Ottoline trusts Wren again/).getByRole("button", { name: "Delete", exact: true }).click();
  const question = page.getByRole("dialog", { name: "Delete this memory?" });
  await expect(question.getByText("It came from 30 messages")).toBeVisible();
  await expect(question.getByRole("button", { name: /Hide the message/ })).toHaveCount(0);
  await question.getByRole("button", { name: "Cancel" }).click();

  const key = line(/^The brass key opens/);
  await key.getByRole("button", { name: /told to nobody for now/ }).click();
  await key.getByRole("button", { name: "Read it again" }).click();
  await expect(key.getByText("Nobody is told this for now")).toHaveCount(0);

  await page.getByRole("group", { name: "Who remembers" }).getByRole("button", { name: "Ivo" }).click();
  await expect(page.getByRole("button", { name: /^Ottoline trusts Wren/ })).toHaveCount(0);
});

test("a person writes and deletes a memory", async ({ page }) => {
  await go(page, "memory");
  await page.getByRole("button", { name: "Write one yourself" }).click();
  const sheet = page.getByRole("dialog", { name: "Write a memory" });
  await expect(sheet.getByRole("button", { name: "Remember it" })).toBeDisabled();
  await sheet.getByRole("textbox", { name: "What should be remembered" }).fill("The cat is called Admiral.");
  await sheet.getByRole("button", { name: "Tam", exact: true }).click();
  await expectAccessible(page);
  await sheet.getByRole("button", { name: "Remember it" }).click();
  const cat = page.getByRole("button", { name: /^The cat is called Admiral/ });
  await cat.click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  // Nothing in the story led to it, so there is no message to hide.
  await page.getByRole("dialog", { name: "Delete this memory?" }).getByRole("button", { name: "Delete it" }).click();
  await expect(cat).toHaveCount(0);
});

test("an outfit is put on, taken back and saved under a name", async ({ page }) => {
  await go(page, "ledger");
  await page.getByRole("button", { name: /^Wren/ }).click();
  await page.getByRole("button", { name: "Outfits" }).click();
  await page.getByRole("button", { name: "Put on Midwinter feast" }).press("Enter");
  await expect(page.getByRole("button", { name: /^Gold belt/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Linen apron/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to what was worn before" }).click();
  await expect(page.getByRole("button", { name: /^Linen apron/ })).toBeVisible();

  const name = page.getByRole("textbox", { name: "Save what Wren wears now as" });
  await name.fill("behind the BAR");
  await expect(page.getByText("This replaces the outfit of that name.")).toBeVisible();
  await name.fill("Tonight");
  await name.press("Enter");
  await expect(page.getByText("Saved as “Tonight”.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Put on Tonight" })).toBeVisible();
});

test("a line can hold a number", async ({ page }) => {
  await go(page, "ledger");
  await page.getByRole("button", { name: /^Ivo/ }).click();
  await page.getByRole("radio", { name: "A number" }).check();
  await page.getByRole("textbox", { name: "Add a line" }).fill("Health");
  await page.getByRole("spinbutton", { name: "The most it can be" }).fill("80");
  await page.getByRole("spinbutton", { name: "It begins at" }).fill("200");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Health/ })).toHaveText(/80 of 80/);
  await page.getByRole("button", { name: /^Health/ }).click();
  await expect(page.getByRole("switch", { name: "Lock" })).toBeVisible();
  const seen = page.getByText("Anyone who is there sees it.", { exact: true });
  await expect(seen).toBeVisible();
  await page.getByRole("switch", { name: "Only Ivo and the narrator know" }).click();
  await expect(seen).toHaveCount(0);
});

test("what a story begins with has no lock", async ({ page }) => {
  await go(page, "clothes");
  const begins = page.getByRole("article", { name: /begins a story$/ });
  await begins.getByRole("textbox", { name: "Add a line" }).fill("Mood");
  await begins.getByRole("button", { name: "Add", exact: true }).click();
  await expect(begins.getByRole("button", { name: "Remove mood" })).toBeVisible();
  await expect(begins.getByRole("switch", { name: "Lock" })).toHaveCount(0);
});

test("a character's outfits are changed on their page", async ({ page }) => {
  await go(page, "clothes");
  await page.getByRole("textbox", { name: "Add an outfit" }).fill("Festival");
  await page.keyboard.press("Enter");
  const festival = page.locator(".row").filter({ has: page.getByRole("button", { name: /^Festival/ }) });
  await festival.getByRole("button", { name: "Add a piece" }).click();
  const piece = festival.getByRole("textbox", { name: "What it is" });
  await expect(piece).toBeFocused();
  await piece.fill("Paper crown");
  await piece.press("Enter");
  await expect(page.getByRole("button", { name: "Festival Paper crown" })).toBeVisible();
  await page.getByRole("textbox", { name: "Add an outfit" }).fill("festival");
  await expect(page.getByText("There is one of that name already.")).toBeVisible();
  await festival.getByRole("button", { name: "Delete this outfit" }).click();
  await expect(festival).toHaveCount(0);
});

test("a hidden piece stays on under an outfit, and out of a saved one", async ({ page }) => {
  await go(page, "ledger");
  await page.getByRole("button", { name: /^Ivo/ }).click();
  await page.getByRole("button", { name: "Outfits" }).click();
  await page.getByRole("button", { name: "Put on Out in the snow" }).click();
  await expect(page.getByRole("button", { name: /^Leather gloves/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Thin knife/ })).toBeVisible();
  await page.getByRole("textbox", { name: "Save what Ivo wears now as" }).fill("Tonight");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Put on Tonight" }) }).last()).toHaveText(/TonightWhite shirt, black waistcoat, long coat, leather gloves\s*Put on/);
});
