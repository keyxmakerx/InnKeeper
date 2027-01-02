import { expect, type Page, test } from "@playwright/test";
import type { Data } from "../src/app/data";
import type { SavedRoleplay } from "../src/protocol/SavedRoleplay";
import { button } from "./account/people";
import { allow, newest, play, quiet, service, withService, write, YOURS } from "./chat/play";
import { say } from "./chat/service";
import { expectAccessible } from "./gallery/checks";

withService();

/** Everybody is grown, and Marta is alone with Sam. */
async function grownAndAlone(page: Page) {
  await page.evaluate(async () => {
    const { data } = window as unknown as { data: Data };
    for (const collection of ["character", "persona"] as const)
      for (const one of await data.list(collection))
        if (one.state === "open") await data.save({ id: one.id, collection, content: { ...(one.content as object), age: 36 } });
    for (const one of await data.list("chat")) {
      if (one.state !== "open") continue;
      const now = one.content as SavedRoleplay;
      const cast = now.cast.map((who, at) => ({ ...who, place: at ? ("away" as const) : ("stage" as const) }));
      const content = { ...now, level: "edge", cast, turns: { ...now.turns, most: 1 }, narrator: { ...now.narrator, style: "none" } };
      await data.save({ id: one.id, collection: "chat", content });
    }
  });
}
const heard = () => service.asked.at(-1)!.messages.map(({ content }) => content).join("\n");

test("what the menus hold reaches the one it is for, a theme waits for a yes, and the word ends it", async ({ page }) => {
  test.slow();
  page.setDefaultTimeout(8_000);
  await play(page);
  await grownAndAlone(page);
  const story = page.url().slice(page.url().indexOf("#"));
  await page.goto("/#/settings/nsfw");
  await page.getByLabel("A word of your own that ends it too").fill("Thimble");
  await button(page, "Add").click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Pet name");
  await page.getByRole("textbox", { name: "What it says" }).fill("They call me little sparrow.");
  await page.getByRole("switch", { name: "Every time" }).check();
  // At once, while the last of it is still to be saved.
  await page.goto("/#/settings/edge");
  await expect(page.getByRole("link", { name: /^Your own fields/ })).toContainText("1 field from NSFW");
  await page.getByLabel("Another one").fill("A game with rules");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "A game with rules" })).toBeVisible();

  await page.goto(`/${story}`);
  service.answers = [say("She kisses him back.", YOURS)];
  await write(page, "I kiss her.");
  await allow(page);
  await expect(newest(page)).toContainText("kisses him back");
  await quiet(page);
  expect(heard()).toContain("little sparrow");
  expect(heard()).not.toMatch(/game with rules|Thimble/);
  const worth = page.getByRole("link", { name: /Something is worth a look$/ });
  await expect(worth).toHaveCount(0);

  // Once it has been quiet for a while.
  for (let at = 1; at < 7; at++) {
    service.answers = [say(`“The snow lies ${at} feet deep.”`, YOURS)];
    await write(page, `“How deep is the snow? ${at}”`);
    await expect(newest(page)).toContainText(`${at} feet`);
    await quiet(page);
  }
  await expect(worth).toBeVisible();
  await button(page, "Turns and settings").click();
  await page.getByRole("link", { name: /^Worth a look/ }).click();
  await expect(page.getByText("A game with rules")).toBeVisible();
  await expectAccessible(page);
  await button(page, "Yes, in this story").click();
  await expect(page.getByText("A game with rules")).toBeHidden();
  await page.getByRole("link", { name: "Back to the story" }).click();

  // It takes turns with the rest, so not every reply is told of it.
  const told: boolean[] = [];
  for (let at = 1; at < 5; at++) {
    service.answers = [say(`She smiles. ${at}`, YOURS)];
    await write(page, "I kiss her again.");
    await expect(newest(page)).toContainText(`She smiles. ${at}`);
    await quiet(page);
    expect(heard()).toContain("little sparrow");
    told.push(heard().includes("game with rules"));
  }
  expect(told.filter(Boolean)).toHaveLength(1);

  service.answers = [say("She lets go.", YOURS)];
  await write(page, "Thimble.");
  await expect(newest(page)).toContainText("She lets go");
  await quiet(page);
  expect(heard()).toContain("has just said no");
  expect(heard()).not.toMatch(/little sparrow|game with rules/);
  // No helper hears of any of it.
  expect(JSON.stringify([service.read, service.remembering, service.over, service.noticing, service.questions, service.directing])).not.toMatch(
    /little sparrow|game with rules/,
  );
});
