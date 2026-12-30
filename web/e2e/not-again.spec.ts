import { expect, type Page, test } from "@playwright/test";
import { looks } from "../src/ui/theme";
import { button } from "./account/people";
import { touch } from "./chat/line";
import { allow, box, newest, play, quiet, said, service, withService, write, YOURS } from "./chat/play";
import { say } from "./chat/service";
import { cutOff, expectAccessible, settled, sizes } from "./gallery/checks";

withService();

const row = (page: Page) => button(page, "Not again");
const title = (page: Page) => page.getByRole("heading", { level: 1, name: "Words you’re tired of" });
const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/not-again-${name}.png` });
};

test("tired words are picked in a reply, cut from the next, and can be taken back", async ({ page }) => {
  test.slow();
  const sent: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(service.address)) sent.push(request.postDataBuffer()?.toString("latin1") ?? "");
  });
  await play(page);
  service.answers = [
    say("She looks up. “For you? I’ve got ten.” She waves. “No, wait. Sit.”", YOURS),
    say("“For you? Always.” She pours. “This came for you on Saturday.”", YOURS),
    say("“For you? Soup.”", YOURS),
  ];
  await write(page, "Marta, have you got a minute?");
  await allow(page);
  await expect(newest(page)).toContainText("Sit.");
  await quiet(page);

  await touch(page);
  await expect(page.getByText("Cut:")).toHaveCount(0);
  await row(page).click();
  const chip = page.getByRole("button", { name: "“For you?”" });
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  // A no is never offered.
  await expect(page.getByRole("button", { name: /^“/ })).toHaveCount(1);
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  const told = page.getByText("From now on InnKeeper cuts “For you” when somebody opens with it, in all your stories.");
  await expect(told).toBeVisible();
  for (const [name, size] of Object.entries(sizes)) {
    await page.setViewportSize(size);
    await settled(page);
    await expect(told).toBeInViewport();
    expect(await cutOff(page)).toEqual([]);
    await expectAccessible(page);
    await picture(page, `picked-${name}`);
  }
  await button(page, "Undo").click();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await chip.click();
  await page.keyboard.press("Escape");
  // What is there already stays as it is.
  await expect(newest(page)).toContainText("“For you? I’ve got ten.”");

  await write(page, "For you I would wait.");
  await expect(newest(page)).toContainText("“Always.” She pours. “This came for you on Saturday.”");
  await quiet(page);
  const read = service.asked.at(-1)!.messages.map(({ content }) => content).join("\n");
  expect(read).toContain("For you I would wait.");
  expect(read).not.toMatch(/not again|tired/i);
  await touch(page);
  const cut = page.getByText("Cut: “For you?”");
  await expect(cut).toBeVisible();
  await row(page).click();
  await expect(page.getByText("There is nothing to cut here.")).toBeVisible();
  await expectAccessible(page);
  await picture(page, "cut");
  await button(page, "Your list").click();

  await expect(title(page)).toBeVisible();
  await expect(page.getByText("1 of 30")).toBeVisible();
  await button(page, "Take out “For you”").click();
  await expect(page.getByText("Nothing here yet.")).toBeVisible();
  await page.goBack();
  await expect(box(page)).toBeVisible();
  // It is still told after a visit to another page, and gone once the page is loaded again.
  await touch(page);
  await expect(cut).toBeVisible();
  await page.keyboard.press("Escape");
  await write(page, "And for Pip?");
  await expect(newest(page)).toContainText("“For you? Soup.”");
  await quiet(page);
  await page.reload();
  await touch(page, page.getByRole("article").filter({ hasText: "Always." }));
  await expect(row(page)).toBeVisible();
  await expect(cut).toHaveCount(0);
  expect(sent.join()).not.toMatch(/for you/i);
  expect(said.join()).not.toMatch(/for you/i);
});

test("words that stand alone go if the same character speaks on, and stay if they don't", async ({ page }) => {
  await play(page);
  await page.goto("/#/settings/tired");
  const field = page.getByRole("textbox", { name: "Add words" });
  for (const words of ["For you", "My dear"]) {
    await field.fill(words);
    await field.press("Enter");
    await expect(field).toHaveValue("");
  }
  await page.goBack();
  service.answers = [
    say("“For you?” She grins. “I’ve got ten.”", YOURS),
    say("“For you?” She grins.", YOURS),
    say("“For you, always.” She pours. “My dear, sit.”", YOURS),
  ];
  await write(page, "Marta, have you got a minute?");
  await allow(page);
  await expect(newest(page)).toContainText("She grins. “I’ve got ten.”");
  await expect(newest(page)).not.toContainText("For you");
  await quiet(page);
  await touch(page);
  await expect(page.getByText("Cut: “For you?”")).toBeVisible();
  await page.keyboard.press("Escape");

  await write(page, "Marta, ten?");
  await expect(newest(page)).toContainText("“For you?” She grins.");
  await quiet(page);

  await write(page, "Marta, thank you.");
  await expect(newest(page)).toContainText("“Always.” She pours. “Sit.”");
  await quiet(page);
  await touch(page);
  await expect(page.getByText("Cut: “For you”, “My dear”")).toBeVisible();
});

test("the list in the settings takes words that are typed in, and says what it can't take", async ({ page }) => {
  await play(page);
  await page.goto("/#/settings");
  await page.getByRole("link", { name: "Words you’re tired of" }).click();
  await expect(title(page)).toBeVisible();
  const field = page.getByRole("textbox", { name: "Add words" });
  const add = async (words: string) => {
    await field.fill(words);
    await field.press("Enter");
  };
  for (const words of ["For you?", "Well, well", "Let me guess…"]) {
    await add(words);
    await expect(field).toHaveValue("");
  }
  await expect(page.getByRole("listitem").filter({ hasText: /^“/ })).toHaveText(["“For you”", "“Well, well”", "“Let me guess”"]);
  await add("for YOU!");
  await expect(page.getByText("It is on the list already.")).toBeVisible();
  await add("Really?");
  await expect(page.getByText("At least two words.")).toBeVisible();
  await add("Don't stop");
  await expect(page.getByText("Not with words that can refuse something")).toBeVisible();
  for (const look of looks) {
    await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
    for (const [name, size] of Object.entries(sizes)) {
      await page.setViewportSize(size);
      await settled(page);
      expect(await cutOff(page)).toEqual([]);
      await expectAccessible(page);
      await picture(page, `list-${look}-${name}`);
    }
  }

  await button(page, "Take out “Well, well”").click();
  await expect(page.getByText("“Well, well” may be said again")).toBeVisible();
  await button(page, "Undo").click();
  await page.goto("/#/settings/taste");
  await page.getByRole("link", { name: "words you’re tired of" }).click();
  await expect(title(page)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: /^“/ })).toHaveText(["“For you”", "“Well, well”", "“Let me guess”"]);
  await page.reload();
  await expect(page.getByRole("listitem").filter({ hasText: /^“/ })).toHaveText(["“For you”", "“Well, well”", "“Let me guess”"]);
});
