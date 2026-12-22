import { expect, type Page, test } from "@playwright/test";
import { expectAccessible, open, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8091" });

const screens = ["library", "item-circus", "gate-manor", "publish", "share", "receive", "assistant", "pictures", "memory", "personas", "security", "conflict", "sent"];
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

test("a face shows only what that person knows", async ({ page }) => {
  await go(page, "memory");
  await page.getByRole("group", { name: "Who remembers" }).getByRole("button", { name: "Tam" }).click();
  await expect(page.getByText("The cellar window is broken from the inside.")).toBeVisible();
  await expect(page.getByText(/^Ivo promised Mara/)).toHaveCount(0);
});
