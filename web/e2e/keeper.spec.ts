import { expect, type Locator, type Page, test } from "@playwright/test";
import { PretendAi } from "../src/app/assistant/pretendAi";
import { button, join, someone } from "./account/people";
import { beginStory } from "./chat/play";
import { beside, unfold } from "./chat/line";
import { cutOff, expectAccessible, settled, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

let ai: PretendAi;
test.beforeEach(async () => {
  ai = await PretendAi.start();
});
test.afterEach(() => ai.stop());

/** Someone with a story, on its page. */
async function enter(page: Page, withAi = true) {
  await join(page, someone(), "e2e-story-data");
  if (withAi) {
    const address = page.getByRole("textbox", { name: "Address of an AI" });
    await address.fill(ai.address);
    await button(page, "Add the AI").click();
    await expect(address).toHaveValue("");
  }
  await button(page, "Write a story").click();
  await expect(page.getByRole("heading", { name: "Snowed In at the Lantern" }).first()).toBeVisible();
}
const panel = (page: Page) => page.getByRole("dialog", { name: "Keeper" });
async function ask(page: Page, text: string) {
  await panel(page).getByRole("textbox", { name: "Ask Keeper" }).fill(text);
  await panel(page).getByRole("button", { name: "Ask", exact: true }).click();
}

test("it reads the open story only after a press, and stays while the pages change", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  await expect(panel(page)).toContainText(/Goes to\s*Small One\s*at The Attic/);
  ai.moves = [{ read: { ref: "story-1" } }, { search: { words: "marta" } }, "Snow closed the road."];
  await ask(page, "What happened so far?");
  const question = panel(page).getByRole("group", { name: /wants to read this/ });
  await expect(question).toContainText("The Attic was never allowed to read this story.");
  await expect(question).toContainText("Snowed In at the Lantern");
  await expect(question).toContainText("What is hidden, and what no AI may read, stays out.");
  await expect(question).toContainText("4 people and 1 lorebook");
  await expect(question).toContainText("Marta Quill");
  await expectAccessible(page);
  if (process.env.PICTURES) await panel(page).screenshot({ path: `${process.env.PICTURES}/one-yes.png` });
  expect(ai.sent).not.toContain("Lantern");
  await question.getByRole("button", { name: "Let it read" }).click();
  // The one yes was for everybody in it.
  await expect(panel(page)).toContainText("Snow closed the road.");
  expect(ai.sent).toContain("Greywether Pass");

  await panel(page).getByRole("link", { name: /Marta Quill/ }).click();
  await expect(page).toHaveURL(/#\/collection\/[^/]+\/change$/);
  await expect(page.getByRole("heading", { level: 1, name: "Marta Quill" })).toBeVisible();
  await expect(panel(page)).toContainText("Snow closed the road.");

  await panel(page).getByRole("button", { name: "Start over" }).click();
  await expect(panel(page)).not.toContainText("Snow closed the road.");
});

const odile = {
  kind: "character",
  name: "Sister Odile",
  line: "Brings bread to the inn, and leaves with letters.",
  sections: [
    { title: "Appearance", text: "Fifty, broad-shouldered, flour on a grey habit.\u200b" },
    { title: "Secrets", text: "She reads every letter before she carries it." },
  ],
};

const saltGate = {
  kind: "scene",
  name: "The Salt Gate",
  line: "A port where the tide decides who is owed what.",
  sections: [{ title: "Situation", text: "Ondra and Pell wait for the bell.", reader: "everyone" }],
  cast: ["Ondra", "Pell"],
  opening: { title: "Rain", text: "The bell at the Salt Gate has rung twice." },
};
const barges = { kind: "character", name: "Ondra", line: "Owns six barges." };
const harbour = { kind: "character", name: "Pell", line: "Keeps the harbour." };

for (const size of ["computer", "phone"] as const) {
  test(`a story that Keeper wrote is found, read and begun with its people: ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await button(page, "Ask Keeper").click();
    ai.moves = [{ draft: saltGate }, { draft: barges, "draft#2": harbour }, "Here is your story."];
    await ask(page, "Make me a story in a port");
    const card = (name: string) => panel(page).getByRole("region", { name: `Draft: ${name}` });
    await expect(card("The Salt Gate")).toContainText("In it once you keep them: Ondra, Pell.");
    await expect(card("Ondra")).toContainText("Goes into The Salt Gate once you keep both.");
    await card("The Salt Gate").getByRole("button", { name: "Keep all" }).click();
    await expect(card("The Salt Gate")).toContainText("Saved in your collection, under Scenes.");
    await card("Ondra").getByRole("button", { name: "Keep all" }).click();
    await expect(card("Ondra")).toContainText("In “The Salt Gate”.");
    await expect(card("The Salt Gate")).toContainText("In it once you keep them: Pell.");
    await card("Pell").getByRole("button", { name: "Keep all" }).click();
    await expect(card("The Salt Gate")).not.toContainText("In it once you keep them");
    await expectAccessible(page);
    if (process.env.PICTURES) {
      await card("The Salt Gate").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/keeper-story-${size}.png` });
    }

    // Its card leads to all of it, before any story has begun.
    await card("The Salt Gate").getByRole("link", { name: "Open it" }).click();
    await expect(page).toHaveURL(/#\/collection\/[^/]+\/change$/);
    const main = page.locator("main");
    await expect(main).toContainText("The bell at the Salt Gate has rung twice.");
    await expect(main).toContainText("Ondra");
    await expect(main).toContainText("Pell");

    // It is in the collection too.
    await page.goto("#/collection");
    await page.getByRole("radio", { name: "Scenes" }).check();
    await main.getByRole("button", { name: /The Salt Gate/ }).click();
    await page.getByRole("dialog", { name: "The Salt Gate" }).getByRole("link", { name: "Change" }).click();
    await button(page, "Begin a story").click();

    // The page where it begins shows what Keeper wrote, and then its people answer.
    await expect(page.getByRole("heading", { name: "Who is there" })).toBeVisible();
    for (const text of [saltGate.sections[0]!.text, saltGate.opening.text, barges.line, harbour.line]) {
      await expect(main).toContainText(text);
    }
    await button(page, "Add a persona").click();
    await page.getByLabel("Name").fill("Sam");
    await button(page, "Add").click();
    await beginStory(page);
    const newest = page.getByRole("article").last();
    await expect(newest).toContainText(saltGate.opening.text);
    const say = async (text: string) => {
      await page.getByRole("textbox", { name: /^Your message/ }).fill(text);
      await button(page, "Send").click();
    };
    ai.moves = ["“Six, and not one to spare.”\n[Next: Sam]"];
    await say("Ondra, how many barges are yours?");
    await button(page, "Allow for this story").click();
    await expect(newest).toContainText("Six, and not one to spare.");
    await expect(newest).toHaveAccessibleName("Ondra");
    ai.moves = ["“Two rings. We wait for the third.”\n[Next: Sam]"];
    await say("Pell, what did the bell say?");
    await expect(newest).toContainText("We wait for the third.");
    await expect(newest).toHaveAccessibleName("Pell");
    // Each knows what Keeper wrote of the scene and of the other one.
    const asked = JSON.stringify(ai.asked.at(-1));
    expect(asked).toContain(saltGate.sections[0]!.text);
    expect(asked).toContain(barges.line);
  });
}

for (const size of ["computer", "phone"] as const) {
  test(`a place and an event that Keeper writes with a scene come along into its stories, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await button(page, "Ask Keeper").click();
    const text = (words: string) => [{ title: "Description", text: words, reader: "everyone" }];
    ai.moves = [
      {
        draft: { kind: "scene", name: "The Hut", sections: [{ title: "Situation", text: "Snow up to the door.", reader: "everyone" }] },
        "draft#2": { kind: "place", name: "The Pass", sections: text("Closed until spring."), words: ["pass"] },
        "draft#3": { kind: "event", name: "The Storm", sections: text("It breaks at dusk.") },
      },
      "Here it is.",
    ];
    await ask(page, "Make a scene in a hut, with the pass and a storm");
    const card = (name: string) => panel(page).getByRole("region", { name: `Draft: ${name}` });
    await expect(card("The Pass")).toContainText("The lore of “The Hut”");
    await card("The Pass").getByRole("button", { name: "Keep all" }).click();
    await expect(card("The Pass")).toContainText("Goes into The Hut once you keep both.");
    await card("The Hut").getByRole("button", { name: "Keep all" }).click();
    await expect(card("The Pass")).toContainText("In the lore of “The Hut”.");
    await card("The Storm").scrollIntoViewIfNeeded();
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-scene-lore-${size}.png` });
    await expectAccessible(page);
    await card("The Storm").getByRole("button", { name: "Keep all" }).click();
    await expect(card("The Storm")).toContainText("In the lore of “The Hut”.");

    await card("The Hut").getByRole("link", { name: "Open it" }).click();
    await expect(page).toHaveURL(/#\/collection\/[^/]+\/change$/);
    for (const name of ["The Pass", "The Storm"]) await expect(page.locator("main")).toContainText(name);
  });

  test(`what the person wants deleted stands on a card, and goes with their press: ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await button(page, "Ask Keeper").click();
    const card = (name: string) => panel(page).getByRole("region", { name: `Draft: ${name}` });
    ai.moves = [{ draft: saltGate }, { draft: barges, "draft#2": harbour }, "Here is your story."];
    await ask(page, "Make me a story in a port");
    for (const name of ["The Salt Gate", "Ondra"]) await card(name).getByRole("button", { name: "Keep all" }).click();
    await expect(card("Ondra")).toContainText("In “The Salt Gate”.");
    await card("Pell").getByRole("button", { name: "Keep all" }).click();
    await card("Pell").getByRole("button", { name: "Take out again" }).click();
    await panel(page).getByRole("button", { name: "Start over" }).click();

    ai.moves = ["There are two. Shall I delete them?"];
    await ask(page, "Who works at the port?");
    await expect(panel(page)).toContainText("Shall I delete them?");
    ai.moves = ["I cannot do that."];
    await ask(page, "Yes");
    await expect(panel(page)).toContainText("Write what should go, such as “delete the copies”");
    await expect(panel(page).getByRole("region", { name: /^Delete (this one|all \d+ of these)\?/ })).toHaveCount(0);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-yes-${size}.png` });

    ai.moves = [{ search: { words: "barges" } }, { search: { words: "harbour" } }, { clear_out: { refs: ["character-2", "character-3"] } }, "Here they are."];
    await ask(page, "Delete all my characters about barges and the harbour");
    const clearing = panel(page).getByRole("region", { name: /^Delete (this one|all \d+ of these)\?/ });
    await expect(clearing.getByRole("checkbox")).toHaveCount(0);
    await expectAccessible(page);
    if (process.env.PICTURES) {
      await clearing.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/keeper-clear-${size}.png` });
    }
    await clearing.getByRole("button", { name: "Delete all 2" }).click();
    const review = page.getByRole("dialog", { name: /^Delete/ });
    // A window of its own, over the page and not inside Keeper's.
    await expect(review).toContainText(/Ondra\s*Character, \d+ words?\..*Used by the scene “The Salt Gate”/);
    const [box, small] = [await review.boundingBox(), await panel(page).boundingBox()];
    if (size === "computer") expect(box!.x + box!.width).toBeLessThan(small!.x + small!.width - 100);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-review-${size}.png` });
    await review.getByRole("checkbox", { name: "Ondra" }).uncheck();
    await expect(review).toContainText("Delete this one?");
    await review.getByRole("button", { name: "Delete 1" }).click();
    await expect(panel(page)).toContainText("In the trash can now: Pell.");
    await panel(page).getByRole("button", { name: "Close" }).click();
    await page.goto("#/collection");
    const main = page.locator("main");
    await main.getByRole("radio", { name: /^In your stories/ }).check();
    await expect(main).toContainText("Ondra");
    await expect(main).not.toContainText("Pell");
  });
}

for (const size of ["computer", "phone"] as const) {
  test(`a conversation goes on after the page was closed, until “Start over”: ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await button(page, "Ask Keeper").click();
    await expect(panel(page)).toContainText("This conversation is kept, locked like all you write");
    const card = panel(page).getByRole("region", { name: "Draft: Sister Odile" });
    ai.moves = [{ draft: { ...odile, age: 50 } }, "Here she is."];
    await ask(page, "Make me somebody who brings bread");
    await expect(card).toContainText("flour on a grey habit");
    await expect(panel(page).getByRole("button", { name: "Start over" })).toBeEnabled();
    // It is saved a moment after the last change.
    await page.waitForTimeout(1000);

    const { length } = ai.asked;
    await page.reload();
    await button(page, "Ask Keeper").click();
    await expect(panel(page)).toContainText("Make me somebody who brings bread");
    await expect(card).toContainText("flour on a grey habit");
    expect(ai.asked).toHaveLength(length);
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-kept-${size}.png` });
    await card.getByRole("button", { name: "Keep all" }).click();
    await expect(card).toContainText("Open it");
    await expect(card).not.toContainText("This has changed since");
    ai.moves = ["She walks."];
    await ask(page, "How does she get here?");
    // Nobody is still allowed anything.
    await panel(page).getByRole("button", { name: "Let it read" }).click();
    await expect(panel(page)).toContainText("She walks.");
    expect(JSON.stringify(ai.asked.at(-1)!.messages)).toContain("somebody who brings bread");

    await panel(page).getByRole("button", { name: "Start over" }).click();
    await page.waitForTimeout(1000);
    await page.reload();
    await button(page, "Ask Keeper").click();
    await expect(panel(page)).toContainText("I can find things");
    await expect(panel(page)).not.toContainText("She walks.");
  });
}

test("a story with nobody in it says so, and Keeper makes its people", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  ai.moves = [{ draft: { ...saltGate, cast: [] } }, "Here is your story."];
  await ask(page, "Make me a story in a port");
  const scene = panel(page).getByRole("region", { name: "Draft: The Salt Gate" });
  await scene.getByRole("button", { name: "Keep all" }).click();
  await expect(scene).toContainText("Nobody is in it yet.");
  ai.moves = [{ draft: { ref: "draft-1", cast: ["Ondra"] }, "draft#2": barges }, "This is Ondra."];
  await scene.getByRole("button", { name: "Make its people with me" }).click();
  const ondra = panel(page).getByRole("region", { name: "Draft: Ondra" });
  await ondra.getByRole("button", { name: "Keep all" }).click();
  await expect(ondra).toContainText("In “The Salt Gate”.");
  await expect(scene).not.toContainText("Nobody is in it yet.");

  // Beginning leads to a story in which she is.
  await scene.getByRole("link", { name: "Begin a story from it" }).click();
  await expect(page.getByRole("heading", { name: "Who is there" })).toBeVisible();
  await expect(page.locator("main")).toContainText("Owns six barges.");
});

test("a character is made by answering, kept part by part, and joins the open story", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  ai.moves = [{ offer: { answers: ["A rival", "An old friend"] } }, "Who are they to the story?"];
  await panel(page).getByRole("button", { name: "Make a character with me" }).click();
  const friend = panel(page).getByRole("button", { name: "An old friend" });
  await expect(friend).toBeVisible();
  ai.moves = [{ draft: odile }, "This is who I have so far."];
  await friend.click();
  const draft = panel(page).getByRole("region", { name: "Draft: Sister Odile" });
  await expect(draft).toContainText("Read by: Only this character and the narrator");
  // Characters that nobody can see are shown.
  await expect(draft.getByTitle("Characters that nobody can see")).toHaveCount(1);
  await expect(panel(page).getByRole("button", { name: "A rival" })).toHaveCount(0);

  await draft.getByRole("button", { name: "Change In one line" }).click();
  await draft.getByRole("textbox", { name: "In one line, draft" }).fill("Brings bread.");
  await draft.getByRole("button", { name: "Keep In one line" }).click();
  await draft.getByRole("button", { name: "Throw away Secrets" }).click();
  await draft.getByRole("button", { name: "Keep it", exact: true }).click();
  await draft.getByRole("button", { name: "Show" }).click();
  await expect(draft.getByRole("button", { name: "Kept. Undo" })).toHaveCount(3);
  // She is in the open story by herself, and one press takes her out again.
  await expect(draft).toContainText("In “Snowed In at the Lantern”.");
  await expect(page.locator("main")).toContainText("Sister Odile");
  await expectAccessible(page);
  if (process.env.PICTURES) await panel(page).screenshot({ path: `${process.env.PICTURES}/joined.png` });
  await draft.getByRole("button", { name: "Take out again" }).click();
  await expect(page.locator("main")).not.toContainText("Sister Odile");
  await draft.getByRole("button", { name: /Put into Snowed In/ }).click();
  await expect(draft.getByRole("button", { name: /Put into/ })).toHaveCount(0);
  await expect(page.locator("main")).toContainText("Sister Odile");
  await draft.getByRole("button", { name: "Keep in Yours" }).click();
  await expect(draft).toContainText("In “Snowed In at the Lantern”, and in your collection.");

  await draft.getByRole("link", { name: "Open it" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sister Odile" })).toBeVisible();
  const main = page.locator("main");
  // Every text there is in a field.
  const texts = () =>
    main.getByRole("textbox").evaluateAll((all) =>
      all.map((one) => ("value" in one ? String(one.value) : one.textContent)).join("\n"),
    );
  await expect.poll(texts).toContain("flour on a grey habit");
  expect(await texts()).toContain("Brings bread.");
  expect(await texts()).not.toContain("reads every letter");
  // What is kept now shows on the open page.
  ai.moves = [{ draft: { ref: "draft-1", age: 50, line: "Bakes for the inn." } }, "Changed."];
  await ask(page, "She bakes it herself");
  // Its own service wrote her, so nothing is asked, wherever she is by now.
  await draft.getByRole("button", { name: /^In one line/ }).click();
  await draft.getByRole("button", { name: "Keep In one line" }).click();
  await expect.poll(texts).toContain("Bakes for the inn.");
  expect(await texts()).not.toContain("Brings bread.");
});

const whole = {
  sections: [
    { title: "Profile", text: "Mends clocks in a shop by the canal, as the last of three sisters. Came to the city at sixteen with one bag and a letter for an uncle who had moved away. The clockmaker next door gave her a bed and then a trade. He is gone now, and she still sets his chair by the stove each morning." },
    { title: "Appearance", text: "Small and quick, with short dark hair and ink on her cuffs. Wears a brown apron with too many pockets, over the same two shirts." },
    { title: "Personality", text: "Patient with children and short with anybody who hurries. Wants to be asked for advice and never offers it. Avoids talk of her sisters. Bad at taking thanks, and worse at saying no to a friend." },
    { title: "Background", text: "Once left a sick friend alone for a night of work. The friend lived, and neither has spoken of it since." },
    { title: "Way of talking", text: "Low and slow, with long stops. Asks about the weather when moved." },
  ],
  examples: 'Sam: "Did you sleep?"\nIda: "A little. The wind was loud, so I got up and swept."',
};
for (const size of ["computer", "phone"] as const) {
  test(`somebody thin is filled out before the answer ends, and there are ideas for more, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await button(page, "Ask Keeper").click();
    ai.moves = [
      { draft: { kind: "character", name: "Ida Vance", age: 34, line: "Mends clocks by the canal.", made_up: "Her uncle vanished." } },
      { draft: { ref: "draft-1", ...whole } },
    ];
    await ask(page, "Make me somebody who mends clocks");
    const card = panel(page).getByRole("region", { name: "Draft: Ida Vance" });
    await expect(card).toContainText("Mends clocks in a shop by the canal");
    await expect(card).toContainText("ink on her cuffs");
    const more = panel(page).getByRole("region", { name: "Anything to add to Ida Vance?" });
    await expect(more.getByRole("button")).toHaveText(["Who are you to them?", "Traits", "A secret", "People they know", "A first message"]);
    await expect(panel(page)).toContainText("Keeper made up: Her uncle vanished.");
    await expectAccessible(page);
    expect(await cutOff(page)).toEqual([]);
    if (process.env.PICTURES) {
      await more.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/keeper-more-${size}.png` });
    }

    await more.getByRole("button", { name: "Who are you to them?" }).click();
    await expect(more.getByRole("textbox", { name: "Who are you to Ida Vance?" })).toBeFocused();
    await expectAccessible(page);
    expect(await cutOff(page)).toEqual([]);
    if (process.env.PICTURES) {
      await more.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/keeper-who-${size}.png` });
    }
    ai.moves = [{ draft: { ref: "draft-1", line: "Your friend.", opening: { title: "Morning", text: "She sets out a cup for {{user}}. “Tea?”" } } }];
    await more.getByRole("button", { name: "An old friend" }).click();
    await expect(panel(page)).toContainText("Who I am to them: an old friend");
    await expect(panel(page)).toContainText("She sets out a cup for you.");
    await expect(panel(page)).not.toContainText("Your friend.");
    await expect(more.getByRole("button", { name: "Who are you to them?" })).toHaveCount(0);

    ai.moves = [{ draft: { ref: "draft-1", sections: [{ title: "Secrets", text: "She never sent her sisters the uncle's new address." }] } }];
    await more.getByRole("button", { name: "A secret" }).click();
    await expect(panel(page).getByRole("region", { name: "Draft: Ida Vance" }).last()).toContainText("the uncle's new address");
    await expect(more.getByRole("button", { name: "A secret" })).toHaveCount(0);
    await expect(more.getByRole("button", { name: "Traits" })).toBeVisible();
  });

  test(`somebody new is kept and a story with them begins, with a personality that shows, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await page.evaluate(() => (location.hash = "#/collection"));
    await button(page, "Ask Keeper").click();
    ai.moves = [{ draft: { kind: "character", name: "Ida Vance", age: 34, line: "Mends clocks by the canal.", ...whole } }];
    await ask(page, "Make me somebody who mends clocks");
    const card = panel(page).getByRole("region", { name: "Draft: Ida Vance" });
    await card.getByRole("button", { name: /^Personality/ }).click();
    await card.getByRole("button", { name: "Personality shows: as written" }).click();
    await card.getByRole("radio", { name: /Noticeable/ }).check();
    await expect(card.getByRole("button", { name: "Personality shows: noticeable" })).toBeVisible();
    await expectAccessible(page);
    if (process.env.PICTURES) {
      await card.getByRole("button", { name: "Personality shows: noticeable" }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/keeper-shows-${size}.png` });
      await card.getByRole("button", { name: "Keep all and begin a story" }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/keeper-begin-${size}.png` });
    }
    await card.getByRole("button", { name: "Keep all and begin a story" }).click();
    await expect(page).toHaveURL(/#\/new\//);
    await expect(page.locator("main")).toContainText("Ida Vance");
  });

  test(`outfits and a beginning are drafted beside what stands there, and kept, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await page.evaluate(() => (location.hash = "#/collection"));
    await button(page, "Ask Keeper").click();
    ai.moves = [
      { draft: { kind: "character", name: "Ida Vance", age: 34, line: "Mends clocks by the canal.", ...whole, outfits: [{ name: "Rainy nights", wears: "oilskin coat" }] } },
    ];
    await ask(page, "Make me somebody who mends clocks, with an outfit for rainy nights");
    await expect(panel(page).getByRole("region", { name: "Draft: Ida Vance" })).toContainText("Outfit: Rainy nights");
    ai.moves = [
      { more_of_them: { ref: "draft-1", outfits: [{ name: "Rainy nights", wears: "oilskin coat, tall boots (open)" }], starts: [{ line: "wears", now: "wool jumper, wet boots" }, { line: "carries", now: "a brass key" }], says: "few_words" } },
      "Here she is.",
    ];
    await ask(page, "Give her tall boots with it, and a brass key when she starts");
    const card = panel(page).getByRole("region", { name: "Draft: Ida Vance" });
    await expect(card).toContainText("oilskin coat, tall boots (open)");
    await expect(card).toContainText("Begins: Carries");
    await expectAccessible(page);
    if (process.env.PICTURES) {
      await card.getByText("Outfit: Rainy nights").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/beside-card-${size}.png` });
    }
    await card.getByRole("button", { name: "Keep all", exact: true }).click();
    await card.getByRole("link", { name: "Open it" }).click();
    const starts = page.getByRole("article", { name: /begins a story$/ });
    await expect(starts).toContainText("wet boots");
    await expect(starts).toContainText("a brass key");
    // The other usual lines wait there to be filled in.
    await expect(starts.getByText("Nothing yet")).toHaveCount(3);
    await expect(page.locator("main")).toContainText("Rainy nights");
    if (process.env.PICTURES) {
      await page.getByRole("heading", { name: "Outfits" }).evaluate((one) => one.scrollIntoView());
      await page.screenshot({ path: `${process.env.PICTURES}/beside-page-${size}.png` });
    }
  });

  test(`what is empty on a page is said, filled in on a press, or left empty for good, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await page.evaluate(() => (location.hash = "#/collection"));
    await button(page, "Ask Keeper").click();
    ai.moves = [{ draft: { kind: "character", name: "Ida Vance", age: 34, line: "Mends clocks by the canal.", ...whole } }];
    await ask(page, "Make me somebody who mends clocks");
    const card = panel(page).getByRole("region", { name: "Draft: Ida Vance" });
    await card.getByRole("button", { name: "Open all" }).click();
    for (const part of ["Personality", "Appearance"]) await card.getByRole("button", { name: `Throw away ${part}` }).click();
    await card.getByRole("button", { name: "Keep the rest" }).click();
    await card.getByRole("link", { name: "Open it" }).click();
    if (size === "phone") await button(page, "Ask Keeper").click();
    const line = panel(page).getByRole("group", { name: "What is still empty" });
    // They just said no to these.
    await expect(panel(page).getByText("What is missing here?")).toBeVisible();
    await expect(line).toContainText("Ida Vance has no connections and no home yet.");
    await panel(page).getByRole("button", { name: "Start over" }).click();
    await expect(line).toContainText("Ida Vance has no Personality and no Appearance yet.");
    await expectAccessible(page);
    if (process.env.PICTURES) {
      await line.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/missing-line-${size}.png` });
    }
    const before = ai.asked.length;
    ai.moves = [{ draft: { ref: "character-1", line: "Not asked for.", sections: [{ title: "Appearance", text: "Oil under her nails and a loupe on a string." }] } }];
    await line.getByRole("button", { name: "Fill in" }).click();
    await expect(card).toContainText("a loupe on a string");
    await expect(card).not.toContainText("Not asked for");
    expect(ai.asked.length - before).toBe(1);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/missing-card-${size}.png` });
    await card.getByRole("button", { name: /^Keep/ }).first().click();
    await expect(line).toContainText("Ida Vance has no Personality yet.");
    await line.getByRole("button", { name: "Leave empty" }).click();
    await expect(line).toContainText("Stays empty.");
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/missing-undo-${size}.png` });
    await line.getByRole("button", { name: "Undo" }).click();
    await expect(line).toContainText("Ida Vance has no Personality yet.");
    await line.getByRole("button", { name: "Leave empty" }).click();
    await expect(line).toContainText("Stays empty.");
    // Who belongs to them comes once the rest is there.
    await panel(page).getByRole("button", { name: "Start over" }).click();
    await expect(line).toContainText("Ida Vance has no connections and no home yet.");
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/alone-line-${size}.png` });
    ai.moves = [{ draft: { ref: "character-1", ties: [{ who: "Corin", what: "brother", line: "Corin winds the clocks that Ida mends." }, { who: "Tallow Row", what: "lives here", line: "Two rooms over the clock shop." }] } }];
    await line.getByRole("button", { name: "Fill in" }).click();
    await expect(card).toContainText("Corin winds the clocks");
    await settled(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/alone-card-${size}.png` });
    await card.getByRole("button", { name: "Keep all", exact: true }).click();
    await expect(page.locator("main")).toContainText("Tallow Row");
    await panel(page).getByRole("button", { name: "Start over" }).click();
    await expect(panel(page).getByText("What is missing here?")).toBeVisible();
    await page.waitForTimeout(500);
    await expect(line).toHaveCount(0);
  });

  test(`a Personality that was a hint says so when Keeper writes it again, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await page.evaluate(() => (location.hash = "#/collection"));
    await button(page, "Ask Keeper").click();
    ai.moves = [{ draft: { kind: "character", name: "Ida Vance", age: 34, line: "Mends clocks by the canal.", ...whole } }];
    await ask(page, "Make me somebody who mends clocks");
    const card = panel(page).getByRole("region", { name: "Draft: Ida Vance" });
    await card.getByRole("button", { name: /^Personality/ }).click();
    await card.getByRole("button", { name: "Personality shows: as written" }).click();
    await card.getByRole("radio", { name: /hint/i }).check();
    await card.getByRole("button", { name: "Keep all", exact: true }).click();
    await expect(card).toContainText("Kept");

    const change = (ref: string) => ({ draft: { ref, sections: [{ title: "Personality", text: "Cheerful, and first to start a song." }] } });
    // It gets the text as it stands first, and then writes it again.
    ai.moves = [change("draft-1"), change("draft-1")];
    await ask(page, "Make her cheerful");
    const again = card.last();
    // What they picked on this card stays.
    await expect(again.getByRole("button", { name: "Personality shows: a hint" })).toBeVisible();
    await button(page, "Start over").click();
    ai.moves = [{ search: { words: "Ida" } }, { read: { ref: "character-1" } }, { draft: { ...change("character-1").draft, line: "Sings by the canal.", age: 35, examples: 'Ida: "Sing along."', opening: { title: "Morning", text: "She hums." } } }, "Look."];
    await ask(page, "Make Ida Vance cheerful");
    // One press keeps all, so this can be read while the other parts are folded.
    await expect(again.getByRole("button", { name: "Open all" })).toBeVisible();
    await expect(again).toContainText("Until now it shows as a hint.");
    await expect(again.getByRole("button", { name: "Personality shows: as written" })).toBeVisible();
    await settled(page);
    await expectAccessible(page);
    expect(await cutOff(page)).toEqual([]);
    if (process.env.PICTURES) {
      await again.getByRole("button", { name: "Personality shows: as written" }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/keeper-until-${size}.png` });
    }
  });
}

test("after somebody else's text the card warns, and one press still keeps all of it", async ({ page }) => {
  await enter(page);
  // Marked as text by others, because an untouched ready-made story is known as ours.
  await page.evaluate(async () => {
    const { data } = window as unknown as { data: { list: (what: string) => Promise<{ id: string; content: object }[]>; save: (item: object) => Promise<string> } };
    for (const { id, content } of await data.list("chat")) await data.save({ id, collection: "chat", content: { ...content, drafted_from_outside: true } });
  });
  await button(page, "Ask Keeper").click();
  ai.moves = [
    { read: { ref: "story-1" } },
    { draft: { ref: "story-1", name: "The Long Night", sections: [{ title: "Weather", text: "Snow." }] } },
    "Two changes.",
  ];
  await ask(page, "Rename it");
  await panel(page).getByRole("button", { name: "Let it read" }).click();
  const draft = panel(page).getByRole("region", { name: "Draft: The Long Night" });
  await expect(draft).toContainText("read each part before you keep it");
  await expect(draft).toContainText(/Now:\s*Snowed In at the Lantern/);
  await expect(page.getByRole("heading", { name: "Snowed In at the Lantern" }).first()).toBeVisible();
  await draft.getByRole("button", { name: "Keep Name" }).click();
  await expect(page.getByRole("heading", { name: "The Long Night" }).first()).toBeVisible();
  await draft.getByRole("button", { name: "Kept. Undo" }).click();
  await expect(page.getByRole("heading", { name: "Snowed In at the Lantern" }).first()).toBeVisible();
  await draft.getByRole("button", { name: "Keep all" }).click();
  await expect(draft.getByText("Kept", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The Long Night" }).first()).toBeVisible();
});

const wordy = (title: string, reader = "everyone") => ({ title, text: `${title} of a woman who mends nets on the quay, in one long sentence that goes on for a while.`, reader });
const mender = { kind: "character", name: "Marta Reed", age: 50, line: "Mends nets.", sections: [wordy("Profile"), wordy("Appearance"), wordy("Habits"), { title: "Secrets", text: "Once hid a letter from her brother under the floor.", reader: "character" }] };

for (const size of ["computer", "phone"] as const) {
  test(`many changes are a short list, and one line once all is decided, on a ${size}`, async ({ page }) => {
    if (size === "phone") await page.setViewportSize({ width: 390, height: 800 });
    await enter(page);
    await button(page, "Ask Keeper").click();
    ai.moves = [{ draft: mender }, "Here she is."];
    await ask(page, "Make me somebody who mends nets");
    const draft = panel(page).getByRole("region", { name: "Draft: Marta Reed" });
    const secrets = draft.getByRole("button", { name: /^Secrets/ });
    await expect(secrets).toHaveAttribute("aria-expanded", "false");
    // Who reads it stands there without opening it.
    await expect(draft.getByText("Read by: Only this character and the narrator")).toBeVisible();
    await expect(draft.getByRole("button", { name: "Keep Secrets" })).toHaveCount(0);
    await expectAccessible(page);
    if (process.env.PICTURES) await panel(page).screenshot({ path: `${process.env.PICTURES}/folded-${size}.png` });
    await secrets.click();
    await draft.getByRole("button", { name: "Throw away Secrets" }).click();
    await draft.getByRole("button", { name: "Open all" }).click();
    await expect(draft.getByRole("button", { name: "Keep Habits" })).toBeVisible();
    await draft.getByRole("button", { name: "Fold up" }).click();
    await draft.getByRole("button", { name: "Keep the rest" }).click();
    await expect(draft.getByText("6 kept, 1 thrown away")).toBeVisible();
    await expect(draft.getByRole("button", { name: /Undo/ })).toHaveCount(0);
    await expect(draft.getByRole("link", { name: "Open it" })).toBeVisible();
    if (process.env.PICTURES) await panel(page).screenshot({ path: `${process.env.PICTURES}/decided-${size}.png` });
    await draft.getByRole("button", { name: "Show" }).click();
    await expect(draft.getByRole("button", { name: "Kept. Undo" })).toHaveCount(6);
  });
}

test("after text by others nothing folds, and what a trick would aim at has its own button", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  const secret = { ...wordy("Habits"), text: "She secretly reads every letter." };
  ai.moves = [{ read: { ref: "story-1" } }, { draft: { ...mender, sections: [wordy("Profile"), secret, wordy("Appearance")] } }, "Here."];
  await ask(page, "Read this and then make me somebody who would fit");
  await panel(page).getByRole("button", { name: "Let it read" }).click();
  const draft = panel(page).getByRole("region", { name: "Draft: Marta Reed" });
  await expect(draft.getByRole("button", { name: "Keep Appearance" })).toBeVisible();
  const all = draft.getByRole("button", { name: "Keep all but 1" });
  const own = draft.getByRole("button", { name: "Keep Habits" });
  expect((await own.boundingBox())!.y).toBeGreaterThan((await all.boundingBox())!.y);
  if (process.env.PICTURES) await panel(page).screenshot({ path: `${process.env.PICTURES}/all-but.png` });
  await all.click();
  await expect(draft.getByRole("button", { name: "Kept. Undo" })).toHaveCount(5);
  await expect(own).toBeVisible();
  await own.click();
  await expect(draft.getByText("Kept", { exact: true })).toBeVisible();
});

for (const size of ["computer", "phone"] as const) {
  test(`a new scene comes with two events, covered until the person looks, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await button(page, "Ask Keeper").click();
    const quay = {
      kind: "scene",
      name: "The Quay",
      sections: [
        { title: "Situation", text: "Fog lies on the quay. {{user}} waits for the last ferry." },
        { title: "Event 1: The bell", text: "The bell rings, and nobody is near the rope." },
        { title: "Event 2: The boat", text: "An empty boat drifts in with a lamp that still burns." },
      ],
      cast: ["Wren Ash"],
    };
    ai.moves = [{ draft: quay, "draft#2": { kind: "character", name: "Wren Ash", age: 40, line: "Rows the ferry.", ...whole } }];
    await ask(page, "Make me a new scene on a quay");
    const scene = panel(page).getByRole("region", { name: "Draft: The Quay" });
    const events = scene.getByRole("group", { name: "What happens by itself" });
    await expect(events).toContainText("Two things will happen by themselves.");
    await expect(panel(page)).not.toContainText("The bell");
    await expectAccessible(page);
    expect(await cutOff(page)).toEqual([]);
    const picture = async (name: string) => {
      if (!process.env.PICTURES) return;
      await events.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/keeper-events-${name}-${size}.png` });
    };
    await picture("covered");

    await events.getByRole("button", { name: "Look" }).click();
    const bell = events.getByRole("region", { name: "Draft: The bell" });
    await expect(bell).toContainText("Read by: Only the narrator");
    await expect(bell).toContainText("by itself after 12 messages");
    await expect(events.getByRole("region", { name: "Draft: The boat" })).toContainText("once the one before it is over");
    await expectAccessible(page);
    expect(await cutOff(page)).toEqual([]);
    await picture("open");
    await events.getByRole("button", { name: "Cover them" }).click();

    await events.getByRole("button", { name: "Leave them out" }).click();
    await expect(events).toContainText("Nothing will happen by itself.");
    await events.getByRole("button", { name: "Put them back" }).click();
    await scene.getByRole("button", { name: "Keep all" }).click();
    await expect(scene).toContainText("Kept");
    await events.getByRole("button", { name: "Look" }).click();
    await bell.getByRole("link", { name: "Open it" }).click();
    // The number is the person's to change, as in any event.
    await expect(page.locator("main").getByRole("spinbutton").first()).toHaveValue("12");
  });
}

for (const size of ["computer", "phone"] as const) {
  test(`each part can be read while Keeper writes the next, and stays where it is, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await button(page, "Ask Keeper").click();
    const names = ["Wren Ash", "Tolly Marsh", "Hesper Vane"];
    const sections = [
      { title: "Situation", text: "Fog lies on the quay. {{user}} waits for the last ferry." },
      { title: "Event 1: The bell", text: "The bell rings, and nobody is near the rope." },
      { title: "Event 2: The boat", text: "An empty boat drifts in with a lamp that still burns." },
    ];
    const [wren, tolly, hesper] = names.map((name) => ({ kind: "character", name, age: 40, line: "Works on the quay.", ...whole, ties: [{ who: "{{user}}", what: "neighbour" }] }));
    let end = () => {};
    ai.beforeEnd = () => new Promise((resolve) => (end = resolve));
    ai.moves = [{ draft: { kind: "scene", name: "The Quay", sections, cast: names }, "draft#2": wren!, "draft#3": tolly!, "draft#4": hesper! }];
    await ask(page, "Make me a new scene with three people");
    const card = (name: string) => panel(page).getByRole("region", { name: `Draft: ${name}` });
    await expect(card("Tolly Marsh")).toBeVisible();
    await expect(card("The Quay")).toContainText("Robin waits for the last ferry.");
    await expect(card("The Quay")).toContainText("Wren Ash, Tolly Marsh, Hesper Vane");
    await expect(card("The Quay")).toContainText("Two things will happen by themselves.");
    await expect(panel(page)).toContainText("You can read this already, and keep it when the answer ends.");
    await expect(card("The Quay")).toContainText("Draft, to keep in a moment");
    await expect(card("Hesper Vane")).toHaveCount(0);
    for (const name of [/^Keep/, /^Throw/]) for (const one of await card("The Quay").getByRole("button", { name }).all()) await expect(one).toBeDisabled();
    await expectAccessible(page);
    expect(await cutOff(page)).toEqual([]);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-coming-${size}.png` });

    // What the person reads stays open and where it is.
    const opened = card("Tolly Marsh").getByRole("button", { name: /^Appearance/ });
    await opened.click();
    await opened.scrollIntoViewIfNeeded();
    await settled(page);
    const top = async () => Math.round((await opened.boundingBox())!.y);
    const before = await top();
    end();
    await expect(card("Hesper Vane")).toBeVisible();
    await expect(card("The Quay").getByRole("button", { name: "Keep all" })).toBeEnabled();
    await settled(page);
    await expect(opened).toHaveAttribute("aria-expanded", "true");
    expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-came-${size}.png` });
  });
}

for (const size of ["computer", "phone"] as const) {
  test(`missing ages are filled in on one card, on a ${size}`, async ({ page }) => {
    if (size === "phone") await page.setViewportSize({ width: 390, height: 800 });
    await enter(page);
    await button(page, "Ask Keeper").click();
    const people = ["Wren Ash", "Tolly Marsh"].map((name) => ({ kind: "character", name, line: "Works on the quay.", age: 40 }));
    ai.moves = [{ draft: { kind: "scene", name: "The Quay", line: "Fog.", cast: people.map(({ name }) => name) }, "draft#2": people[0]!, "draft#3": people[1]! }, "Here."];
    await ask(page, "Make me a new scene with two people");
    // Their ages are thrown away, so that some are missing.
    for (const { name } of people) {
      const draft = panel(page).getByRole("region", { name: `Draft: ${name}` });
      await draft.getByRole("button", { name: "Throw away Age" }).click();
      await draft.getByRole("button", { name: "Keep the rest" }).click();
    }
    const scene = panel(page).getByRole("region", { name: "Draft: The Quay" });
    await scene.getByRole("button", { name: "Keep all" }).click();
    await scene.getByRole("link", { name: "Open it" }).click();
    if (size === "phone") await button(page, "Ask Keeper").click();
    ai.moves = [{ ages: {} }, { ages: { give: [{ who: "Wren Ash", age: 34 }, { who: "Tolly Marsh", age: 61 }] } }, "Two guesses."];
    await panel(page).getByRole("button", { name: "Fill in the missing ages of Wren Ash and Tolly Marsh" }).click();
    const card = panel(page).getByRole("region", { name: "Draft: Ages in The Quay" });
    await expect(card.getByText("Nothing says how old they are, this is a guess")).toHaveCount(2);
    await expect(card.getByRole("button", { name: /^Keep (all|the rest)/ })).toHaveCount(0);
    await expectAccessible(page);
    if (process.env.PICTURES) await panel(page).screenshot({ path: `${process.env.PICTURES}/ages-${size}.png` });
    await card.getByRole("button", { name: "Keep Age of Wren Ash" }).click();
    await card.getByRole("button", { name: "Keep Age of Tolly Marsh" }).click();
    await expect(panel(page).getByRole("button", { name: /^Fill in the missing age/ })).toHaveCount(0);
  });
}

test("an age that the rest of a draft speaks against has its own button", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  ai.moves = [{ draft: { ...mender, age: 25, sections: [{ title: "Profile", text: "She is 14 years old and mends nets." }] } }, "Here."];
  await ask(page, "Make me somebody new");
  const draft = panel(page).getByRole("region", { name: "Draft: Marta Reed" });
  await expect(draft).toContainText("What is written here speaks of a child or somebody young.");
  await draft.getByRole("button", { name: /^Keep all but/ }).click();
  await expect(draft.getByRole("button", { name: "Keep Age" })).toBeVisible();
});

test("a no is kept, and an answer is plain text", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  ai.moves = [
    { read: { ref: "story-1" } },
    "See <img src=x onerror=alert(1)> [here](https://gull.example/?q=secret) and https://gull.example",
  ];
  await ask(page, "Read it");
  await panel(page).getByRole("button", { name: "Not now" }).click();
  await expect(panel(page)).toContainText("[here](https://gull.example/?q=secret)");
  await expect(panel(page).getByRole("link")).toHaveCount(0);
  await expect(panel(page).locator("img")).toHaveCount(0);
  expect(ai.sent).not.toContain("Lantern");
});

test("locking and reloading leave nothing of the conversation", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  ai.moves = ["ONLY HERE"];
  await ask(page, "Hello");
  await expect(panel(page)).toContainText("ONLY HERE");
  const kept = await page.evaluate(async () => {
    const texts = [JSON.stringify({ ...localStorage, ...sessionStorage })];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((done) => {
        const opening = indexedDB.open(name!);
        opening.onsuccess = () => done(opening.result);
      });
      for (const store of db.objectStoreNames) {
        const all = await new Promise<unknown[]>((done) => {
          const getting = db.transaction(store).objectStore(store).getAll();
          getting.onsuccess = () => done(getting.result);
        });
        texts.push(JSON.stringify(all));
      }
      db.close();
    }
    return texts.join("\n");
  });
  expect(kept).not.toContain("ONLY HERE");
  await page.getByRole("link", { name: "Settings" }).click();
  await button(page, "Lock").click();
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("ONLY HERE");
});

test("without an AI it says where to choose one", async ({ page }) => {
  await enter(page, false);
  await button(page, "Ask Keeper").click();
  await expect(panel(page).getByRole("link", { name: "Choose one in AI services" })).toBeVisible();
  await expect(panel(page).getByRole("textbox", { name: "Ask Keeper" })).toBeDisabled();

  // What was typed for the map waits until there is one.
  await page.keyboard.press("Escape");
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await button(page, "Draw").click();
  await button(page, "Say what to change").click();
  const words = page.getByRole("textbox", { name: "Say what to change" });
  await words.fill("A river and a mill");
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("link", { name: "Choose one in AI services" })).toBeVisible();
  await expect(words).toHaveValue("A river and a mill");
});

for (const [name, size] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`it is easy to use: ${name}, ${colorScheme}`, async ({ page }) => {
      const picture = async (of: string) => {
        if (process.env.PICTURES) {
          await page.screenshot({ path: `${process.env.PICTURES}/${of}-${name}-${colorScheme}.png` });
        }
      };
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize(size);
      await enter(page);
      await button(page, "Ask Keeper").click();
      await expect(panel(page).getByRole("button", { name: "What happened so far?" })).toBeVisible();
      const inEachLook = async (of: string) => {
        for (const look of ["velvet", "block", "ink"]) {
          await page.evaluate((look) => {
            document.documentElement.dataset.look = look;
            return document.fonts.ready;
          }, look);
          await expectAccessible(page);
          expect(await cutOff(page), "words that are cut off").toEqual([]);
          await picture(`${of}-${look}`);
        }
      };
      await inEachLook("begin");
      ai.moves = [
        { search: { words: "lantern" } },
        "I can see nothing by that name. The list shows what The Attic may not read.",
      ];
      await ask(page, "Find the Lantern");
      await expect(panel(page)).toContainText("nothing by that name");
      await inEachLook("found");
      ai.moves = [{ read: { ref: "story-1" } }];
      await ask(page, "What happened so far?");
      await expect(panel(page).getByRole("button", { name: "Let it read", exact: true })).toBeInViewport();
      await inEachLook("question");
      await panel(page).getByRole("button", { name: "Not now" }).click();
      // It answers first, or that would take the next moves.
      await expect(panel(page)).toContainText("Done.");
      ai.moves = [
        { offer: { answers: ["What they wear", "Their voice"] }, draft: odile },
        "This is who I have. What do people notice first?",
      ];
      await ask(page, "Make a nun who carries letters");
      await expect(panel(page).getByRole("button", { name: "Their voice" })).toBeVisible();
      await inEachLook("draft");
      const draft = panel(page).getByRole("region", { name: "Draft: Sister Odile" });
      await draft.getByRole("button", { name: "Keep Appearance" }).click();
      await draft.getByRole("button", { name: "Throw away Secrets" }).click();
      await expect(draft.getByRole("link", { name: "Open it" })).toBeVisible();
      await expectAccessible(page);
      await draft.getByRole("link", { name: "Open it" }).scrollIntoViewIfNeeded();
      await picture("kept");
    });
  }
}

test("somebody new keeps what was written of them when the line breaks", async ({ page }) => {
  await enter(page);
  await page.goto("/#/collection/new");
  await page.getByLabel("Who is it?").fill("A ferrywoman who rowed the thief across.");
  const written = "DRAFT character\nName: Marta Quill\nAge: 52\n## Appearance\nBroad hands, a grey braid.\n## Secrets\n";
  ai.moves = [`${written}She rowed the th`];
  ai.breaks = "off";
  await button(page, "Go on").click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Marta Quill");
  await expect(page.getByLabel("Appearance")).toHaveValue("Broad hands, a grey braid.");
  await expect(page.getByLabel("Secrets")).toHaveValue("");
  await expect(page.getByText("What was finished is here, and the rest is missing.")).toBeInViewport();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/somebody-broke.png` });
  // Keeper writes all of it anew.
  ai.breaks = "";
  ai.moves = [`${written}She rowed the thief across.\nEND`];
  await button(page, "Back").click();
  await button(page, "Go on").click();
  await expect(page.getByLabel("Secrets")).toHaveValue("She rowed the thief across.");
  await expect(page.locator("main")).not.toContainText("the rest is missing");
});

test("somebody new is written from one sentence, and only that sentence is sent", async ({ page }) => {
  await enter(page);
  await page.goto("/#/collection/new");
  const sentence = "A ferrywoman who rowed the thief across.";
  await page.getByLabel("Who is it?").fill(sentence);
  await expect(page.getByText("The Attic gets this sentence, and nothing else of yours.")).toBeVisible();
  const before = ai.asked.length;
  let answer = () => {};
  ai.meanwhile = () => new Promise((resolve) => (answer = resolve));
  await button(page, "Go on").click();
  await expect(button(page, "Keeper is writing")).toBeVisible();
  await expect.poll(() => ai.asked.length).toBe(before + 1);
  await button(page, "Stop").click();
  answer();
  ai.meanwhile = async () => {};
  await expect(button(page, "Go on")).toBeVisible();
  await expect(page.getByLabel("Who is it?")).toHaveValue(sentence);

  ai.moves = [
    `DRAFT character
Name: Marta Quill
Age: 52
Line: She runs the ferry at Low Harbour.
Traits: Blunt
## Appearance
Broad hands, a grey braid.
## Secrets
She rowed the thief across.
## Example lines
Sam: "Did you sleep?"
Marta: "Not much. The wind kept me up."
## Opening
Marta holds out a hand for the fare.
END`,
  ];
  await button(page, "Go on").click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Marta Quill");
  await expect(page.getByLabel("Age")).toHaveValue("52");
  await expect(page.getByLabel("Appearance")).toHaveValue("Broad hands, a grey braid.");
  await expect(page.getByLabel("Secrets")).toHaveValue("She rowed the thief across.");
  await expectAccessible(page);
  const { messages, tools } = ai.asked.at(-1)!;
  expect(messages.map(({ role }) => role)).toEqual(["system", "user"]);
  expect(messages[1]!.content).toBe(sentence);
  expect(tools).toBeUndefined();
  // The line gives nothing away yet.
  await expect(page.getByText(/The line may/)).toHaveCount(0);
  await page.getByLabel("In one line").fill("She rowed the thief across.");
  await expect(page.getByText("The line may give away what stands in “Secrets”.")).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("In one line").fill("Runs the ferry.");

  // Going back and on again writes nothing over.
  await button(page, "Back").click();
  await button(page, "Go on").click();
  await expect(page.getByLabel("In one line")).toHaveValue("Runs the ferry.");
  expect(ai.asked).toHaveLength(before + 2);
  await button(page, "Back").click();
  await page.getByLabel("Who is it?").fill("Somebody else.");
  await expect(page.getByText("what you changed on the next pages goes")).toBeVisible();
  await page.getByLabel("Who is it?").fill(sentence);
  await button(page, "Go on").click();
  // The person has a story, and nothing of it goes along.
  expect(JSON.stringify(messages)).not.toMatch(/Lantern|Greywether/);

  await button(page, "Go on").click();
  await expect(page.getByLabel("How they talk")).toHaveValue(/The wind kept me up/);
  await expect(page.getByLabel("What they say first")).toHaveValue("Marta holds out a hand for the fare.");
  await button(page, "Save").click();
  await expect(page).toHaveURL(/\/change$/);
  await expect(page.getByRole("textbox", { name: "Secrets, text" })).toHaveValue("She rowed the thief across.");
  await expect(page.getByText("Blunt", { exact: true }).first()).toBeVisible();
});

test("a sentence that was meant for Keeper does not become what everybody is told", async ({ page }) => {
  await enter(page);
  await page.goto("/#/collection/new");
  const sentence = "A watchman who is afraid of the dark and has told nobody.";
  await page.getByLabel("Who is it?").fill(sentence);
  await expect(page.getByText("The Attic gets this sentence, and nothing else of yours.")).toBeVisible();
  const before = ai.asked.length;
  await button(page, "Write it all myself").click();
  await expect(page).toHaveURL(/\/change$/);
  await expect(page.getByRole("textbox", { name: "Secrets, text" })).toHaveValue(sentence);
  await expect(page.getByLabel("In one line")).toHaveValue("");
  expect(ai.asked).toHaveLength(before);
});

test("it finds what others published, and our server learns nothing of the search", async ({ page }) => {
  const id = "7c1f0a52-3b7e-4f0d-9a34-2f6f7f1f0c11";
  const wren = {
    id,
    kind: "scene",
    name: "The Lamp House",
    summary: "A keeper, a storm, and a lamp that will not light.",
    tags: ["sea"],
    level: "sfw",
    themes: [],
    creator: { id: "0a6e1c39-52d4-4c43-8a5e-6f0b7c2d9e44", name: "Ada Fen" },
    revision: 1,
    picture: "5d2b9b1e-7a43-4be5-8f7c-1f0e3d6a7b22",
  };
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) asked.push(request.url() + (request.postData() ?? ""));
  });
  await page.route("**/api/library/catalogue*", (route) =>
    route.fulfill({ json: { entries: [wren], gone: [], latest: 1, next: null } }),
  );
  await enter(page);
  await button(page, "Ask Keeper").click();
  asked.length = 0;
  ai.moves = [
    { library: { words: "lighthouse storm" } },
    { open: { page: "item", ref: "item-1" } },
    "One fits: a scene by the sea.",
  ];
  await ask(page, "Is there something with a lighthouse in the library?");
  const found = panel(page).getByRole("list", { name: "From the library" });
  await expect(found.getByRole("link")).toContainText(/The Lamp House\s*Scene, by Ada Fen\.\s*A keeper/);
  await expect(panel(page)).toContainText("One fits");
  expect(asked.filter((one) => one.includes("/library/"))).toEqual([
    "http://localhost:8094/api/library/catalogue?since=0",
  ]);
  expect(asked.join()).not.toMatch(/lighthouse|storm/);
  for (const [name, size] of Object.entries(sizes)) {
    await page.setViewportSize(size);
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/library-${name}-light.png` });
  }
  await panel(page).getByRole("link", { name: "Look at The Lamp House" }).click();
  await expect(page).toHaveURL(new RegExp(`#/library/item/${id}$`));
  await expect(page.getByRole("heading", { name: "The Lamp House", level: 1 })).toBeAttached();
});

test("what the person wrote in a draft stays when Keeper writes it again", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  ai.moves = [{ draft: odile }, "Here she is."];
  await ask(page, "Make a nun");
  const draft = panel(page).getByRole("region", { name: "Draft: Sister Odile" });
  await draft.getByRole("button", { name: "Change In one line" }).click();
  await draft.getByRole("textbox", { name: "In one line, draft" }).fill("My own line.");
  ai.moves = [{ draft: { ref: "draft-1", line: "Carries letters." } }, "Shorter now."];
  await ask(page, "Make the line shorter");
  await expect(draft).toContainText("Keeper wrote “In one line” again. Your own words stay.");
  await draft.getByRole("button", { name: "Throw away In one line" }).click();
  await expect(draft).toContainText("Carries letters.");
  await expect(draft).not.toContainText("Your own words stay.");

  // A new text that forgets the old one can go after it instead.
  await draft.getByRole("button", { name: "Keep Appearance" }).click();
  ai.moves = [
    { draft: { ref: "draft-1", line: "Reads letters.", sections: [{ title: "Appearance", text: "A scar on one hand.", reader: "narrator" }] } },
    "A scar.",
  ];
  await ask(page, "Give her a scar");
  await expect(draft).toContainText("The new text of “Appearance” leaves out most of what stands there now.");
  await expect(draft).toContainText("only for the narrator, but every AI in the story reads that section.");
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/shorter-computer-light.png` });
  await draft.getByRole("button", { name: "Add to Appearance instead" }).click();
  await expect(draft).toContainText(/flour on a grey habit[^]*A scar on one hand/);
  await expect(draft).not.toContainText("leaves out most");
});

test("it asks before an answer takes more than usual", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  const long = (at: number) => ({ words: `${at} ${"qzxv wqkj ".repeat(4_000)}` });
  ai.moves = [{ draft: { ...odile, ...whole, age: 50 } }, ...[1, 2, 3, 4, 5, 6].map((at) => ({ search: long(at) }))];
  await ask(page, "Make a nun, and look at everything");
  const question = panel(page).getByRole("group", { name: /This answer has taken about [0-9,]+ tokens/ });
  // Below the draft that they may be reading, which stays where it is.
  await panel(page).getByRole("button", { name: "Keeper asks you something" }).click();
  await expect(question).toBeInViewport();
  const { length } = ai.asked;
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/go-on.png` });
  ai.moves = ["There she is."];
  await question.getByRole("button", { name: "Go on" }).click();
  await expect(panel(page)).toContainText("There she is.");
  await expect(question).toHaveCount(0);
  expect(ai.asked).toHaveLength(length + 1);
});

for (const size of ["computer", "phone"] as const) {
  test(`it opens from the message box while a story is played, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await page.goto(page.url().replace(/\/write$/, ""));
    const box = page.getByRole("textbox", { name: "Your message" });
    await expect(button(page, "Ask Keeper")).toHaveCount(1);
    await button(page, "Ask Keeper").click();
    ai.moves = ["Offer her tea."];
    await ask(page, "What could I do next?");
    await expect(panel(page)).toContainText("Offer her tea.");
    if (size === "computer") {
      // The story goes on beside it.
      await box.fill("I pour the tea.");
      await button(page, "Send").click({ trial: true });
      await box.fill("");
    }
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/playing-${size}.png` });
    await button(page, "Close Keeper").click();
    await expect(panel(page)).toHaveCount(0);
    await expect(button(page, "Ask Keeper")).toBeFocused();
    await expect(box).toHaveValue("");
  });
}

test("a map is changed in words: it shows as a draft, and only a press keeps it", async ({ page }) => {
  await enter(page);
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await button(page, "Draw").click();
  const mark = (name: string) => page.locator("[data-mark]").filter({ hasText: name });
  const say = async (words: string) => {
    await button(page, "Say what to change").click();
    await expect(page.getByText("This goes to Small One at The Attic")).toBeVisible();
    await page.getByRole("textbox", { name: "Say what to change" }).fill(words);
    await page.keyboard.press("Enter");
  };
  const draft = page.getByRole("region", { name: "What Keeper would change" });

  // The story asks once before a new service may read it.
  ai.moves = ["MAP\nadd river from the north to the south\nadd place: Old Mill, north of The Lantern Inn\nscatter pines in the west\nEND"];
  await say("A river, a mill and a wood");
  const question = panel(page).getByRole("group", { name: /wants to read this/ });
  await expect(question).toContainText("was never allowed to read this story");
  expect(ai.asked).toHaveLength(0);
  await question.getByRole("button", { name: "Let it read" }).click();
  await expect(draft).toContainText("“A river, a mill and a wood”");
  await expect(panel(page)).toHaveCount(0);
  await expect(mark("Old Mill")).toBeVisible();
  await expectAccessible(page);
  const line = (name: string) => draft.getByRole("checkbox", { name });
  const things = page.locator(".thing");
  await expect(things).not.toHaveCount(0);
  await line("Scatter pines in the west").uncheck();
  await expect(things).toHaveCount(0);
  await expect(mark("Old Mill")).toBeVisible();
  await draft.getByRole("button", { name: "Change it" }).click();
  await expect(mark("Old Mill")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Say what to change" })).toHaveValue("A river, a mill and a wood");

  await page.setViewportSize({ width: 411, height: 801 });
  ai.moves = ["MAP\nadd place: Old Mill, north of The Lantern Inn\nadd place: Watchtower, in the east\nadd dragon\nEND"];
  await page.keyboard.press("Enter");
  await expect(page.getByText("There is no “dragon” on this map.")).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await expectAccessible(page);
  // What is taken out goes from the map at once, and is not kept.
  const keep = draft.getByRole("button", { name: "Keep" });
  await line("Add place: Old Mill").uncheck();
  await line("Add place: Watchtower").uncheck();
  await expect(draft).toContainText("Tick what you want.");
  await expect(keep).toBeDisabled();
  await line("Add place: Old Mill").check();
  await expect(draft).toContainText("Tap what you don’t want.");
  await expect(mark("Watchtower")).toHaveCount(0);
  await keep.click();
  await expect(draft).toHaveCount(0);
  await expect(mark("Old Mill")).toBeVisible();
  await expect(mark("Watchtower")).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(mark("Old Mill")).toHaveCount(0);

  // It answers in words when it cannot tell what is meant.
  ai.moves = ["Which side should it be on?"];
  await say("A wood");
  await expect(panel(page)).toContainText("Which side should it be on?");

  // On the map its button stands above it.
  await panel(page).getByRole("button", { name: "Close" }).click();
  await expect(button(page, "Ask Keeper")).toHaveCount(1);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/bar-phone.png` });
  await button(page, "Ask Keeper").click();
  ai.moves = ["It has two places."];
  await ask(page, "What is on it?");
  await expect(panel(page)).toContainText("It has two places.");
  await panel(page).getByRole("button", { name: "Close" }).click();

  // Words that led to nothing come back.
  ai.moves = ["MAP\nadd dragon\nEND", "MAP\nadd dragon\nEND"];
  await say("A dragon");
  await expect(panel(page)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Say what to change" })).toHaveValue("A dragon");
});

test("what Keeper puts on a map comes into sight on a phone and stays there, and no name lies on another", async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 801 });
  await enter(page);
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await button(page, "Draw").click();
  ai.moves = [
    "MAP\nadd house, west of Greywether Pass\nadd well, east of Greywether Pass\nadd fire, east of The Lantern Inn\nadd place: Old Mill, west of The Lantern Inn\nadd place: Old Watchtower, south of The Lantern Inn\nEND",
  ];
  await button(page, "Say what to change").click();
  await page.getByRole("textbox", { name: "Say what to change" }).fill("More around it");
  await page.keyboard.press("Enter");
  await panel(page).getByRole("button", { name: "Let it read" }).click();
  const draft = page.getByRole("region", { name: "What Keeper would change" });
  await expect(draft).toBeVisible();
  const view = page.locator(".view");
  const added = page.locator(".thing, .mark:not(:has-text('Greywether Pass'), :has-text('The Lantern Inn'))");
  /** How many of them have their middle in sight. */
  const inSight = async () => {
    const map = (await view.boundingBox())!;
    const all = await Promise.all((await added.all()).map((one) => one.boundingBox()));
    const isIn = (one: (typeof all)[number]) => {
      const [x, y] = [one!.x + one!.width / 2 - map.x, one!.y + one!.height / 2 - map.y];
      return x > 0 && x < map.width && y > 0 && y < map.height;
    };
    return all.filter(isIn).length;
  };
  await expect(added).toHaveCount(5);
  await expect.poll(inSight).toBe(5);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/map-added-draft.png` });
  await draft.getByRole("button", { name: "Keep" }).click();
  await expect(draft).toHaveCount(0);
  await expect.poll(inSight).toBe(5);

  // From far away some have no room for their names. They come back closer up.
  const names = page.locator(".mark .name");
  const written = () =>
    names.evaluateAll((all) => all.filter((one) => getComputedStyle(one).opacity === "1").map((one) => one.getBoundingClientRect().toJSON() as DOMRect));
  const overlaps = async () => {
    const all = await written();
    const meet = (a: DOMRect, b: DOMRect) => a.left + 6 < b.right && b.left + 6 < a.right && a.top + 6 < b.bottom && b.top + 6 < a.bottom;
    return all.flatMap((one, at) => all.slice(at + 1).filter((other) => meet(one, other))).length;
  };
  while (await button(page, "Further away").isEnabled()) await button(page, "Further away").click();
  await expect.poll(overlaps).toBe(0);
  await expectAccessible(page);
  for (let n = 0; n < 4; n++) await button(page, "Closer").click();
  await expect.poll(async () => (await written()).length).toBe(4);
});

test("who should stay does not go with their story either", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  ai.moves = [{ clear_out: { group: { kind: "everything" } } }, "Here it is."];
  await ask(page, "Delete everything except Marta");
  await panel(page).getByRole("button", { name: /^Delete/ }).click();
  const review = page.getByRole("dialog", { name: /^Delete/ });
  await expect(review.getByRole("checkbox", { name: "Snowed In at the Lantern" }).first()).toBeChecked();
  await expect(review.getByRole("checkbox", { name: "Osric Vane" })).toBeChecked();
  await expect(review.getByRole("checkbox", { name: "Marta Quill" })).not.toBeChecked();
  await review.getByText("They go into the trash can.").scrollIntoViewIfNeeded();
  await review.getByRole("button", { name: /^Delete/ }).click();
  await expect(review).toHaveCount(0);
  await panel(page).getByRole("button", { name: "Close" }).click();
  await page.goto("#/collection");
  await page.getByRole("radio", { name: "In your stories (1)" }).check();
  await expect(page.locator("main")).toContainText("Marta Quill");
  await expect(page.locator("main")).not.toContainText("Osric Vane");
});

test("after text by others nothing is ticked for deleting, until the person ticks it", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await enter(page);
  await page.evaluate(async () => {
    const { data } = window as unknown as { data: { list: (what: string) => Promise<{ id: string; content: object }[]>; save: (item: object) => Promise<string> } };
    for (const { id, content } of await data.list("chat")) await data.save({ id, collection: "chat", content: { ...content, drafted_from_outside: true } });
    // One with the name of the story, as after bringing in a chat.
    const [first] = await data.list("character");
    await data.save({ id: first!.id, collection: "character", content: { ...first!.content, name: "Snowed In at the Lantern" } });
  });
  await button(page, "Ask Keeper").click();
  ai.moves = [{ read: { ref: "story-1" } }, { clear_out: { refs: ["story-1"] } }, "Here it is."];
  await ask(page, "Read my story, then delete it");
  await panel(page).getByRole("button", { name: "Let it read" }).click();
  await panel(page).getByRole("button", { name: /^Delete/ }).click();
  const review = page.getByRole("dialog", { name: /^Delete/ });
  await expect(review).toContainText("Keeper has read text by somebody else");
  await expect(review).toContainText("Delete which of these?");
  for (const box of await review.getByRole("checkbox").all()) await expect(box).not.toBeChecked();
  const remove = review.getByRole("button", { name: /^Delete/ });
  await expect(remove).toBeDisabled();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/delete-unticked.png` });
  // At the top of the list and at its end. It only ticks: Delete opens at the end.
  await expect(review.getByRole("button", { name: "Tick all" })).toHaveCount(2);
  await expect(review).toContainText(/Snowed In at the Lantern\s*Character\. Stays, because the scene “Snowed In at the Lantern” and 1 more use it/);
  await review.getByRole("button", { name: "Tick all" }).first().click();
  await expect(review.getByRole("checkbox").first()).toBeChecked();
  await review.getByText(/into the trash can\./).scrollIntoViewIfNeeded();
  await expect(remove).toBeEnabled();
  await remove.click();
  await expect(panel(page)).toContainText("In the trash can now: Snowed In at the Lantern");

  // A long list: ticked at the top, and Delete still waits for the end.
  ai.moves = [{ clear_out: { group: { kind: "any" } } }, "Here is all of it."];
  await ask(page, "Delete everything that I have");
  await panel(page).getByRole("button", { name: "Let it read" }).click();
  await panel(page).getByRole("button", { name: /^Delete all/ }).click();
  await expect(remove).toBeDisabled();
  await review.getByRole("button", { name: "Tick all" }).first().click();
  await expect(remove).toHaveText(/Delete \d+/);
  await expect(remove).toBeDisabled();
  await expect(review).toContainText("Scroll to the end first");
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/delete-ticked.png` });
  await review.getByText("They go into the trash can.").scrollIntoViewIfNeeded();
  await expect(remove).toBeEnabled();
});

test("of two scenes with one name neither is ticked, and whoever is deleted leaves the one that stays", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await enter(page);
  const made = await page.evaluate(async () => {
    type Scene = { id: string; name: string; cast: { piece: string }[] };
    type Item = { id: string; content: Scene };
    const { data } = window as unknown as { data: { list: (what: string) => Promise<Item[]>; save: (item: object) => Promise<string> } };
    const [scene] = await data.list("scene");
    const people = await data.list("character");
    const { cast } = scene!.content;
    const id = crypto.randomUUID();
    const other = { ...scene!.content, id, cast: cast.slice(0, 1) };
    await data.save({ id, collection: "scene", content: other });
    const nameOf = (one: { piece: string }) => people.find(({ id }) => id === one.piece)!.content.name;
    return { id, scene: other.name, person: nameOf(cast[0]!), others: cast.length - 1 };
  });
  expect(made.others).toBeGreaterThan(0);
  await button(page, "Ask Keeper").click();
  ai.moves = [{ search: { words: made.scene, kind: "scene" } }, "There are two."];
  await ask(page, `Delete my old scene ${made.scene}`);
  await expect(panel(page)).toContainText("There are two.");
  const [ref] = JSON.stringify(ai.asked.at(-1)).match(/scene-\d+/)!;
  ai.moves = [{ clear_out: { refs: [ref] } }, "Here it is."];
  await ask(page, "Delete the old one");
  await expect(panel(page)).toContainText("Which of these do you mean?");
  await panel(page).getByRole("button", { name: "Look and choose" }).click();
  const review = page.getByRole("dialog", { name: /^Delete/ });
  await expect(review).toContainText("Which one do you mean?");
  const boxes = review.getByRole("checkbox", { name: made.scene });
  await expect(boxes).toHaveCount(2);
  for (const box of await boxes.all()) await expect(box).not.toBeChecked();
  await expect(review).toContainText(`Scene, with ${made.person}, `);
  await expect(review.getByRole("button", { name: "Tick all" })).toHaveCount(0);
  await expect(review.getByRole("button", { name: /^Delete/ })).toBeDisabled();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/delete-twins.png` });
  await review.getByRole("button", { name: "Keep them" }).click();
  await panel(page).getByRole("button", { name: "Close" }).click();

  // Somebody deleted by hand: the window names the scenes that lose them, and then they are gone from there.
  await page.goto("/#/collection");
  await page.getByRole("searchbox").fill(made.person);
  await page.getByRole("list", { name: "Characters", exact: true }).getByRole("button", { name: made.person }).click();
  await button(page, "Share, save or delete").click();
  await button(page, "Delete").click();
  await expect(page.getByRole("dialog")).toContainText("2 scenes lose it");
  await expect(page.getByRole("dialog")).toContainText(`(with ${made.person}, made today at `);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/delete-one.png` });
  await button(page, "Delete it").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto(`/#/collection/${made.id}/change`);
  await expect(page.locator('[data-part="people"]')).toContainText("Nobody is in it yet.");
});

test("after Keeper read text by others, only the changes that are ticked are kept", async ({ page }) => {
  await enter(page);
  await button(page, "Ask Keeper").click();
  ai.moves = [{ read: { ref: "story-1" } }, "Snow closed the road."];
  await ask(page, "What happened so far?");
  await panel(page).getByRole("button", { name: "Let it read" }).click();
  await expect(panel(page)).toContainText("Snow closed the road.");
  await panel(page).getByRole("button", { name: "Close" }).click();

  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await button(page, "Draw").click();
  const mark = (name: string) => page.locator("[data-mark]").filter({ hasText: name });
  ai.moves = ["MAP\nadd place: Old Mill, north of The Lantern Inn\nadd place: Watchtower, in the east\nEND"];
  await button(page, "Say what to change").click();
  await page.getByRole("textbox", { name: "Say what to change" }).fill("A mill and a tower");
  await page.keyboard.press("Enter");
  const draft = page.getByRole("region", { name: "What Keeper would change" });
  const keep = draft.getByRole("button", { name: "Keep" });
  await expect(draft).toContainText("Tick what you want.");
  await expect(keep).toBeDisabled();
  await expect(mark("Old Mill")).toHaveCount(0);

  await draft.getByRole("checkbox", { name: "Add place: Old Mill" }).check();
  await expect(mark("Old Mill")).toBeVisible();
  await keep.click();
  await expect(draft).toHaveCount(0);
  await expect(mark("Old Mill")).toBeVisible();
  await expect(mark("Watchtower")).toHaveCount(0);
});

for (const size of ["computer", "phone"] as const) {
  test(`places with only a name are said, described on a press, or left empty, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
    await button(page, "Draw").click();
    ai.moves = ["MAP\nadd place: Old Mill, north of The Lantern Inn\nadd place: Ferry Landing, east of The Lantern Inn\nEND"];
    await button(page, "Say what to change").click();
    await page.getByRole("textbox", { name: "Say what to change" }).fill("A mill and a ferry");
    await page.keyboard.press("Enter");
    await panel(page).getByRole("button", { name: "Let it read" }).click();
    await page.getByRole("region", { name: "What Keeper would change" }).getByRole("button", { name: "Keep" }).click();
    await button(page, "Done").click();
    await button(page, "Ask Keeper").click();
    const line = panel(page).getByRole("group", { name: "What is still empty" });
    const both = /^(Old Mill and Ferry Landing|Ferry Landing and Old Mill) have no description yet\./;
    const isSaid = async () => {
      await panel(page).getByRole("button", { name: "Start over" }).click();
      await expect(line).toContainText(both);
    };
    await isSaid();
    await line.scrollIntoViewIfNeeded();
    await settled(page);
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/places-line-${size}.png` });

    const before = ai.asked.length;
    const describes = (name: string, line: string, text: string) => ({ kind: "place", name, line, sections: [{ title: "Description", text }] });
    ai.moves = [{
      draft: describes("Old Mill", "A watermill that has stood still for years.", "The wheel is green with moss, and swallows nest in the hopper. It smells of old flour and wet stone."),
      "draft#2": describes("Ferry Landing", "Where the flat ferry ties up.", "A few planks on posts, a bell on a rope, and a bench for whoever waits. The river is loud here."),
    }];
    await line.getByRole("button", { name: "Fill in" }).click();
    const question = panel(page).getByRole("button", { name: "Let it read" });
    const card = panel(page).getByRole("region", { name: "Draft: Old Mill" });
    await expect(question.or(card)).toBeVisible();
    if (await question.isVisible()) await question.click();
    await expect(card).toContainText("swallows nest in the hopper");
    await expect(line).toHaveCount(0);
    expect(ai.asked.length - before).toBe(1);
    await settled(page);
    await expectAccessible(page);
    await card.scrollIntoViewIfNeeded();
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/places-card-${size}.png` });
    await card.getByRole("button", { name: "Keep all", exact: true }).click();
    await expect(card.getByRole("button", { name: /^Keep/ })).toHaveCount(0);

    // The other one is offered again in a new conversation, and can stay without.
    await panel(page).getByRole("button", { name: "Start over" }).click();
    await expect(line).toContainText("Ferry Landing has no description yet.");
    await line.getByRole("button", { name: "Leave empty" }).click();
    await expect(line).toContainText("Stays empty.");
    await button(page, "Close Keeper").click();

    // Its description stands on the map, where the name was.
    await page.locator("[data-mark]").filter({ hasText: "Old Mill" }).click();
    await expect(page.locator("main")).toContainText("A watermill that has stood still for years.");
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/places-map-${size}.png` });
  });
}

test("nothing of the map lies over Keeper’s window", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await enter(page);
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  const { x, y } = (await button(page, "Closer").boundingBox())!;
  await button(page, "Ask Keeper").click();
  await settled(page);
  const window = (await panel(page).boundingBox())!;
  // Or this test would say nothing.
  expect(x > window.x && y > window.y && y < window.y + window.height).toBe(true);
  const covered = await panel(page).evaluate((dialog) => {
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    let count = 0;
    for (let x = left + 12; x < right - 12; x += 8) {
      for (let y = top + 30; y < bottom - 30; y += 8) {
        if (!dialog.contains(document.elementFromPoint(x, y))) count += 1;
      }
    }
    return count;
  });
  expect(covered).toBe(0);
});

for (const size of ["computer", "phone"] as const) {
  test(`who belongs to whom is drafted for both pages, and stands there once it is kept, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await page.locator("button[data-row]").filter({ hasText: "Marta Quill" }).first().click();
    const ties = page.getByRole("region", { name: "Connections" });
    await ties.getByRole("button", { name: "Let Keeper fill it in" }).click();
    const box = panel(page).getByRole("textbox", { name: "Ask Keeper" });
    await expect(box).toHaveValue(/^Fill in the connections of Marta Quill/);
    // Nothing is sent before a press.
    expect(ai.asked).toEqual([]);
    const tied = { more_of_them: { ref: "Marta Quill", ties: [{ who: "Osric Vane", what: "old friend", line: "Osric owes Marta a boat.", back: "old friend", back_line: "Marta lent Osric her boat." }, { who: "Hild", what: "aunt" }] } };
    ai.moves = [
      { read: { ref: "story-1" } },
      { search: { words: "marta" }, "search#2": { words: "osric" } },
      // The first time it only hears what stands there.
      tied,
      tied,
      "Here they are.",
    ];
    await box.fill("Make Osric an old friend of Marta");
    await panel(page).getByRole("button", { name: "Ask", exact: true }).click();
    await panel(page).getByRole("button", { name: "Let it read", exact: true }).click();
    const mine = panel(page).getByRole("region", { name: "Draft: Marta Quill" });
    const theirs = panel(page).getByRole("region", { name: "Draft: Osric Vane" });
    await expect(mine).toContainText("Connection: Osric Vane");
    await expect(mine).toContainText("They have no page, so only the name stands there");
    await expect(theirs).toContainText("Marta lent Osric her boat.");
    await expectAccessible(page);
    if (process.env.PICTURES) {
      await mine.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/ties-card-${size}.png` });
    }
    await mine.getByRole("button", { name: "Keep all" }).click();
    await theirs.getByRole("button", { name: "Keep Connection: Marta Quill" }).click();
    await expect(mine).toContainText("Kept");
    await expect(theirs).toContainText("Kept");
    await panel(page).getByRole("button", { name: "Close Keeper" }).click();
    await expect(ties.getByRole("button", { name: /Osric Vane old friend/ })).toContainText("Osric owes Marta a boat.");
    await expect(ties).toContainText("Hild");
    if (process.env.PICTURES) {
      await ties.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/ties-page-${size}.png` });
    }
  });
}

test("it keeps the model that was picked for it", async ({ page }) => {
  await enter(page);
  const own = page.getByRole("combobox", { name: "Keeper" });
  await button(page, "Ask Keeper").click();
  await panel(page).getByRole("button", { name: /Small One/ }).click();
  await panel(page).getByRole("combobox", { name: "Which AI answers here" }).selectOption({ index: 1 });
  await panel(page).getByRole("button", { name: "Close" }).click();
  await page.goto("#/services");
  await expect(own).toHaveValue("1");
  await expect(page.getByRole("combobox", { name: "Writes the story" })).toHaveValue("0");
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keepers-model.png`, fullPage: true });
  await own.selectOption({ label: "The same as the story" });
  await expect(own).toHaveValue("none");
});

test("on the page of a story a change stays in that story, and it leads to what it cannot do", async ({ page }) => {
  await enter(page);
  const story = page.url();
  await page.locator("button[data-row]").filter({ hasText: "Marta Quill" }).first().click();
  const line = page.getByRole("textbox", { name: "In one line", exact: true });
  await expect(line).toBeVisible();
  const before = await line.inputValue();
  await button(page, "Ask Keeper").click();
  ai.moves = [
    { read: { ref: "character-2" } },
    { draft: { ref: "character-2", line: "Keeps the inn, and a brass telescope." } },
    "Here is the new line.",
  ];
  await ask(page, "Give her a telescope");
  await panel(page).getByRole("button", { name: "Let it read" }).click();
  const draft = panel(page).getByRole("region", { name: "Draft: Marta Quill" });
  await expect(draft).toContainText("Counts only in Snowed In at the Lantern.");
  await expect(line).toHaveValue(before);
  for (const viewport of Object.values(sizes)) {
    await page.setViewportSize(viewport);
    await expect(draft).toBeVisible();
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-only-here-${viewport.width}.png` });
  }
  await page.setViewportSize(sizes.computer);
  await draft.getByRole("button", { name: "Keep In one line" }).click();
  await expect(line).toHaveValue("Keeps the inn, and a brass telescope.");
  await expect(page.getByText("Changes here count only in this story.")).toBeVisible();
  await expect(button(page, "Also change the original")).toBeVisible();

  ai.moves = [{ explain: { topic: "together" }, open: { page: "together", ref: "story-1" } }, "You invite them there."];
  await ask(page, "Can my friend join?");
  await expect(panel(page)).toContainText("You invite them there.");
  expect(ai.sent).toContain("up to five people");
  await panel(page).getByRole("link", { name: "Play Snowed In at the Lantern with others" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Play it with others" })).toBeVisible();

  await page.goto("/#/collection");
  await expect(page.getByText("Marta Quill").first()).toBeVisible();
  await expect(page.getByText(/brass telescope/).and(page.locator("main *"))).toHaveCount(0);
  await page.goto(story);
  await expect(page.locator("button[data-row]").filter({ hasText: "Marta Quill" }).first()).toContainText("telescope");
});

for (const size of ["computer", "phone"] as const) {
  test(`in the middle of a story it changes the Ledger and what is remembered, on a ${size}`, async ({ page }) => {
    test.slow();
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await page.goto(page.url().replace(/\/write$/, ""));
    // The Ledger notes things on a message.
    ai.moves = ["The fire crackles.", "The fire crackles.", "The fire crackles."];
    await page.getByRole("textbox", { name: "Your message" }).fill("I sit down by the fire.");
    await button(page, "Send").click();
    await page.getByRole("dialog").getByRole("button", { name: "Allow" }).click();
    await expect(page.getByText("The fire crackles.").first()).toBeVisible();
    // Until then they talk on, and would take an answer that is meant for Keeper.
    await expect(page.getByText(/^They stopped/)).toBeVisible({ timeout: 30_000 });
    await button(page, "Ask Keeper").click();
    ai.moves = [
      { read: { ref: "story-1", part: "ledger" }, "read#2": { ref: "story-1", part: "remembered" } },
      {
        correct: {
          ledger: [
            { who: "Marta Quill", line: "wears wool shawl", now: "wrapped twice" },
            { who: "Marta Quill", line: "heading to", now: "the pass" },
          ],
          remembered: [{ text: "Marta keeps a spare key under the bench.", learns: ["Marta Quill"] }],
        },
      },
      "Look at the draft.",
    ];
    await ask(page, "Marta puts on her shawl, and remember the spare key");
    const draft = panel(page).getByRole("region", { name: /^Draft: / });
    await expect(draft).toContainText("wrapped twice");
    await expect(draft).toContainText(/Known to:? .*Marta Quill/);
    // Where she is heading is changed on the map, by the person.
    await expect(panel(page).getByRole("link", { name: /map/i })).toBeVisible();
    await settled(page);
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-corrects-${size}.png` });
    await draft.getByRole("button", { name: "Keep Marta Quill: wears wool shawl" }).click();
    await draft.getByRole("button", { name: "Keep New memory" }).click();
    await expect(draft.getByRole("button", { name: /^Keep / })).toHaveCount(0);

    // Now that somebody's clothes stand there, it says whose are missing.
    await panel(page).getByRole("button", { name: "Start over" }).click();
    const line = panel(page).getByRole("group", { name: "What is still empty" });
    await expect(line).toContainText("Robin, Osric Vane, and Pim Hallow have no clothes in the Ledger yet.");
    await expect(panel(page).getByRole("button", { name: "Fill in the missing age of Robin" })).toBeVisible();
    // It starts below the edge, and the window says that there is more.
    if (size === "phone") {
      const more = panel(page).getByRole("button", { name: "More below" });
      await expect(more).toBeVisible();
      await expectAccessible(page);
      if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/more-below-${size}.png` });
      await more.click();
      await expect(more).toBeHidden();
      await expect(line.getByRole("button", { name: "Fill in" })).toBeInViewport();
    }
    await expectAccessible(page);
    await line.scrollIntoViewIfNeeded();
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/clothes-line-${size}.png` });
    const before = ai.asked.length;
    const wears = (who: string, piece: string, now: string) => ({ who, line: `wears ${piece}`, now });
    const ledgerOf = [wears("Osric Vane", "fur coat", "wet with snow"), wears("Robin", "travel cloak", "drying by the fire"), wears("Pim Hallow", "straw hat", "worn"), { who: "Osric Vane", line: "doing", now: "Not asked for" }];
    ai.moves = [{ correct: { ledger: ledgerOf } }];
    await line.getByRole("button", { name: "Fill in" }).click();
    await expect(draft).toContainText("wet with snow");
    await expect(draft).not.toContainText("Not asked for");
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/clothes-card-${size}.png` });
    expect(ai.asked.length - before).toBe(1);

    // What they wear can be saved as an outfit, and no AI has a part in it.
    await draft.getByRole("button", { name: "Keep all" }).click();
    await expect(draft.getByRole("button", { name: /^Keep / })).toHaveCount(0);
    const clothes = panel(page).getByRole("group", { name: "Clothes that are no outfit yet" });
    await expect(clothes).toContainText("What Marta Quill, Osric Vane, and Pim Hallow wear here is not saved as an outfit yet.");
    await settled(page);
    await expectAccessible(page);
    await clothes.scrollIntoViewIfNeeded();
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/outfit-line-${size}.png` });
    await clothes.getByRole("button", { name: /^Save as/ }).click();
    const outfit = panel(page).getByRole("group", { name: "Outfit of Osric Vane", exact: true });
    await expect(outfit.getByLabel("Clothes")).toHaveValue("fur coat (wet with snow)");
    await expect(outfit.getByRole("radio", { name: "This story" })).toBeChecked();
    await outfit.getByLabel("Name", { exact: true }).fill("Winter");
    await outfit.getByLabel("Clothes").fill("fur coat, tall boots");
    await settled(page);
    await expectAccessible(page);
    await outfit.scrollIntoViewIfNeeded();
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/outfit-form-${size}.png` });
    await outfit.getByRole("radio", { name: "Every story" }).check();
    await expect(outfit).toContainText("Goes onto the page of Osric Vane in your collection.");
    await outfit.getByRole("button", { name: "Save" }).click();
    await expect(outfit).toContainText("Saved as “Winter”, for every story.");
    expect(ai.asked.length - before).toBe(1);
    await button(page, "Close Keeper").click();

    await beside(page, "Ledger");
    const ledger = page.getByRole("dialog", { name: "Ledger" });
    if (size === "phone") await ledger.getByRole("button", { name: /Marta Quill/ }).first().click();
    await expect(ledger).toContainText("wrapped twice");
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-corrected-${size}.png` });
  });
}

for (const size of ["computer", "phone"] as const) {
  test(`it picks a trait, and a mood with the switch that it needs, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await page.goto(page.url().replace(/\/write$/, ""));
    ai.moves = ["The fire crackles.", "The fire crackles.", "The fire crackles."];
    await page.getByRole("textbox", { name: "Your message" }).fill("I sit down by the fire.");
    await button(page, "Send").click();
    await page.getByRole("dialog").getByRole("button", { name: "Allow" }).click();
    await expect(page.getByText("The fire crackles.").first()).toBeVisible();
    await button(page, "Ask Keeper").click();
    ai.moves = [
      { read: { ref: "story-1", part: "ledger" }, "search#2": { words: "marta" } },
      { read: { ref: "character-2" } },
      {
        draft: { ref: "character-2", traits: ["Blunt"] },
        "correct#2": { ledger: [{ who: "Marta Quill", line: "feeling", now: "nervous" }] },
      },
      "Look at both drafts.",
    ];
    // This AI writes the story, so it may read everybody in it without a question.
    await ask(page, "Make Marta blunt, and nervous right now");
    await expect(panel(page)).toContainText("Look at both drafts.");
    const drafts = panel(page).getByRole("region", { name: /^Draft: / });
    await expect(drafts).toHaveCount(2);
    await expect(drafts.first()).toContainText("Trait: Blunt");
    await expect(drafts.last()).toContainText("Moods in this story");
    await settled(page);
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-traits-${size}.png` });
    await drafts.first().getByRole("button", { name: "Keep Trait: Blunt" }).click();
    await expect(drafts.first()).toContainText("Kept");
    await drafts.last().getByRole("button", { name: "Keep Marta Quill: feeling" }).click();
    await drafts.last().getByRole("button", { name: "Keep Moods in this story" }).click();
    await expect(panel(page).getByRole("button", { name: /^Keep / })).toHaveCount(0);
    await button(page, "Close Keeper").click();

    await page.getByRole("button", { name: /^Turns and settings/ }).first().click();
    await unfold(page, "How it is told");
    await expect(page.getByRole("switch", { name: "Moods" })).toBeChecked();
    await page.keyboard.press("Escape");
    await beside(page, "Ledger");
    const ledger = page.getByRole("dialog", { name: "Ledger" });
    if (size === "phone") await ledger.getByRole("button", { name: /Marta Quill/ }).first().click();
    await expect(ledger).toContainText("nervous");
  });
}

for (const size of ["computer", "phone"] as const) {
  test(`it writes the person's own text for a level and the note of a story when asked, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    ai.moves = [
      { own_words: { of: "sfw" } },
      { own_words: { of: "sfw", text: "Slow and cosy, with dry humour. Let {{user}} walk away from a quarrel." } },
      "Look whether it says what you mean.",
    ];
    await button(page, "Ask Keeper").click();
    await panel(page).getByRole("textbox", { name: "Ask Keeper" }).fill("From now on I want slow, cosy talk in all my SFW stories");
    await panel(page).getByRole("button", { name: "Ask", exact: true }).click();
    await expect(panel(page)).toContainText("It can tell what you like in stories.");
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-levels-question-${size}.png` });
    await button(page, "Let it read").click();
    const draft = panel(page).getByRole("region", { name: /^Draft: / });
    await expect(draft).toContainText("Every AI that writes in your SFW stories reads this.");
    await settled(page);
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-levels-${size}.png` });
    await draft.getByRole("button", { name: "Keep In all your SFW stories" }).click();
    await expect(draft).toContainText("Kept");

    ai.moves = [{ own_words: { of: "note", text: "It is always night." } }, "And the note."];
    await ask(page, "Write an author's note for this story: it is always night");
    await button(page, "Let it read").click();
    const note = panel(page).getByRole("region", { name: /^Draft: / }).last();
    await expect(note).toContainText("Every AI that writes in this story reads this.");
    await note.getByRole("button", { name: "Keep Author’s note" }).click();
    await expect(note).toContainText("Kept");
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-note-${size}.png` });
    await button(page, "Close Keeper").click();
    await expect(page.getByRole("textbox", { name: "Author's note" })).toHaveValue("It is always night.");
    await button(page, "Ask Keeper").click();
    await draft.first().getByRole("link", { name: "Open it" }).click();
    await expect(page.getByRole("textbox", { name: "In all your SFW stories", exact: true })).toHaveValue(/^Slow and cosy/);
  });
}

for (const size of ["computer", "phone"] as const) {
  test(`it drafts the menus for close scenes, and only a press writes them, on a ${size}`, async ({ page }) => {
    await page.setViewportSize(sizes[size]);
    await enter(page);
    ai.moves = [
      { close_menu: { of: "edge" } },
      {
        close_menu: {
          of: "edge", pace: "slow", leads: "changes",
          fields: [{ name: "When nervous", text: "They talk too much and straighten whatever is near.", when: "first_move" }],
          themes: [{ text: "Thunder outside", how: "ask_first" }],
        },
      },
      "Here is what I would change. Nothing counts before you keep it. Who may make the first move is yours to set, so I left that to you.",
    ];
    await button(page, "Ask Keeper").click();
    await panel(page).getByRole("textbox", { name: "Ask Keeper" }).fill("In my Edge menu: slow, who leads changes, a field for when they are nervous, and ask me first for thunder outside");
    await panel(page).getByRole("button", { name: "Ask", exact: true }).click();
    await expect(panel(page)).toContainText("Your menu for Edge");
    await button(page, "Let it read").click();
    const draft = panel(page).getByRole("region", { name: /^Draft: / });
    await expect(draft).toContainText("At the first move, for everybody, takes turns with the others");
    await expect(draft).toContainText("Counts in all your Edge stories that you play alone, and is sent only while a scene is close.");
    await settled(page);
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-close-${size}.png` });
    await draft.getByRole("button", { name: "Keep When nervous" }).click();
    await draft.getByRole("button", { name: "Keep How fast it goes" }).click();
    for (const name of ["When nervous", "How fast it goes"]) await expect(draft.getByRole("button", { name: `Keep ${name}` })).toHaveCount(0);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-close-kept-${size}.png` });
    // It is told what stands there now, and nothing that was not kept.
    ai.moves = [{ close_menu: { of: "edge" } }, "That is all of it."];
    await ask(page, "What stands in my Edge menu now?");
    await expect(panel(page)).toContainText("That is all of it.");
    const told = JSON.stringify(ai.asked.at(-1)!.messages.at(-1));
    expect(told).toContain("They talk too much");
    expect(told).toContain("slow");
    expect(told).not.toContain("Thunder");
  });
}

test("a bare press on the page of a menu is enough to work on it with Keeper", async ({ page }) => {
  await enter(page);
  await page.goto("/#/settings/nsfw");
  ai.moves = [{ close_menu: { of: "nsfw" } }, "Nothing is set there yet. What should change?"];
  await button(page, "Work on it with Keeper").click();
  await panel(page).getByRole("button", { name: "Ask", exact: true }).click();
  await button(page, "Let it read").click();
  await expect(panel(page)).toContainText("What should change?");
  expect(JSON.stringify(ai.asked.at(-1)!.messages.at(-1))).toContain("choices");
});

test("where the old word still stands after a change, the card says so, and one press asks for the rest", async ({ page }) => {
  await enter(page);
  await page.locator("button[data-row]").filter({ hasText: "Marta Quill" }).first().click();
  await button(page, "Ask Keeper").click();
  const line = page.getByRole("textbox", { name: "In one line", exact: true });
  ai.moves = [
    { read: { ref: "character-2" } },
    { draft: { ref: "character-2", line: "An otter who keeps the inn.", sections: [{ title: "Tail", text: "A long otter tail." }] } },
    "She is an otter now.",
  ];
  await ask(page, "Make her an animal");
  await panel(page).getByRole("button", { name: "Let it read" }).click();
  const draft = panel(page).getByRole("region", { name: "Draft: Marta Quill" });
  await expect(draft).toContainText("Nothing changes until you keep it.");
  for (const part of ["In one line", "Tail"]) await draft.getByRole("button", { name: `Keep ${part}` }).click();
  await expect(line).toHaveValue("An otter who keeps the inn.");
  await expect(draft).not.toContainText("Nothing changes");

  // The first time it gets the text as it stands, and only the second one is drafted.
  const badger = { draft: { ref: "draft-1", sections: [{ title: "Tail", text: "A short badger tail." }] } };
  ai.moves = [badger, badger, "She is a badger now."];
  await ask(page, "Make her a badger");
  await expect(draft).toContainText("“otter” still stands in the line. An AI in the story reads that too.");
  await expect(draft).not.toContainText("“lantern”");
  // The card is there before the answer has gone back to the AI.
  await expect(panel(page)).toContainText("She is a badger now.");
  expect(ai.sent).toContain("“otter” in the line");
  for (const viewport of Object.values(sizes)) {
    await page.setViewportSize(viewport);
    await draft.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-otter-${viewport.width}.png` });
  }
  await page.setViewportSize(sizes.computer);
  ai.moves = [{ draft: { ref: "draft-1", line: "A badger who keeps the inn." } }, "There too."];
  await draft.getByRole("button", { name: "Change it there too" }).click();
  await expect(draft).toContainText("A badger who keeps the inn.");
  await expect(draft).not.toContainText("still stands");
  await draft.getByRole("button", { name: "Keep In one line" }).click();
  await expect(line).toHaveValue("A badger who keeps the inn.");
});

test("a long wait is told, and can be ended", async ({ page }) => {
  await page.clock.install();
  await enter(page);
  await button(page, "Ask Keeper").click();
  ai.thoughts = "Hm.";
  ai.afterThoughts = () => new Promise(() => {});
  try {
    await ask(page, "Who is in this story?");
    const state = panel(page).getByRole("status");
    await expect(state).toHaveText("Keeper is thinking…");
    await page.clock.fastForward(21_000);
    await expect(state).toContainText("The AI has been thinking for over 20 seconds.");
    for (const viewport of Object.values(sizes)) {
      await page.setViewportSize(viewport);
      await expectAccessible(page);
      if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-waits-${viewport.width}.png` });
    }
    await panel(page).getByRole("button", { name: "Stop" }).click();
    await expect(state).toHaveText("Stopped.");
  } finally {
    ai.thoughts = "";
    ai.afterThoughts = async () => {};
  }
});

for (const [name, viewport] of Object.entries(sizes)) {
  test(`cards that were finished stay when the line breaks, and one press gets the rest, on a ${name}`, async ({ page }) => {
    // How often the screen was to stay lit, and how often it was let go.
    await page.addInitScript(() => {
      const lit = { asked: 0, ended: 0 };
      Object.assign(window, { lit });
      const release = async () => void lit.ended++;
      Object.defineProperty(navigator, "wakeLock", { value: { request: async () => (lit.asked++, { release }) } });
    });
    const lit = () => page.evaluate(() => (window as unknown as { lit: object }).lit);
    await page.setViewportSize(viewport);
    await enter(page);
    await button(page, "Ask Keeper").click();
    const card = (who: string) => panel(page).getByRole("region", { name: `Draft: ${who}` });
    const state = panel(page).getByRole("status");
    const rest = panel(page).getByRole("button", { name: "Go on with the rest" });
    const missing = panel(page).getByText("What was finished is here. Anything after that is missing.");
    expect(await lit()).toEqual({ asked: 0, ended: 0 });
    ai.moves = [{ draft: saltGate, "draft#2": barges }];
    ai.breaks = "off";
    await ask(page, "Make me a story in a port");
    await expect(state).toHaveText("The connection broke off before the reply was complete.");
    await expect(card("The Salt Gate")).toBeVisible();
    await expect(card("Ondra")).toBeVisible();
    await expect(missing).toBeVisible();
    expect(await lit()).toEqual({ asked: 1, ended: 1 });
    await rest.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-broke-${name}.png` });

    // The same after Stop.
    ai.breaks = "silent";
    ai.moves = [{ draft: harbour }];
    await rest.click();
    await expect.poll(() => ai.asked.length).toBe(2);
    await expect(rest).toHaveCount(0);
    // It can be read by then, and not kept.
    await expect(card("Pell")).toBeVisible();
    await expect(card("Pell").getByRole("button", { name: /^Keep/ }).first()).toBeDisabled();
    await panel(page).getByRole("button", { name: "Stop" }).click();
    await expect(state).toHaveText("Stopped.");
    await expect(card("Pell")).toBeVisible();
    await expect(card("Ondra")).toBeVisible();
    await expect(missing).toBeVisible();
    expect(await lit()).toEqual({ asked: 2, ended: 2 });

    ai.breaks = "";
    ai.moves = ["That was all."];
    await rest.click();
    await expect(panel(page)).toContainText("That was all.");
    await expect(missing).toHaveCount(0);
  });

  test(`what is there to press stays where it is while Keeper goes on, on a ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await enter(page);
    await button(page, "Ask Keeper").click();
    let goOn = () => {};
    const hold = () => (ai.meanwhile = () => new Promise((resolve) => (goOn = resolve)));
    const thinking = panel(page).getByText("Keeper is thinking…");
    const body = panel(page).getByRole("group", { name: "Keeper", exact: true });
    const topOf = async (what: Locator) => Math.round((await what.boundingBox())!.y);
    const many = (word: string) => Array.from({ length: 30 }, (_, n) => `${word} ${n} says a little more about it.`).join(" ");

    // First words, then a draft, then many words more.
    const one = { kind: "persona", name: "Ondra", line: "Owns six barges." };
    ai.moves = [{ draft: one }, { draft: { ...one, ref: "draft-1", line: "Owns seven barges." } }, many("Barge")];
    ai.meanwhile = () => (ai.asked.length === 3 ? new Promise((resolve) => (goOn = resolve)) : Promise.resolve());
    await ask(page, "Make a persona who owns barges");
    const mine = panel(page).getByText("Make a persona who owns barges");
    const keep = panel(page).getByRole("button", { name: "Keep Name" });
    await expect(keep).toBeVisible();
    await settled(page);
    const before = [await topOf(mine), await topOf(keep), await topOf(panel(page).getByRole("textbox", { name: "Ask Keeper" }))];
    // It is at the top at once, and not only when the answer is there.
    expect(before[0]! - (await topOf(body))).toBeLessThan(30);
    await expect.poll(() => ai.asked.length).toBe(3);
    goOn();
    await expect(panel(page)).toContainText("Barge 29");
    await expect(thinking).toHaveCount(0);
    expect([await topOf(mine), await topOf(keep), await topOf(panel(page).getByRole("textbox", { name: "Ask Keeper" }))]).toEqual(before);

    // Whoever reads the end sees it above the keyboard too, and whoever reads further up stays there.
    const end = () => body.evaluate((it) => Math.round(it.scrollHeight - it.scrollTop - it.clientHeight));
    const high = page.viewportSize()!;
    const lower = async (isLower: boolean) => {
      await page.setViewportSize({ ...high, height: isLower ? 460 : high.height });
      await page.waitForTimeout(200);
    };
    for (const at of [0, 100_000]) {
      await body.evaluate((it, at) => (it.scrollTop = at), at);
      await page.waitForTimeout(100);
      await lower(true);
      if (at === 0) expect(await body.evaluate((it) => it.scrollTop)).toBe(0);
      else expect(await end()).toBeLessThan(3);
      await lower(false);
    }

    // Whoever scrolls stays there, also when it asks something or is done.
    ai.moves = [{ read: { ref: "story-1" } }, many("Rope")];
    hold();
    await ask(page, "And who is in this story?");
    await expect(thinking).toBeVisible();
    await body.evaluate((it) => (it.scrollTop = 0));
    const place = await topOf(keep);
    ai.meanwhile = async () => {};
    goOn();
    const jump = panel(page).getByRole("button", { name: "Keeper asks you something" });
    await expect(jump).toBeVisible();
    expect(await topOf(keep)).toBe(place);
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/keeper-asks-below-${name}.png` });
    await jump.click();
    await panel(page).getByRole("button", { name: "Let it read" }).click();
    await expect(jump).toHaveCount(0);
    await body.evaluate((it) => (it.scrollTop = 0));
    await expect(panel(page)).toContainText("Rope 29");
    await expect(thinking).toHaveCount(0);
    expect(await topOf(keep)).toBe(place);
  });
}

test("a whole place is drawn from what an AI says is there", async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 801 });
  await enter(page);
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await button(page, "Draw").click();
  await button(page, "Say what to change").click();
  ai.moves = [
    "INSIDE The Lantern Inn\nFLOOR Ground floor\nTaproom | large | fireplace, tables\nKitchen | usual | stove, harp\nFLOOR Upper floor\nBlue room | small | bed\nEND",
  ];
  await button(page, "Draw this place").click();
  await panel(page).getByRole("button", { name: "Let it read" }).click();
  const draft = page.getByRole("region", { name: "What Keeper would change" });
  await expect(page.getByText("The map has no picture for: harp.")).toBeVisible();
  await expect(page.getByText("It saves by itself.")).toHaveCount(0);
  const mark = (name: string) => page.locator("[data-mark]").filter({ hasText: name });
  await expect(mark("Taproom")).toBeVisible();
  await page.getByRole("button", { name: "Upper floor", exact: true }).click();
  await expect(mark("Blue room")).toBeVisible();
  await expectAccessible(page);
  // Thrown away, it shows the map from before.
  await draft.getByRole("button", { name: "Change it" }).click();
  await expect(mark("Taproom")).toHaveCount(0);
  await expect(mark("The Lantern Inn")).toBeVisible();

  ai.moves = ["INSIDE The Lantern Inn\nTaproom | large | fireplace\nKitchen | usual | stove\nEND"];
  await page.keyboard.press("Enter");
  await draft.getByRole("button", { name: "Keep" }).click();
  await expect(mark("Kitchen")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(mark("Kitchen")).toHaveCount(0);
});

for (const isAllowed of [true, false]) test(`a new story gets its page after the map of a ready-made one, ${isAllowed ? "which the AI could read before" : "after “Let it read”"}`, async ({ page }) => {
  await enter(page);
  if (isAllowed) {
    // Whoever plays has let the AI read the story already.
    const world = page.url();
    await page.getByRole("link", { name: "Start the story" }).click();
    ai.moves = ["Marta looks up."];
    await page.getByRole("textbox", { name: /^Your message/ }).fill("Is there room?");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await button(page, "Allow for this story").click();
    await expect(page.getByText("Marta looks up.").first()).toBeVisible();
    await page.goto(world);
  }
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await button(page, "Draw").click();
  await button(page, "Say what to change").click();
  ai.moves = ["INSIDE The Lantern Inn\nTaproom | large | fireplace\nKitchen | usual | stove\nEND"];
  await button(page, "Draw this place").click();
  if (!isAllowed) await panel(page).getByRole("button", { name: "Let it read" }).click();
  await page.getByRole("region", { name: "What Keeper would change" }).getByRole("button", { name: "Keep" }).click();

  // Nobody else wrote this ready-made story, so a new one still gets its page.
  await page.evaluate(() => (location.hash = "#/"));
  ai.moves = [
    {
      draft: { kind: "scene", name: "The Quay", line: "A landing in the fog", sections: [{ title: "Situation", text: "Fog lies on the quay." }], cast: ["Mara Quill"] },
      "draft#2": { kind: "character", name: "Mara Quill", age: 40, line: "Rows the ferry.", sections: [{ title: "Profile", text: "Rows the ferry from the first light on." }] },
    },
    "Here.",
  ];
  await button(page, "Ask Keeper").click();
  await panel(page).getByRole("textbox", { name: "Ask Keeper" }).fill("Make a scene on a quay with a ferrywoman");
  await panel(page).getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "A new story" })).toContainText("The Quay");
});

for (const [name, size] of Object.entries({ phone: { width: 390, height: 844 }, computer: { width: 1280, height: 800 } }))
  test(`a university has wings and they have rooms, all in one draft, on a ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await enter(page);
    const picture = async (what: string) => {
      if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/university-${what}-${name}.png` });
    };
    await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
    await button(page, "Draw").click();
    await button(page, "Say what to change").click();
    const inside = (wing: string, ...rooms: string[]) => `INSIDE ${wing}\nFLOOR Ground floor\n${rooms.map((one) => `${one} | large | tables`).join("\n")}`;
    ai.moves = [
      ["OUTSIDE city\nHill University | north | university\nMarket square | middle | square\nHarbour | south | lighthouse",
        inside("Hill University", "North Wing", "South Wing"),
        inside("North Wing", "Library", "Lecture hall"),
        inside("South Wing", "Laboratory", "Canteen"), "END"].join("\n"),
    ];
    await button(page, "Draw this place").click();
    await panel(page).getByRole("button", { name: "Let it read" }).click();
    const mark = (name: string) => page.locator("[data-mark]").filter({ hasText: name });
    const back = page.locator(".way-back");
    await expect(page.getByText("also inside Hill University, North Wing, and South Wing")).toBeVisible();
    await expect(mark("Hill University")).toBeVisible();
    await picture("city");

    // One can look around in the draft.
    const into = async (name: string) => {
      await mark(name).click();
      await button(page, "Open its map").click();
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    };
    await into("Hill University");
    await expect(mark("South Wing")).toBeVisible();
    await picture("wings");
    await expectAccessible(page);
    await into("North Wing");
    await expect(mark("Library")).toBeVisible();
    await picture("rooms");
    await back.click();
    await expect(mark("South Wing")).toBeVisible();

    // More rooms by hand come once it is decided.
    await mark("South Wing").click();
    await button(page, "Open its map").click();
    await mark("Canteen").click();
    await button(page, "Make a map of it").click();
    const asks = page.getByRole("dialog", { name: "Keep what Keeper drew first?" });
    await picture("asks");
    await asks.getByRole("button", { name: "Stay" }).click();
    await expect(asks).toBeHidden();
    await button(page, "Make a map of it").click();
    await asks.getByRole("button", { name: "Keep it and go on" }).click();
    await expect(page.getByText("Nothing is on this map yet.")).toBeVisible();
    await button(page, "Room").click();
    await button(page, "1 room").click();
    await expect(mark("Room 1")).toBeVisible();
    await picture("canteen");
  });

test("a village that was just drawn is in sight with its roofs", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  await page.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
  await button(page, "Draw").click();
  await button(page, "Say what to change").click();
  ai.moves = ["OUTSIDE village\nThe chapel | north | chapel, tower, 2 houses\nPine wood | north | wood\nMarket square | middle | square\nHarbour | south | lighthouse, 3 houses\nEND"];
  await button(page, "Draw this place").click();
  await panel(page).getByRole("button", { name: "Let it read" }).click();
  await page.getByRole("region", { name: "What Keeper would change" }).getByRole("button", { name: "Keep" }).click();
  // Measured in one go, because the map moves up when the line above a draft goes.
  const below = (what: string) =>
    page.locator(".hold").evaluate((hold, what) => {
      const top = (one: Element) => one.getBoundingClientRect().top;
      return Math.min(...[...hold.querySelectorAll(what)].map(top)) - top(hold);
    }, what);
  await expect.poll(() => below("[data-mark]")).toBeGreaterThan(0);
  await expect.poll(() => below("g.thing")).toBeGreaterThan(10);
});

const BOATHOUSE = "INSIDE The Boathouse\nTaproom | large | fireplace, tables\nKitchen | usual | stove\nEND";
for (const size of ["computer", "phone"] as const) {
  test(`a map for a scene is drawn from any page, on a ${size}`, async ({ page }) => {
    test.slow();
    await page.setViewportSize(sizes[size]);
    await enter(page);
    await page.evaluate(() => (location.hash = "#/collection"));
    await button(page, "Ask Keeper").click();
    ai.moves = [BOATHOUSE];
    await ask(page, "Make a map for Snowed In at the Lantern");
    // A scene and a story have that name.
    const choice = panel(page).getByRole("button", { name: /The scene “Snowed In at the Lantern”/ });
    if (process.env.PICTURES) {
      await expect(choice).toBeVisible();
      await page.screenshot({ path: `${process.env.PICTURES}/map-which-${size}.png` });
    }
    expect(ai.asked).toHaveLength(0);
    await choice.click();
    const card = panel(page).getByRole("region", { name: "Map of Snowed In at the Lantern" });
    const letIn = panel(page).getByRole("button", { name: "Let it read" });
    await expect(card.or(letIn).first()).toBeVisible();
    if (await letIn.isVisible()) await letIn.click();
    await expect(card.locator("[data-mark]").filter({ hasText: "Taproom" })).toHaveCount(1);
    await settled(page);
    await expectAccessible(page);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/map-card-${size}.png` });
    expect(await cutOff(page)).toEqual([]);
    await card.getByRole("button", { name: "Keep" }).click();
    await expect(card).toContainText("The map is kept.");
    await card.getByRole("link", { name: "Open the map" }).click();
    await expect(page).toHaveURL(/#\/collection\/[^/]+\/map/);
    // The scene has other places too, so the boathouse stands among them.
    await expect(page.getByRole("main").locator("[data-mark]").filter({ hasText: "Boathouse" })).toBeVisible();
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/map-card-opened-${size}.png` });

    // Whoever publishes the scene with it says yes to each name of Keeper's.
    await page.goto("/#/library/publish");
    await page.reload();
    await page.getByRole("radio", { name: "Scenes" }).check();
    await page.getByRole("button", { name: /Snowed In/ }).first().click();
    await page.getByRole("switch", { name: "The map goes along" }).check();
    const its = page.getByRole("region", { name: "Its map" });
    const boathouse = its.getByRole("checkbox", { name: /Boathouse/ });
    await expect(boathouse).not.toBeChecked();
    await expect(its.locator("[data-mark]").filter({ hasText: "Boathouse" })).toHaveCount(0);
    await its.scrollIntoViewIfNeeded();
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/publish-keeper-${size}.png`, fullPage: true });
    // A room brings its house.
    await its.getByRole("checkbox", { name: "Taproom" }).check();
    await expect(boathouse).toBeChecked();
    await expect(its.locator("[data-mark]").filter({ hasText: "Boathouse" })).toBeVisible();
  });
}
