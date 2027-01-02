import { expect, type Page, test } from "@playwright/test";
import { PretendAi } from "../src/app/assistant/pretendAi";
import { button, join, someone } from "./account/people";
import { cutOff, expectAccessible, settled, sizes } from "./gallery/checks";

// The page on which Keeper hands over a new story, from the wish to the first message.

test.use({ baseURL: "http://localhost:8094", contextOptions: { reducedMotion: "reduce" } });

let ai: PretendAi;
/** Lets an answer end that was held back. */
let end = () => {};
test.beforeEach(async () => {
  ai = await PretendAi.start();
});
test.afterEach(() => {
  end();
  ai.stop();
});

const whole = {
  sections: [
    { title: "Profile", text: "Rows the ferry from the first light until the lamps go out. Came down from the hills at sixteen with one bag, and stayed because an old neighbour gave them a bed. The neighbour is gone now, and the house has been too quiet since." },
    { title: "Appearance", text: "Tall and a little stooped, with cropped grey hair and pale eyes. Wears the same brown coat all year, mended at both elbows." },
    { title: "Personality", text: "Patient with children and short with anybody who hurries. Wants to be asked for advice and never offers it. Bad at taking thanks, and worse at saying no to a friend." },
    { title: "Background", text: "Once left a sick friend alone for a night of work. The friend lived, and neither of them has ever spoken of it." },
    { title: "Way of talking", text: "Low and slow, with long stops. Asks about the weather when moved." },
  ],
  examples: 'Sam: "Did you sleep?"\nThem: "A little. The wind was loud."',
};
const who = (name: string, more: object = {}) => ({ kind: "character", name, age: 40, line: "Works on the quay.", ...whole, ...more });
const quay = (...cast: string[]) => ({
  kind: "scene",
  name: "The Quay",
  line: "A landing in the fog",
  sections: [
    { title: "Situation", text: "Fog lies on the quay, and the last ferry is late." },
    { title: "Event 1: The bell", text: "The bell rings, and nobody is near the rope." },
    { title: "Event 2: The boat", text: "An empty boat drifts in with a lamp that still burns." },
  ],
  opening: { title: "Fog", text: "The bell has just gone quiet as {{user}} comes down the steps." },
  cast,
});
/** All that Keeper writes, in one answer. */
const written = (...people: ReturnType<typeof who>[]) =>
  Object.fromEntries([quay(...people.map(({ name }) => name)), ...people].map((one, at) => [`draft#${at + 1}`, one]));

const panel = (page: Page) => page.getByRole("dialog", { name: "Keeper" });
const story = (page: Page) => page.getByRole("dialog", { name: "A new story" });
const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
async function enter(page: Page, size: keyof typeof sizes = "computer") {
  await page.setViewportSize(sizes[size]);
  await join(page, someone(), "e2e-story-data");
  const address = page.getByRole("textbox", { name: "Address of an AI" });
  await address.fill(ai.address);
  await button(page, "Add the AI").click();
  await expect(address).toHaveValue("");
  // Whoever is played, and nothing of a story is open.
  await button(page, "Write a story").click();
  await expect(page.getByRole("heading", { name: "Snowed In at the Lantern" }).first()).toBeVisible();
  await page.evaluate(() => (location.hash = "#/collection"));
}
async function ask(page: Page, text: string) {
  await button(page, "Ask Keeper").click();
  await panel(page).getByRole("textbox", { name: "Ask Keeper" }).fill(text);
  await panel(page).getByRole("button", { name: "Ask", exact: true }).click();
}
/** The story is there, after the question who may read it. */
async function expectBegun(page: Page) {
  const later = button(page, "Not now");
  await expect(later.or(box(page))).toBeVisible();
  if (await later.isVisible()) await later.click();
  await expect(box(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/story\/[^/]+$/);
  await expect(story(page)).toHaveCount(0);
}
const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/handover-${name}.png` });
};
const looksRight = async (page: Page) => {
  await expectAccessible(page);
  expect(await cutOff(page)).toEqual([]);
};
/** What the collection holds of a kind by this name. */
const times = (page: Page, collection: string, name: string) =>
  page.evaluate(
    async ([collection, name]) => {
      const { data } = window as unknown as { data: { list: (what: string) => Promise<{ state: string; content?: { name?: string } }[]> } };
      return (await data.list(collection!)).filter((one) => one.state === "open" && one.content?.name === name).length;
    },
    [collection, name],
  );

for (const size of ["computer", "phone"] as const) {
  test(`from a wish to the first message, on a ${size}`, async ({ page }) => {
    await enter(page, size);
    ai.beforeEnd = () => new Promise((resolve) => (end = resolve));
    ai.moves = [written(who("Mara Quill"), who("Tom Quill")), "Here is your story."];
    await ask(page, "Make a scene on a quay with a ferrywoman and her brother");
    // It opens while Keeper writes, and shows who is there already.
    await expect(story(page)).toContainText("Keeper is writing");
    await expect(story(page).getByRole("button", { name: "Mara", exact: true })).toBeEnabled();
    await expect(story(page).getByRole("button", { name: "Begin" })).toHaveCount(0);
    await looksRight(page);
    await picture(page, `writing-${size}`);
    end();
    await expect(story(page).getByRole("button", { name: "Only keep it" })).toBeVisible();

    const faces = (name: string) => story(page).getByRole("group", { name: `A face for ${name}` }).getByRole("button");
    await expect(faces("Mara Quill").first()).toBeVisible();
    await looksRight(page);
    await picture(page, `there-${size}`);
    await faces("Mara Quill").nth(1).click();
    // It goes on to the next one.
    await expect(faces("Tom Quill").first()).toBeVisible();
    await faces("Tom Quill").first().click();
    await story(page).getByRole("radio", { name: "NSFW", exact: true }).check();
    // What happens by itself is covered.
    await expect(story(page)).not.toContainText("nobody is near the rope");
    await story(page).getByRole("button", { name: "Look", exact: true }).click();
    await expect(story(page)).toContainText("nobody is near the rope");
    await looksRight(page);
    await picture(page, `picked-${size}`);

    await story(page).getByRole("button", { name: "Begin", exact: true }).click();
    await expectBegun(page);
    await expect(page.getByText("The bell has just gone quiet as")).toBeVisible();
    await picture(page, `begun-${size}`);
    for (const name of ["Mara Quill", "Tom Quill"]) expect(await times(page, "character", name)).toBe(1);
    expect(await times(page, "scene", "The Quay")).toBe(1);

    ai.moves = ["Mara looks up from the rope."];
    await box(page).fill("Is this the last ferry?");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const allow = button(page, "Allow for this story");
    const reply = page.getByText("Mara looks up from the rope.").first();
    await expect(allow.or(reply)).toBeVisible();
    if (await allow.isVisible()) await allow.click();
    await expect(reply).toBeVisible();
  });

  test(`Stop in the middle keeps whoever is there, on a ${size}`, async ({ page }) => {
    await enter(page, size);
    ai.beforeEnd = () => new Promise((resolve) => (end = resolve));
    ai.moves = [written(who("Mara Quill"), who("Tom Quill"), who("Ada Thorn"))];
    await ask(page, "Make a scene on a quay with three people");
    await expect(story(page).getByRole("button", { name: "Tom", exact: true })).toBeEnabled();
    await story(page).getByRole("button", { name: "Stop", exact: true }).click();
    end();
    await expect(story(page).getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
    await expect(story(page).getByRole("button", { name: "Mara", exact: true })).toBeVisible();
    await looksRight(page);
    await picture(page, `stopped-${size}`);
    await story(page).getByRole("button", { name: "Begin", exact: true }).click();
    await expectBegun(page);
    expect(await times(page, "character", "Mara Quill")).toBe(1);
  });

  test(`six people have room, and somebody left out is not kept, on a ${size}`, async ({ page }) => {
    await enter(page, size);
    const names = ["Mara Quill", "Tom Quill", "Ada Thorn", "Bartholomew Featherstone", "Ines Marrow", "Old Pell"];
    // A scene brings four new people at most at once. The others come with the next wish.
    const [first, second] = [names.slice(0, 4), names.slice(4)].map((some) => some.map((name) => who(name)));
    ai.moves = [written(...first!), "Here."];
    await ask(page, "Make a scene on a quay with six people");
    await expect(story(page).getByRole("button", { name: "Only keep it" })).toBeVisible();
    await story(page).getByRole("button", { name: "Keeper", exact: true }).click();
    ai.moves = [{ draft: { ...quay(...names.slice(4)), ref: "draft-1" }, "draft#2": second![0]!, "draft#3": second![1]! }, "Now all six."];
    await panel(page).getByRole("textbox", { name: "Ask Keeper" }).fill("Add the last two");
    await panel(page).getByRole("button", { name: "Ask", exact: true }).click();
    await expect(panel(page).getByRole("region", { name: /^Anything to add to .*Old Pell/ })).toBeVisible();
    await panel(page).getByRole("button", { name: "Open the page" }).click();
    for (const name of names) await expect(story(page).getByRole("button", { name: name.split(" ")[0]!, exact: true })).toBeInViewport();
    await looksRight(page);
    await picture(page, `six-${size}`);
    await story(page).getByRole("button", { name: "Ines", exact: true }).click();
    await story(page).getByRole("button", { name: "More about Ines Marrow" }).click();
    await looksRight(page);
    await story(page).getByRole("button", { name: "Leave out", exact: true }).click();
    await expect(story(page)).toContainText("Ines Marrow is left out.");
    await story(page).getByRole("button", { name: "Only keep it" }).click();
    // Each of the six is encrypted and saved by themselves, which takes a slow machine some seconds.
    await expect(story(page)).toContainText("It is kept in Yours.", { timeout: 20_000 });
    await looksRight(page);
    expect(await times(page, "character", "Ines Marrow")).toBe(0);
    expect(await times(page, "character", "Bartholomew Featherstone")).toBe(1);
  });

  test(`a reload loses nothing, and one line opens the page again, on a ${size}`, async ({ page }) => {
    await enter(page, size);
    ai.moves = [written(who("Mara Quill"), who("Tom Quill")), "Here."];
    await ask(page, "Make a scene on a quay with a ferrywoman and her brother");
    const face = story(page).getByRole("group", { name: "A face for Mara Quill" }).getByRole("button").nth(1);
    await face.click();
    await story(page).getByRole("button", { name: "Tom", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(story(page)).toHaveCount(0);
    const line = panel(page).getByRole("region", { name: "New story: The Quay" });
    await expect(line).toBeVisible();
    await expect(panel(page).getByRole("region", { name: /^Draft:/ })).toHaveCount(0);
    await looksRight(page);
    await picture(page, `line-${size}`);
    // It is kept a moment after the last change.
    await page.waitForTimeout(2500);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await button(page, "Ask Keeper").click();
    await line.getByRole("button", { name: "Open the page" }).click();
    await story(page).getByRole("button", { name: "Mara", exact: true }).click();
    await expect(face).toHaveAttribute("aria-pressed", "true");
    await expect(story(page).getByRole("button", { name: "Begin", exact: true })).toBeVisible();
  });
}

test("Begin pressed twice begins once, and makes nobody twice", async ({ page }) => {
  await enter(page);
  ai.moves = [written(who("Mara Quill"), who("Tom Quill")), "Here."];
  await ask(page, "Make a scene on a quay with a ferrywoman and her brother");
  await story(page).getByRole("button", { name: "Begin", exact: true }).dblclick();
  await expectBegun(page);
  await page.waitForTimeout(1000);
  for (const name of ["Mara Quill", "Tom Quill"]) expect(await times(page, "character", name)).toBe(1);
  expect(await times(page, "scene", "The Quay")).toBe(1);
  expect(await times(page, "chat", "The Quay")).toBe(1);
});

test("an age that the rest speaks against is looked at before anything is kept", async ({ page }) => {
  await enter(page);
  const child = who("Tom Quill", { age: 24, line: "A little boy who carries the lamp." });
  ai.moves = [written(who("Mara Quill"), child), "Here."];
  await ask(page, "Make a scene on a quay with a ferrywoman and her brother");
  await expect(story(page).getByRole("button", { name: "Look at Tom first" })).toBeVisible();
  await expect(story(page).getByRole("button", { name: "Begin", exact: true })).toHaveCount(0);
  await expect(story(page).getByRole("button", { name: "Only keep it" })).toBeDisabled();
  await story(page).getByRole("button", { name: "Look at Tom first" }).click();
  await settled(page);
  await looksRight(page);
  await picture(page, "age");
});

test("a text changed right before Begin counts, and what is saved does not tell which picture it is", async ({ page }) => {
  await enter(page);
  const sizes: number[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith("/api/blobs")) sizes.push(request.postDataBuffer()?.length ?? 0);
  });
  ai.moves = [written(who("Mara Quill")), "Here."];
  await ask(page, "Make a scene on a quay with a ferrywoman");
  await story(page).getByRole("group", { name: "A face for Mara Quill" }).getByRole("button").first().click();
  await story(page).getByRole("button", { name: "Picture", exact: true }).click();
  // One of the small files, and a face is far smaller.
  await story(page).getByRole("group", { name: "A picture for this story" }).or(story(page).locator(".places")).getByLabel("A station in space").first().click();
  await story(page).getByRole("button", { name: "Change", exact: true }).first().click();
  await story(page).getByRole("textbox", { name: /^Situation/ }).fill("Snow lies on the quay.");
  await story(page).getByRole("button", { name: "Begin", exact: true }).click();
  await expectBegun(page);
  const scenes = await page.evaluate(async () => {
    const { data } = window as unknown as { data: { list: (what: string) => Promise<unknown[]> } };
    return JSON.stringify(await data.list("scene"));
  });
  expect(scenes).toContain("Snow lies on the quay.");
  expect(scenes).not.toContain("Fog lies on the quay");
  // The face, and the place for the scene and for its story: as long as the longest of each.
  await expect.poll(() => sizes.map((size) => Math.floor(size / 1024)).sort((a, b) => a - b)).toEqual([32, 192, 192]);
  // And the browser still shows them.
  const shown = () => page.evaluate(() => [...document.images].filter(({ src }) => src.startsWith("blob:")).map(({ complete, naturalWidth }) => complete && naturalWidth > 0));
  await expect.poll(shown).toContain(true);
  expect(await shown()).not.toContain(false);
});

test("a dot stands on whoever has a line that may tell a secret, until they are opened", async ({ page }) => {
  await enter(page);
  const secret = { title: "Secret", text: "He buried a stranger beneath the lighthouse one winter." };
  const tells = who("Tom Quill", { line: "Buried a stranger beneath the lighthouse.", sections: [...whole.sections, secret] });
  ai.moves = [written(who("Mara Quill"), tells), "Here is your story."];
  await ask(page, "Make a scene on a quay with a ferrywoman and her brother");
  await expect(story(page).getByRole("button", { name: "Begin" })).toBeEnabled();
  const tom = story(page).getByRole("button", { name: /^(A note stands beside them\. ?)?Tom$/ });
  await expect(tom).toContainText("A note stands beside them.");
  await looksRight(page);
  await tom.click();
  await expect(story(page).getByText(/^The line may give away/)).toBeVisible();
  await expect(tom).not.toContainText("A note stands beside them.");
});

test("with nobody to play the button asks who one is, and all pictures come without the texts", async ({ page }) => {
  await enter(page, "phone");
  await page.evaluate(async () => {
    const { data } = window as unknown as { data: { list: (what: string) => Promise<{ id: string }[]>; remove: (id: string) => Promise<void> } };
    for (const { id } of await data.list("persona")) await data.remove(id);
  });
  const child = who("Pip Quill", { age: 9, line: "Carries the lamp." });
  ai.moves = [written(who("Mara Quill"), child), "Here."];
  await ask(page, "Make a scene on a quay with a ferrywoman and her son");

  await story(page).getByRole("button", { name: "Pip", exact: true }).click();
  const pictures = story(page).getByRole("group", { name: "All pictures" });
  const all = story(page).getByRole("button", { name: "All pictures" });
  await all.click();
  await expect(pictures.getByRole("button").first()).toBeInViewport();
  await expect(story(page).getByText("Tall and a little stooped")).toHaveCount(0);
  await looksRight(page);
  await picture(page, "all-pictures");
  await all.click();
  await expect(pictures).toHaveCount(0);

  await story(page).getByRole("button", { name: "Say who you are first" }).click();
  const form = page.getByRole("dialog", { name: "Add a persona" });
  await form.getByRole("textbox", { name: "Name" }).fill("Robin");
  await looksRight(page);
  await picture(page, "who-you-are");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(form).toHaveCount(0);
  await story(page).getByRole("button", { name: "Begin", exact: true }).click();
  await expectBegun(page);
  // Nobody pressed “Look”, so nothing in the story names what comes.
  const names = await page.evaluate(async () => {
    const { data } = window as unknown as { data: { list: (what: string, of?: string) => Promise<{ id: string; content?: { name?: string; spoiler?: boolean } }[]> } };
    const books = await data.list("lorebook");
    return (await Promise.all(books.map(({ id }) => data.list("lore", id)))).flat().flatMap(({ content }) => (content?.name?.startsWith("The b") ? [content.spoiler] : []));
  });
  expect(names).toEqual([true, true]);

  // Nor does the page where the story is changed, until somebody asks for it.
  await page.evaluate(() => (location.hash += "/write"));
  const events = page.getByRole("list", { name: "Events" });
  await expect(events.getByRole("button", { name: /^A surprise/ })).toHaveCount(2);
  await expect(page.getByText(/^The b[a-z]+$/)).toHaveCount(0);
  await events.scrollIntoViewIfNeeded();
  await looksRight(page);
  await picture(page, "covered-while-changing");
  await events.getByRole("button", { name: "A surprise (1)" }).click();
  await expect(events.getByText("to be found out by playing")).toBeVisible();
  await looksRight(page);
  await picture(page, "covered-opened");
  await events.getByRole("button", { name: "Leave it covered" }).click();
  await page.getByRole("button", { name: "Show the surprises" }).click();
  await expect(events.getByRole("button", { name: /^The b/ })).toHaveCount(2);
  await page.getByRole("button", { name: "Cover the surprises" }).click();
  await expect(events.getByRole("button", { name: /^A surprise/ })).toHaveCount(2);
});

test("whoever one plays can have a face too, which is saved with the rest and not before", async ({ page }) => {
  await enter(page, "phone");
  /** Their pictures, and at first an age and looks. */
  const personas = (more?: object) =>
    page.evaluate(async (more) => {
      type One = { id: string; collection: string; parent: string | null; content: { picture: string | null } };
      const { data } = window as unknown as { data: { list: (what: string) => Promise<One[]>; save: (one: object) => Promise<void> } };
      if (more) for (const { id, collection, parent, content } of await data.list("persona")) await data.save({ id, collection, parent, content: { ...content, ...more } });
      return (await data.list("persona")).map(({ content }) => content.picture);
    }, more);
  expect(await personas({ name: "Robin", age: 34, summary: "She has red curls and freckles." })).toEqual([null]);
  ai.moves = [written(who("Mara Quill")), "Here."];
  await ask(page, "Make a scene on a quay with a ferrywoman");
  await expect(story(page).getByRole("button", { name: "Begin", exact: true })).toBeVisible();
  const you = story(page).getByRole("button", { name: "You", exact: true });
  await you.click();
  const mine = story(page).getByRole("group", { name: "A face for Robin" });
  await mine.getByRole("button", { name: "Face 2" }).click();
  await expect(you.locator("img")).toBeVisible();
  // It folds away, as with everybody else, and can be opened and looked at again.
  if (!(await mine.isVisible())) await you.click();
  await expect(story(page).getByText("Robin keeps this picture once you press Begin.")).toBeVisible();
  await looksRight(page);
  await picture(page, "a-face-for-you");
  expect(await personas()).toEqual([null]);
  await story(page).getByRole("button", { name: "Begin", exact: true }).click();
  await expectBegun(page);
  expect(await personas()).toEqual([expect.any(String)]);
});

test("a map that was drawn with the scene is in the story that begins", async ({ page }) => {
  await enter(page, "computer");
  ai.moves = [written(who("Mara Quill")), "Here is your story.", "INSIDE The Boathouse\nTaproom | large | fireplace, tables\nKitchen | usual | stove\nEND"];
  await ask(page, "Make a scene on a quay with a ferrywoman and draw a map of it");
  await expect(story(page)).toContainText("Its map comes along.");
  await looksRight(page);
  await picture(page, "with-map");
  await story(page).getByRole("button", { name: "Look at it" }).click();
  await expect(story(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Map of The Quay" })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Map of The Quay" })).toBeFocused();
  await looksRight(page);
  await picture(page, "map-in-talk");
  await page.getByRole("button", { name: "Open the page" }).click();
  await story(page).getByRole("button", { name: "Begin", exact: true }).click();
  await expectBegun(page);
  await page.getByRole("link", { name: "Map", exact: true }).first().click();
  await expect(page.locator("[data-mark]").filter({ hasText: "Taproom" }).first()).toBeVisible();
});
