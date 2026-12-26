import { expect, type Page, test } from "@playwright/test";
import type { Data } from "../src/app/data";
import type { SavedRoleplay } from "../src/protocol/SavedRoleplay";
import type { SavedService } from "../src/app/ai/mine.svelte";
import { button, heading, join, leave, password, PASSWORD, someone } from "./account/people";
import { beside, change, talk, touch, unfold, wish } from "./chat/line";
import { begin, breakOff, fail, later, PretendService, refuse, say, silence } from "./chat/service";
import { lines, looks } from "../src/ui/theme";
import { cutOff, expectAccessible, settled, sizes } from "./gallery/checks";

test.use({ baseURL: "http://localhost:8095", contextOptions: { reducedMotion: "reduce" } });

let service: PretendService;
let said: string[];

test.beforeEach(async ({ page }) => {
  service = await PretendService.start();
  said = [];
  page.on("console", (message) => said.push(message.text()));
  page.on("pageerror", (error) => said.push(error.message));
});
test.afterEach(() => service.stop());

const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
const newest = (page: Page) => page.getByRole("article").last();
/** Ends the talk here: the AI says that it is Sam's turn. */
const YOURS = "\n[Next: Sam]";
const quiet = (page: Page) => expect(button(page, "Stop")).toHaveCount(0);
const allow = (page: Page) => button(page, "Allow for this story").click();

async function addService(page: Page, model = "small-lantern") {
  await page.waitForFunction(() => "data" in window);
  const own: SavedService = {
    name: "Lamp under the stairs",
    kind: "openai_compatible",
    base_url: `${service.address}/v1`,
    key: null,
    models: [
      { id: model, name: model, context_tokens: 8000 },
      { id: "small-compass", name: "small-compass", purpose: "decisions", context_tokens: null },
      { id: "small-brush", name: "small-brush", purpose: "pictures", context_tokens: null },
    ],
    no_retention: true,
  };
  await page.evaluate(
    (content) => (window as unknown as { data: Data }).data.save({ collection: "provider", parent: null, content }),
    own,
  );
}

/** Signs up, and begins the inn story as Sam. */
async function play(page: Page, model?: string) {
  await join(page, someone(), "e2e-chat-data");
  await addService(page, model);
  await page.getByRole("button", { name: /Snowed In at the Lantern/ }).click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Sam");
  await button(page, "Add").click();
  await button(page, "Begin the story").click();
  // Its first words can be read before the story is saved, the message box cannot.
  await expect(box(page)).toBeVisible();
  await expect(page.getByText("The wind slams the door")).toBeVisible();
}

async function write(page: Page, text: string) {
  await box(page).fill(text);
  await button(page, "Send").click();
}

test("someone writes, allows the service once, and is answered", async ({ page }) => {
  await play(page);
  service.answers = [say("“Boots ", "off,” says Marta."), say("“Soup?”")];
  await write(page, "I shake off the snow. Marta looks up.");
  const question = page.getByRole("dialog", { name: "May this AI service read the story?" });
  await expect(question).toContainText("Marta Quill speaks through small-lantern");
  await expect(question).toContainText("Lamp under the stairs");
  expect(service.asked).toEqual([]);
  await allow(page);
  await expect(newest(page)).toContainText("“Boots off,” says Marta.");

  await write(page, "Thank you, Marta.");
  await expect(newest(page)).toContainText("“Soup?”");
  await quiet(page);
  expect(service.asked).toHaveLength(2);
  expect(service.asked[1]!.messages.map(({ content }) => content).join("\n")).toContain("Thank you, Marta.");

  // Everything is there after a reload, without asking anyone.
  await page.reload();
  await expect(newest(page)).toContainText("“Soup?”");
  await expect(page.getByRole("article")).toHaveCount(5);
  expect(service.asked).toHaveLength(2);
  expect(said.join("\n")).not.toMatch(/Marta|Boots|Soup|snow/);
  await expect(page).toHaveTitle("Story · InnKeeper");
});

test("not allowing it sends nothing, and the message stays", async ({ page }) => {
  await play(page);
  await write(page, "Hello?");
  await button(page, "Not now").click();
  await expect(page.getByText("Nobody has answered yet.")).toBeVisible();
  await page.reload();
  await expect(newest(page)).toContainText("Hello?");
  await button(page, "Ask for a reply").click();
  await allow(page);
  await expect(newest(page)).toContainText("She nods.");
  expect(service.asked).toHaveLength(1);
});

test("stopping keeps what was written, and so does sending", async ({ page }) => {
  await play(page);
  service.answers = [begin("“Well,” Marta begins,"), begin("“As I was"), say("“Go on.”", YOURS)];
  await write(page, "Tell me about the inn.");
  await allow(page);
  await expect(newest(page)).toContainText("Marta begins,");
  await button(page, "Stop").click();
  await quiet(page);
  await write(page, "And the storm?");
  await expect(newest(page)).toContainText("“As I was");
  await write(page, "Wait, the lights!");
  await expect(newest(page)).toContainText("“Go on.”");
  await quiet(page);
  await page.reload();
  await expect(page.getByRole("article")).toHaveCount(7);
  await expect(page.getByRole("article").nth(4)).toContainText("“As I was");
});

test("a reload in the middle of a reply loses only the reply", async ({ page }) => {
  await play(page);
  service.answers = [begin("Half a sentence, and then the lights")];
  await write(page, "Is anyone there?");
  await allow(page);
  await expect(newest(page)).toContainText("Half a sentence, and then the lights");
  await page.reload();
  await expect(newest(page)).toContainText("Is anyone there?");
  await button(page, "Ask for a reply").click();
  await expect(newest(page)).toContainText("She nods.");
});

test("a service that fails says so, and trying again keeps both versions", async ({ page }) => {
  await play(page);
  service.answers = [fail, breakOff("The lamp goes"), say("The lamp burns on.", YOURS)];
  await write(page, "I light the lamp.");
  await allow(page);
  await expect(page.getByText("did not reply")).toContainText("The AI service could not answer.");
  await expect(page.getByText("the kettle is broken")).toBeVisible();
  await button(page, "Try again").click();
  await expect(newest(page)).toContainText("The lamp goes");
  await button(page, "Try again").click();
  await expect(newest(page)).toContainText("The lamp burns on.");
  await quiet(page);
  await change(page, "Earlier version");
  await expect(newest(page)).toContainText("The lamp goes");
});

test("a refusal is nobody's words", async ({ page }) => {
  await play(page);
  service.answers = [refuse];
  await write(page, "Good evening.");
  await allow(page);
  await expect(page.getByText("declined under its own content rules")).toBeVisible();
  await expect(page.getByText("I would rather")).toHaveCount(0);
  await page.reload();
  await expect(newest(page)).toContainText("Good evening.");
});

test("a slow service is named, and another model can take over", async ({ page }) => {
  await page.clock.install();
  await play(page);
  await addService(page, "quick-quill");
  service.answers = [silence, say("“Quick enough?”")];
  await write(page, "Marta?");
  await allow(page);
  await expect.poll(() => service.asked.length).toBe(1);
  await page.clock.fastForward(16_000);
  await expect(page.getByText("Marta Quill’s AI is still reading.")).toBeVisible();
  const [slow, other] =
    service.asked[0]!.model === "small-lantern"
      ? ["small-lantern", "quick-quill"]
      : ["quick-quill", "small-lantern"];
  await button(page, "Use another model").click();
  await expect(page.getByRole("radio", { name: other })).toBeChecked();
  await button(page, "Use this model").click();
  // It belongs to another service, which has to be allowed as well.
  await allow(page);
  await expect(newest(page)).toContainText("“Quick enough?”");
  expect(service.asked.map(({ model }) => model)).toEqual([slow, other]);
});

test("words typed as out of character are answered beside the story", async ({ page }) => {
  await play(page);
  const before = await page.getByRole("article").count();
  service.answers = [say("Of course.")];
  await write(page, "OOC: slower, please");
  await allow(page);
  const answer = talk(page).getByRole("article").last();
  await expect(answer).toContainText("Of course.");
  await expect(answer).toHaveAccessibleName(/^AI, out of character/);
  expect(JSON.stringify(service.asked[0]!.messages)).toContain("slower, please");
  // None of it stands in the script, now or later.
  await talk(page).getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("article")).toHaveCount(before);
  await page.reload();
  await expect(page.getByText("You were talking about the story.")).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(before);
  await button(page, "Talk on").click();
  await expect(talk(page).getByRole("article").last()).toContainText("Of course.");
});

test("a talk about the story ends with a last word that nobody answers, and the story goes on", async ({ page }) => {
  await play(page);
  service.answers = [
    say("Shall the storm break tonight?"),
    say("Thunder rolls over the roof.", "\n[Next: Marta Quill]"),
    say("“There it is,” says Marta.", YOURS),
  ];
  await wish(page, "More weather, please.");
  await allow(page);
  const beside = talk(page);
  await expect(beside.getByRole("article").last()).toContainText("Shall the storm break");
  await expect(beside.getByRole("combobox", { name: "Who goes next" })).toHaveValue("narrator");
  await expect(beside.getByRole("region", { name: "Goes along into the story" })).toContainText("More weather, please.");
  await expectAccessible(page);
  await beside.getByRole("textbox").fill("Yeap!");
  await button(page, "Say “Yeap!” and go on").click();
  await expect(beside).toHaveCount(0);
  await expect(page.getByText("Thunder rolls over the roof.")).toBeVisible();
  // It runs on as after a message of one's own.
  await expect(newest(page)).toContainText("There it is");
  await quiet(page);
  expect(JSON.stringify(service.asked[1]!.messages)).toContain("Yeap!");
  expect(service.asked).toHaveLength(3);
  await expect(page.getByText("Yeap!")).toHaveCount(0);
  await expect(page.getByText("You were talking about the story.")).toHaveCount(0);
  // It can still be read, and leads to where it took place.
  await button(page, "Talk about the story").click();
  await expect(beside.getByRole("article").last()).toContainText("Yeap!");
  await beside.getByRole("button", { name: /^After / }).click();
  await expect(beside).toHaveCount(0);
});

test("a talk comes to a few lines, which one can change before they go along in its place", async ({ page }) => {
  await play(page);
  service.answers = [
    say("Shall the storm break tonight, with Pim still outside?", "\n[Agreed: The storm breaks tonight.]\n[Agreed: Pim stays outside until then.]\n[Agreed: Osric is asleep.]\n[Next: Marta Quill]"),
    say("“There it is,” says Marta.", YOURS),
  ];
  await wish(page, "More weather, please.");
  await allow(page);
  const beside = talk(page);
  const agreed = beside.getByRole("region", { name: "Goes along into the story" });
  await expect(agreed).toContainText("The storm breaks tonight.");
  await expect(beside.getByText("[Agreed")).toHaveCount(0);
  await expect(agreed).not.toContainText("More weather");
  await expect(agreed).toContainText("Once you go on, no AI reads the rest of this talk.");
  await agreed.getByRole("button", { name: "Take away: What goes along, 3 of 3" }).click();
  await agreed.getByRole("button", { name: "Change: What goes along, 1 of 2" }).click();
  await agreed.getByRole("textbox").fill("The storm breaks before midnight.");
  await agreed.getByRole("textbox").press("Enter");
  await agreed.getByRole("radio", { name: "Marta Quill" }).check();
  await expect(agreed).toContainText("Only Marta Quill hears it.");
  await expectAccessible(page);
  for (const [size, width, height] of process.env.PICTURES ? ([["phone", 411, 801], ["computer", 1280, 800]] as const) : []) {
    await page.setViewportSize({ width, height });
    for (const look of looks) {
      await page.evaluate((look) => {
        document.documentElement.dataset.look = look;
        return document.fonts.ready;
      }, look);
      await agreed.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/${look}-agreed-${size}.png` });
    }
  }
  await beside.getByRole("textbox", { name: "Your message about the story" }).fill("Yeap!");
  await button(page, "Say “Yeap!” and go on").click();
  await expect(newest(page)).toContainText("There it is");
  await quiet(page);
  const sent = JSON.stringify(service.asked[1]!.messages);
  for (const words of ["The storm breaks before midnight.", "Pim stays outside until then.", "Yeap!"]) expect(sent).toContain(words);
  for (const words of ["More weather", "Shall the storm", "Osric is asleep"]) expect(sent).not.toContain(words);
  expect(service.asked).toHaveLength(2);

  // The talk is over. It can be read, and opened again in place of the lines.
  await button(page, "Talk about the story").click();
  await expect(beside.getByRole("article")).toHaveCount(1);
  await expect(beside.getByRole("article")).toContainText("before midnight");
  await beside.getByRole("button", { name: /The talk before it/ }).click();
  await expect(beside.getByText("More weather, please.")).toBeVisible();
  await expectAccessible(page);
  for (const look of process.env.PICTURES ? looks : []) {
    await page.evaluate((look) => {
      document.documentElement.dataset.look = look;
      return document.fonts.ready;
    }, look);
    await page.screenshot({ path: `${process.env.PICTURES}/${look}-over-computer.png` });
  }
  await button(page, "Open it again").click();
  await expect(beside.getByText("More weather, please.")).toBeVisible();
  await expect(beside.getByText("before midnight")).toHaveCount(0);
  await expect(button(page, "Open it again")).toHaveCount(0);
});

test("a wish is heard by whom one picks, holds from then on, and can be taken away", async ({ page }) => {
  await play(page);
  service.answers = [say("No spiders, then."), say("“Soup?”", YOURS)];
  await wish(page, "No spiders.");
  await allow(page);
  const beside = talk(page);
  // The box stands there before the answer too, and goes while it is written.
  await expect(beside.getByText("No spiders, then.")).toBeVisible();
  const agreed = beside.getByRole("region", { name: "Goes along into the story" });
  await agreed.getByRole("radio", { name: "Marta Quill" }).check();
  await expect(agreed).toContainText("Only Marta Quill hears it.");
  await agreed.getByRole("switch", { name: "Keep to this from now on" }).check();
  // Whoever alone heard it goes on.
  await expect(beside.getByRole("combobox", { name: "Who goes next" })).toHaveValue(/.{36}/);
  await button(page, "Go on with the story").click();
  await expect(newest(page)).toHaveAccessibleName("Marta Quill");
  await quiet(page);
  expect(JSON.stringify(service.asked[1]!.messages)).toContain("- No spiders.");
  await button(page, "Talk about the story").click();
  const holds = beside.getByRole("region", { name: "Always holds" });
  await expect(holds).toContainText("No spiders.");
  await expect(holds).toContainText("Only Marta Quill hears it");
  await expectAccessible(page);
  await holds.getByRole("button", { name: "Take away: No spiders." }).click();
  await expect(holds).toHaveCount(0);
});

test("what is meant for the AI is not said in the room by mistake", async ({ page }) => {
  await play(page);
  await box(page).fill("Narrator, slow down a little");
  await button(page, "Say it beside the story").click();
  await expect(talk(page).getByRole("textbox")).toHaveValue("Narrator, slow down a little");
  await talk(page).getByRole("button", { name: "Play as Sam" }).click();
  await expect(box(page)).toHaveValue("");
  expect(service.asked).toHaveLength(0);
  await button(page, "Where do I write what?").click();
  await expect(page.getByRole("dialog", { name: "Where do I write what?" })).toContainText("Talk about the story");
  await expectAccessible(page);
});

test("the story goes on when a line goes away while its sheet is open", async ({ page }) => {
  await play(page);
  service.answers = [say("“Evening.”", YOURS), say("“Sit down.”", YOURS)];
  await write(page, "Good evening, Marta.");
  await allow(page);
  await expect(newest(page)).toContainText("“Evening.”");
  await quiet(page);
  const sheet = await touch(page);
  // Another device takes the last reply back.
  await page.evaluate(async () => {
    const { data } = window as unknown as { data: Data };
    const [story] = await data.list<{ newest: string }>("chat");
    if (story?.state !== "open") throw new Error("not open");
    const messages = await data.list<{ id: string; after: string }>("message", story.id);
    const last = messages.find(({ id }) => id === story.content.newest);
    if (last?.state !== "open") throw new Error("no message");
    await data.save({ id: story.id, collection: "chat", parent: null, content: { ...story.content, newest: last.content.after } });
  });
  await expect(sheet).toHaveCount(0);
  await write(page, "Marta, may I sit?");
  await expect(newest(page)).toContainText("“Sit down.”");
});

test("a finger's first press on a face says who it is, and the second has them answer", async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: "http://localhost:8095",
    viewport: sizes.phone,
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await play(page);
  const faces = page.getByRole("group", { name: "Who is here" });
  const osric = faces.getByRole("button", { name: "Osric Vane answers next" });
  const told = faces.getByRole("status");
  await osric.tap();
  await expect(told).toContainText("Osric Vane Press again and they go next");
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/face-named-phone.png` });
  // A press on somebody else says who that is.
  await faces.getByRole("button", { name: "Marta Quill answers next" }).tap();
  await expect(told).toContainText("Marta Quill");
  // The picture itself, between the title and the faces.
  await page.touchscreen.tap(250, 90);
  await expect(told).toBeEmpty();
  expect(service.asked).toHaveLength(0);
  // Not every browser says with the click itself that it was a finger.
  await osric.dispatchEvent("pointerdown", { pointerType: "touch", bubbles: true });
  await osric.evaluate((one) => one.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await expect(told).toContainText("Osric Vane");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  service.answers = [say("“Hm.”", YOURS)];
  await osric.tap();
  await allow(page);
  await expect(newest(page)).toHaveAccessibleName("Osric Vane");
  await context.close();
});

test("on a phone the box makes room while somebody reads back, and the line stays where it is", async ({ browser }) => {
  const context = await browser.newContext({ baseURL: "http://localhost:8095", viewport: sizes.phone, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await play(page);
  const long = "She counts the lamps along the harbour wall, one after the other. ".repeat(16);
  service.answers = [say(`“One.” ${long}`, YOURS), say(`“Two.” ${long}`, YOURS), say("“Three.”", YOURS)];
  await write(page, "Marta, what do you see?");
  await allow(page);
  await button(page, "Show all").click();
  await quiet(page);
  await write(page, "And then?");
  await button(page, "Show all").click();
  await quiet(page);

  const handle = button(page, "Swipe up to write");
  const line = page.getByRole("article").nth(-2);
  const top = async () => Math.round((await line.boundingBox())!.y);
  const finger = await context.newCDPSession(page);
  const drag = async (distance: number) => {
    const at = (y: number) => [{ x: 200, y: 380 + y }];
    await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
    for (let step = 1; step <= 20; step += 1) {
      await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at((distance * step) / 20) });
    }
    // Held for a moment, so that it does not go on by itself.
    await page.waitForTimeout(120);
    await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const before = await top();
  await drag(260);
  await expect(handle).toBeInViewport({ ratio: 1 });
  await expect(box(page)).not.toBeInViewport();
  await page.waitForTimeout(400);
  expect(Math.abs((await top()) - before - 260)).toBeLessThan(20);
  await expectAccessible(page);

  // Back towards the end brings it up, and so does a tap.
  const there = await top();
  await drag(-60);
  await expect(handle).toHaveCount(0);
  await expect(box(page)).toBeInViewport();
  await page.waitForTimeout(400);
  expect(Math.abs((await top()) - there + 60)).toBeLessThan(20);
  await drag(200);
  await handle.tap();
  await expect(box(page)).toBeInViewport();
  await expect(box(page)).not.toBeFocused();

  // It never goes while something is written in it, or by an AI.
  await box(page).fill("I look too.");
  await drag(200);
  await page.waitForTimeout(500);
  await expect(handle).toHaveCount(0);
  await box(page).fill("");
  await page.getByRole("heading", { level: 1 }).tap({ position: { x: 5, y: 5 } });
  await box(page).blur();
  await drag(200);
  await handle.waitFor();
  // The way to the end has a place of its own, and lies on no words.
  const story = (await page.getByRole("region", { name: "The story" }).boundingBox())!;
  expect((await button(page, "Newest").boundingBox())!.y).toBeGreaterThanOrEqual(story.y + story.height);
  for (const look of process.env.PICTURES ? looks : []) {
    await page.evaluate((look) => {
      document.documentElement.dataset.look = look;
      return document.fonts.ready;
    }, look);
    await page.screenshot({ path: `${process.env.PICTURES}/${look}-reading-back-phone.png` });
  }
  await button(page, "Let them talk").first().tap();
  await expect(handle).toHaveCount(0);
  await expect(newest(page)).toContainText("“Three.”");
  await context.close();
});

test("on a phone long words have the whole width of the box, and it is small again once it is empty", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await play(page);
  const width = async () => (await box(page).boundingBox())!.width;
  await box(page).fill("I put the wet map on the table, between the bowl and the chessboard, and turn it so that both of them can read the names.");
  await expect.poll(width).toBeGreaterThan(300);
  // It stays while it gets shorter, so that nothing jumps under the fingers.
  await box(page).fill("I put");
  expect(await width()).toBeGreaterThan(300);
  await expectAccessible(page);
  for (const look of process.env.PICTURES ? looks : []) {
    await box(page).fill("I put the wet map on the table, between the bowl and the chessboard, and turn it so that both of them can read the names.");
    await page.evaluate((look) => {
      document.documentElement.dataset.look = look;
      return document.fonts.ready;
    }, look);
    await page.screenshot({ path: `${process.env.PICTURES}/${look}-typing-phone.png` });
  }
  await box(page).fill("");
  await expect.poll(width).toBeLessThan(250);
});

test("on a computer the talk opens next to the story, which stays readable", async ({ page }) => {
  await play(page);
  service.answers = [say("Since noon.")];
  await page.getByRole("button", { name: /^Talk about the story/ }).click();
  const window = talk(page);
  await expect(window).toBeVisible();
  await page.waitForTimeout(500);
  const [left, story] = [(await window.boundingBox())!, (await page.getByRole("region", { name: "The story" }).boundingBox())!];
  expect(left.x + left.width).toBeLessThanOrEqual(story.x);
  // Nothing looks out from behind it.
  await expect(page.getByRole("heading", { name: "Here now" })).toHaveCount(0);
  await window.getByRole("textbox", { name: "Your message about the story" }).fill("When did Osric arrive?");
  await button(page, "Send").last().click();
  await allow(page);
  await expect(window.getByRole("article").last()).toContainText("Since noon.");
  await expectAccessible(page);
  for (const look of process.env.PICTURES ? looks : []) {
    await page.evaluate((look) => {
      document.documentElement.dataset.look = look;
      return document.fonts.ready;
    }, look);
    await page.screenshot({ path: `${process.env.PICTURES}/${look}-beside-computer.png` });
  }
  await window.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Here now" })).toBeVisible();
});

test("a mouse and the keyboard show the name on a face, and one press has them answer", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await play(page);
  const faces = page.getByRole("group", { name: "Who is here" });
  const pim = faces.getByRole("button", { name: "Pim Hallow answers next" });
  const told = faces.getByRole("status");
  await pim.hover();
  await expect(told).toContainText("Pim Hallow Click and they go next");
  await page.getByRole("heading", { level: 1 }).hover();
  await expect(told).toBeEmpty();
  await page.keyboard.press("Tab");
  while (!(await pim.evaluate((one) => one === document.activeElement))) await page.keyboard.press("Tab");
  await expect(told).toContainText("Pim Hallow");
  service.answers = [say("“Me?”", YOURS)];
  await pim.click();
  await allow(page);
  await expect(newest(page)).toHaveAccessibleName("Pim Hallow");
});

test("they answer each other, wait while the user writes, and can be taken back", async ({ page }) => {
  await play(page);
  service.answers = [say("“Soup’s hot.”", "\n[Next: Osric Vane]"), say("Osric grunts.", YOURS)];
  // To Marta, or chance decides who answers first.
  await write(page, "Marta, I sit down by the fire.");
  await allow(page);
  await expect(page.getByText("Osric Vane is about to write", { exact: true })).toBeVisible();
  await expect(page.getByText("2 of 3")).toBeVisible();
  await box(page).fill("Wait");
  await expect(page.getByText("Osric Vane waits while you write")).toBeVisible();
  await page.waitForTimeout(3500);
  expect(service.asked).toHaveLength(1);
  await box(page).fill("");
  await expect(newest(page)).toContainText("Osric grunts.");
  await expect(newest(page)).not.toContainText("Next");
  await expect(page.getByText("They are waiting for you.")).toBeVisible();
  await button(page, "Take back all 2").click();
  await expect(newest(page)).toContainText("Marta, I sit down by the fire.");
  expect(service.asked).toHaveLength(2);
});

test("let them talk: pause, choose who is next, and stop", async ({ page }) => {
  await play(page);
  service.answers = [say("“It is only the wind.”", "\n[Next: Marta Quill]"), begin("“Is it")];
  await button(page, "Let them talk").click();
  await allow(page);
  await expect(page.getByText("“It is only the wind.”")).toBeVisible();
  await expect(page.getByText("Reply 2")).toBeVisible();
  await button(page, "Pause").click();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await page.waitForTimeout(3500);
  expect(service.asked).toHaveLength(1);
  await page.getByRole("button", { name: "Pim Hallow answers next" }).click();
  await expect(page.getByText("Pim Hallow speaks next", { exact: true })).toBeVisible();
  await button(page, "Continue").click();
  await expect(newest(page)).toHaveAccessibleName(/^Pim Hallow/);
  await expect(newest(page)).toContainText("“Is it");
  await button(page, "Stop").click();
  await expect(page.getByText("You stopped them.")).toBeVisible();
  await expect(button(page, "Keep going")).toBeVisible();
  await page.waitForTimeout(3500);
  expect(service.asked).toHaveLength(2);
});

test("the Ledger notes what changed, and takes a correction", async ({ page }) => {
  await play(page);
  service.answers = [
    say("Marta tears her apron on the nail.", YOURS),
    say("“It will mend.”", YOURS),
    say("“Take it.”", YOURS),
  ];
  service.forms = [{ "Marta Quill": { wears: ["apron (torn)"] } }];
  await write(page, "Marta, mind the nail!");
  await allow(page);
  await page.getByRole("button", { name: "Marta Quill’s apron is torn" }).click();
  const ledger = page.getByRole("dialog", { name: "Ledger" });
  await ledger.getByRole("button", { name: /apron/ }).first().click();
  await ledger.getByRole("radio", { name: "Off" }).check();
  const secret = ledger.getByRole("switch", { name: /and the narrator know/ });
  await secret.check();
  await expect(secret).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(ledger).toBeHidden();
  await write(page, "Pim, is it ruined?");
  await expect(newest(page)).toContainText("It will mend.");
  // Pim answers, who is not to know.
  expect(JSON.stringify(service.asked.at(-1)!.messages)).not.toContain("apron (off)");
  await quiet(page);
  await page.reload();
  await button(page, "Ledger").click();
  await expect(ledger.getByRole("button", { name: /apron/ }).first()).toContainText("off");
  await ledger.getByRole("button", { name: /apron/ }).first().click();
  await expect(secret).toBeChecked();
  await secret.uncheck();
  await page.keyboard.press("Escape");
  await expect(ledger).toBeHidden();
  await write(page, "Osric, here is another.");
  await expect(newest(page)).toContainText("Take it.");
  expect(JSON.stringify(service.asked.at(-1)!.messages)).toContain("apron (off)");
  expect(said.join("\n")).not.toMatch(/apron|nail/);
});

test("moods start off, and one that is set tells its own voice how it shows until they are off again", async ({ page }) => {
  await play(page);
  service.answers = [say("“Hm.”", YOURS), say("“Yes?”", YOURS), say("“Well.”", YOURS)];
  const ledger = page.getByRole("dialog", { name: "Ledger" });
  const marta = ledger.getByRole("button", { name: /Marta Quill/ });
  await button(page, "Ledger").click();
  await marta.click();
  await expect(ledger.getByRole("textbox", { name: "Add a line" })).toBeVisible();
  await expect(ledger.getByRole("button", { name: "Set a mood" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(ledger).toBeHidden();
  await button(page, "Turns and settings").click();
  await unfold(page, "How it is told");
  const moods = page.getByRole("switch", { name: "Moods" });
  await expect(moods).not.toBeChecked();
  await moods.check();
  await page.keyboard.press("Escape");
  await button(page, "Ledger").click();
  await marta.click();
  await ledger.getByRole("button", { name: "Set a mood" }).click();
  const mood = ledger.getByRole("combobox", { name: "Feeling" });
  await mood.fill("furi");
  await expect(ledger.getByRole("option")).toContainText("angry");
  // Whoever takes their time to pick keeps the pick, and not what they typed.
  await page.waitForTimeout(2500);
  await expectAccessible(page);
  if (process.env.PICTURES) {
    for (const [size, width, height] of [["phone", 411, 801], ["computer", 1280, 900]] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${process.env.PICTURES}/mood-${size}.png` });
    }
  }
  await ledger.getByRole("option").click();
  await expect(ledger.getByRole("button", { name: /^Feeling/ })).toContainText("angry");
  await page.keyboard.press("Escape");
  await expect(ledger).toBeHidden();
  const cue = "[Marta Quill today: ";
  await write(page, "Marta, a word?");
  await allow(page);
  await expect(newest(page)).toContainText("Hm.");
  expect(JSON.stringify(service.asked.at(-1)!.messages)).toContain(cue);
  await quiet(page);
  await write(page, "Pim, what is it?");
  await expect(newest(page)).toContainText("Yes?");
  expect(JSON.stringify(service.asked.at(-1)!.messages)).not.toContain(cue);
  await quiet(page);

  await button(page, "Turns and settings").click();
  await unfold(page, "How it is told");
  await moods.uncheck();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/switches.png` });
  await page.keyboard.press("Escape");
  await write(page, "Marta, still here?");
  await expect(newest(page)).toContainText("Well.");
  expect(JSON.stringify(service.asked.at(-1)!.messages)).not.toContain(cue);
  expect(said.join("\n")).not.toMatch(/angry/);
});

test("how people talk here starts off, goes along with every reply once picked, and leads to its words", async ({ page }) => {
  await play(page);
  service.answers = [say("“Hm.”", YOURS), say("“Yes?”", YOURS), say("“Well.”", YOURS)];
  const asked = () => JSON.stringify(service.asked.at(-1)!.messages);
  const note = "everyday words in the usual order";
  const here = page.getByRole("combobox", { name: "How people talk here" });
  const open = async () => {
    await button(page, "Turns and settings").click();
    await unfold(page, "How it is told");
  };
  await write(page, "Marta, a word?");
  await allow(page);
  await expect(newest(page)).toContainText("Hm.");
  expect(asked()).not.toContain(note);
  await quiet(page);

  await open();
  await expect(here).toHaveValue("off");
  await here.selectOption({ label: "Fantasy, on the road or in a town" });
  const words = page.getByRole("link", { name: "Read or change the words" });
  await expect(words).toBeVisible();
  await expectAccessible(page);
  if (process.env.PICTURES) {
    for (const [size, width, height] of [["phone", 411, 801], ["computer", 1280, 900]] as const) {
      await page.setViewportSize({ width, height });
      await here.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PICTURES}/talk-here-${size}.png` });
    }
  }
  await page.keyboard.press("Escape");
  await write(page, "Marta, still here?");
  await expect(newest(page)).toContainText("Yes?");
  expect(asked()).toContain(note);
  await quiet(page);

  await open();
  await here.selectOption("off");
  await expect(words).toHaveCount(0);
  await page.keyboard.press("Escape");
  await write(page, "Marta, once more?");
  await expect(newest(page)).toContainText("Well.");
  expect(asked()).not.toContain(note);
  await quiet(page);

  await open();
  await here.selectOption({ label: "Fantasy, on the road or in a town" });
  await words.click();
  await expect(page.getByText("It is only in this story.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Rule, text" })).toHaveValue(new RegExp(note));
});

test("a number is added to the Ledger, and an outfit is saved and put on again", async ({ page }) => {
  await play(page);
  await button(page, "Ledger").click();
  const ledger = page.getByRole("dialog", { name: "Ledger" });
  const open = ledger.getByRole("button", { name: /Marta Quill/ });
  await open.click();
  await ledger.getByLabel("Add a line").fill("Health");
  await ledger.getByRole("radio", { name: "A number" }).check();
  await ledger.getByRole("button", { name: "Add", exact: true }).click();
  await expect(ledger.getByRole("button", { name: /Health.*50 of 50/s })).toBeVisible();

  await ledger.getByRole("button", { name: "Add a piece" }).click();
  await ledger.getByLabel("What it is").fill("Apron");
  await ledger.getByLabel("What it is").press("Enter");
  await ledger.getByRole("button", { name: "Outfits" }).click();
  await ledger.getByLabel(/^Save what/).fill("Kitchen");
  await ledger.getByRole("button", { name: "Save", exact: true }).click();
  await expect(ledger.getByText("Saved as “Kitchen”.")).toBeVisible();
  await ledger.getByRole("button", { name: "Remove apron" }).click();
  await ledger.getByRole("button", { name: "Put on Kitchen" }).click();
  await expect(ledger.getByRole("button", { name: /Apron.*worn/s })).toBeVisible();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/ledger-numbers.png` });
  expect(said.join("\n")).not.toMatch(/Apron|Kitchen|Health/);
});

test("what is remembered is read, shown with who knows it, and corrected", async ({ page }) => {
  await play(page);
  service.answers = [say("Marta nods. “I will keep it safe.”", YOURS)];
  await write(page, "Marta, the silver ring is under the third stair.");
  await allow(page);
  await expect(newest(page)).toContainText("I will keep it safe.");
  await quiet(page);
  await button(page, "What is remembered").click();
  const memory = page.getByRole("dialog", { name: "What is remembered" });
  await expect(memory.getByText("Nothing is remembered yet.")).toBeVisible();
  await expect(memory.getByText("What is remembered", { exact: true })).toHaveCount(1);
  service.finds = [
    [{ title: "The ring", kind: "item", text: "A silver ring lies under the third stair.", about: ["Marta Quill"], known_by: ["everyone"], messages: [2] }],
  ];
  await button(page, "Have the Scribe look it over").click();
  const ring = memory.getByRole("button", { name: /A silver ring lies under|The ring/ }).first();
  await expect(ring).toBeVisible();
  await expect(memory.getByText("They talked by the fire.")).toBeVisible();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/remembered.png` });
  await page.keyboard.press("Escape");
  await page.reload();
  await button(page, "What is remembered").click();
  await expect(ring).toBeVisible();
  expect(service.remembering).toHaveLength(1);
  expect(said.join("\n")).not.toMatch(/ring|stair/);
});

test("what the Scribe could not read is said in a quiet line, and one button has it read", async ({ page }) => {
  await play(page);
  service.nonsense = { ledger: 99, memory: 2 };
  service.answers = [say("Marta nods.", YOURS), say("Marta smiles.", YOURS), say("Marta yawns.", YOURS)];
  await write(page, "Marta, the silver ring is under the third stair.");
  await allow(page);
  // The next message would go before the Scribe's work.
  const tries = (count: number) => expect.poll(() => service.read.length).toBeGreaterThanOrEqual(count);
  await expect(newest(page)).toContainText("Marta nods.");
  await tries(1);
  await write(page, "Good night.");
  await expect(newest(page)).toContainText("Marta smiles.");
  await tries(2);
  await write(page, "Sleep well.");
  await expect(newest(page)).toContainText("Marta yawns.");
  await tries(3);
  const again = { name: "Have the Scribe look it over" };

  await button(page, "Ledger").click();
  const ledger = page.getByRole("dialog", { name: "Ledger" });
  await expect(ledger.getByText("is missing here")).toBeVisible();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/ledger-missed.png` });
  const { length } = service.read;
  service.nonsense.ledger = 0;
  await ledger.getByRole("button", again).click();
  await expect(ledger.getByText("is missing here")).toHaveCount(0);
  expect(service.read).toHaveLength(length + 1);
  await page.keyboard.press("Escape");

  await button(page, "What is remembered").click();
  const memory = page.getByRole("dialog", { name: "What is remembered" });
  await memory.getByRole("button", again).click();
  await expect(memory.getByText(/^Not remembered yet: Message/)).toBeVisible();
  await expectAccessible(page);
  if (process.env.PICTURES) await memory.getByRole("button", again).screenshot({ path: `${process.env.PICTURES}/memory-button.png` });
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/memory-missed.png` });
  await memory.getByRole("button", again).click();
  await expect(memory.getByText("They talked by the fire.").first()).toBeVisible();
  await expect(memory.getByText("Not remembered yet")).toHaveCount(0);
});

test("with more people than fit in a row, what is remembered still fits on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 801 });
  await play(page);
  const memory = page.getByRole("dialog", { name: "What is remembered" });
  /** Says it and has it read. */
  const remember = async (words: string, text: string) => {
    service.answers = [say(`Marta nods at “${words}”`, YOURS)];
    await write(page, words);
    if (words.startsWith("One")) await allow(page);
    await expect(newest(page)).toContainText(`nods at “${words}”`);
    await quiet(page);
    await beside(page, "What is remembered");
    service.finds = [[{ title: "", kind: "item", text, about: ["Marta Quill"], known_by: ["everyone"], messages: [1, 2] }]];
    await button(page, "Have the Scribe look it over").click();
    await expect(memory.getByText(text).first()).toBeVisible();
  };
  // Only what comes after the first look is new.
  await remember("One spoon is missing.", "Marta counts nine spoons.");
  await page.keyboard.press("Escape");
  await remember("The ring is under the stair.", "A silver ring lies under the third stair of the old house by the river.");
  await page.keyboard.press("Escape");
  // Four more in the cast, which makes seven people.
  await page.evaluate(async () => {
    const { data } = window as unknown as { data: Data };
    const [story] = await data.list<{ cast: { piece: string }[] }>("chat");
    const [one] = await data.list<{ id: string; name: string }>("character");
    if (story?.state !== "open" || one?.state !== "open") throw new Error("not open");
    const more = ["Hollis", "Juniper", "Wilhelmina", "Bartholomew"].map((name) => ({ ...one.content, id: crypto.randomUUID(), name }));
    const cast = [...story.content.cast, ...more.map(({ id }) => ({ ...story.content.cast[0]!, piece: id }))];
    await data.saveAll([
      ...more.map((content) => ({ id: content.id, collection: "character" as const, content })),
      { id: story.id, collection: "chat" as const, content: { ...story.content, cast } },
    ]);
  });
  await page.reload();
  await beside(page, "What is remembered");
  const doors = memory.getByRole("group", { name: "Who remembers" });
  await expect(doors.getByRole("button")).toHaveCount(8);
  await expect(memory.getByRole("button", { name: /^Undo: A silver ring/ })).toBeInViewport({ ratio: 1 });
  await expect(memory.getByRole("button", { name: "All fine" })).toBeInViewport({ ratio: 1 });
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/remembered-seven.png` });
  // The row itself goes on to the last of them.
  await doors.getByRole("button", { name: "Bartholomew" }).click();
  await expect(doors.getByRole("button", { name: "Bartholomew" })).toBeInViewport({ ratio: 1 });
});

test("locking takes the story off the screen and hangs up", async ({ page, context }) => {
  await play(page);
  service.answers = [begin("“Listen,”")];
  await write(page, "What is it, Marta?");
  await allow(page);
  await expect(newest(page)).toContainText("“Listen,”");
  await box(page).fill("a half-written thought");
  const other = await context.newPage();
  await other.goto("/");
  await leave(other, "Lock");
  await expect(heading(page, "Welcome back")).toBeVisible();
  await expect(page.getByText("Listen")).toHaveCount(0);
  await password(page).fill(PASSWORD);
  await button(page, "Unlock").click();
  await expect(newest(page)).toContainText("What is it, Marta?");
});

for (const [size, viewport] of Object.entries(sizes)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`easy to read and use: ${size}, ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme });
      const look = async (name: string) => {
        await expectAccessible(page);
        if (process.env.PICTURES) {
          await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}-${colorScheme}.png` });
        }
      };
      await join(page, someone(), "e2e-chat-data");
      await addService(page);
      await page.getByRole("button", { name: /Snowed In at the Lantern/ }).click();
      await button(page, "Add a persona").click();
      await page.getByLabel("Name").fill("Sam");
      await button(page, "Add").click();
      await look("begin");
      await button(page, "Begin the story").click();
      await expect(newest(page)).toContainText("The wind slams the door");
      service.answers = [
        say("Marta looks you over. “Boots off. Then you can tell me how cold it is out there, as if I’d not noticed.”", "\n[Next: Osric Vane]"),
      ];
      service.forms = [
        {
          "Marta Quill": {
            doing: "pointing a ladle at your boots",
            wears: ["wool apron", "shawl"],
            carries: ["the key to the cellar"],
            more: ["Feeling: worried, and hiding it"],
          },
          "Osric Vane": { doing: "losing a game of chess to himself" },
          "Pim Hallow": { doing: "warming both feet at the fire" },
        },
      ];
      await write(page, "I shake the snow off. “Is there a room left, Marta?”");
      await look("allow");
      await allow(page);
      await expect(newest(page)).toContainText("Boots off.");
      await expect(page.getByText("Osric Vane is about to write", { exact: true })).toBeVisible();
      await look("stage");
      await button(page, "Stop").click();
      await button(page, "Turns and settings").first().click();
      await look("settings");
      await unfold(page, "What you see");
      await unfold(page, "How it is told");
      await look("settings-open");
      await page.keyboard.press("Escape");
      if (size === "phone") {
        await button(page, "Here").click();
        await look("here");
        await page.keyboard.press("Escape");
      }
      await beside(page, "You play Sam");
      await look("who-you-play");
      await page.keyboard.press("Escape");
      await button(page, "Turns and settings").click();
      await button(page, "What will be sent").click();
      await expect(page.getByText("Left out this time")).toBeVisible();
      await look("what-will-be-sent");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: /^Ledger: / })).toBeVisible();
      await look("news");
      await page.getByRole("button", { name: /^Ledger: / }).click();
      await look("ledger");
      await page.keyboard.press("Escape");
      await touch(page);
      await look("line");
      await button(page, "Worth remembering").click();
      await look("tools");
      await button(page, "Delete").click();
      await look("delete");
      await button(page, "Keep it").click();
      await page.getByRole("link", { name: size === "phone" ? "Your stories" : "Home", exact: true }).click();
      await expect(page.getByRole("link", { name: /Played today/ })).toBeVisible();
      await look("stories");
      await button(page, "Change Snowed In at the Lantern").click();
      await look("change-story");
    });
  }
}

for (const [size, viewport] of Object.entries(sizes)) {
  test(`playing is whole and readable in every look: ${size}`, async ({ page }) => {
    test.setTimeout(process.env.CI ? 360_000 : 180_000);
    await page.setViewportSize(viewport);
    await play(page);
    service.answers = [
      say("*Marta looks up from the pot.* “Boots off. Then you can tell me who chased you up my hill.”", "\n[Next: Sam]"),
      say("*Pim makes room on the bench.* “Nobody walks up here at night for the soup. Not even for Marta’s.”", "\n[Next: Sam]"),
    ];
    service.forms = [
      {
        "Marta Quill": { doing: "stirring the pot", wears: ["wool apron", "grey shawl"] },
        "Osric Vane": { doing: "losing a game of chess to himself" },
        "Pim Hallow": { doing: "warming both feet at the fire", wears: ["red hat"] },
      },
    ];
    await write(page, "Marta, is there still a room? *I shake off the snow.*");
    await allow(page);
    await expect(newest(page)).toContainText("Boots off.");
    await quiet(page);
    await expect(page.getByRole("button", { name: /^Ledger: / })).toBeVisible();
    await write(page, "“Nobody chased me.” Pim, *I sit down close to the fire.*");
    await expect(newest(page)).toContainText("Nobody walks");
    await quiet(page);
    service.answers = [say("Then the knocking comes from the cellar next time. Do you want it that way?", "\n[Next: Osric Vane]")];
    await wish(page, "Could something knock from below, and nobody says a word?");
    await expect(talk(page).getByRole("article").last()).toContainText("the cellar next time");
    await expect(talk(page).getByRole("combobox").locator("option:checked")).toHaveText("Osric Vane goes next");
    await talk(page).getByRole("button", { name: "Close", exact: true }).click();
    // The keyboard was used last, so the mouse says that it is back.
    await page.getByRole("heading", { level: 1 }).click();

    const look = async (name: string) => {
      await expectAccessible(page);
      expect(await cutOff(page), `words that are cut off: ${name}`).toEqual([]);
      if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}-${size}.png` });
    };
    for (const finish of looks) {
      for (const theme of ["dark", "light"]) {
        for (const set of lines) {
          await page.evaluate(
            ([look, theme, lines]) => {
              Object.assign(document.documentElement.dataset, { look, theme, lines });
              return document.fonts.ready;
            },
            [finish, theme, set],
          );
          await look(`${finish}-${theme}-${set}`);
        }
        await button(page, "Here").click();
        await look(`${finish}-${theme}-here`);
        await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
        await button(page, "Turns and settings").click();
        await look(`${finish}-${theme}-settings`);
        await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
        await touch(page);
        await look(`${finish}-${theme}-line`);
        await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
        await button(page, "Talk about the story").click();
        await look(`${finish}-${theme}-beside`);
        await talk(page).getByRole("button", { name: "Close", exact: true }).click();
      }
    }
  });
}

test("a reply is written again, edited, hidden, gone back to and deleted", async ({ page }) => {
  await play(page);
  service.answers = [say("“Soup is hot.”", YOURS), say("“Cold.”"), say("“The soup is hot, and there is bread.”")];
  await write(page, "Marta, is there supper?");
  await allow(page);
  await expect(newest(page)).toContainText("“Soup is hot.”");
  await quiet(page);

  await change(page, "Shorter");
  await expect(newest(page)).toContainText("“Cold.”");
  await quiet(page);
  await expect(page.getByRole("article")).toHaveCount(3);
  const line = await touch(page);
  await expect(line.getByText("2 of 2")).toBeVisible();
  await button(page, "Earlier version").click();
  await expect(line.getByText("1 of 2")).toBeVisible();
  await expect(newest(page)).toContainText("“Soup is hot.”");

  await button(page, "Change the words").click();
  await page.getByLabel("Edit this message").fill("“Stew is hot.”");
  await button(page, "Save").click();
  await expect(newest(page)).toContainText("“Stew is hot.”");
  await change(page, "Worth remembering");
  await button(page, "A promise").click();
  await page.keyboard.press("Escape");
  await expect(newest(page)).toContainText("Worth remembering: a promise");

  await change(page, "Hide from the AI");
  await expect(newest(page)).toContainText("No AI is told about it.");
  await change(page, "Let the AI read it again");
  await expect(newest(page)).not.toContainText("No AI is told about it.");

  // Back to the user's own words, and on again.
  await change(page, "Go back to here", page.getByRole("article").filter({ hasText: "Marta, is there supper?" }));
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(page.getByText("Nobody has answered yet.")).toBeVisible();
  await button(page, "Show how").click();
  await expect(newest(page)).toContainText("“Cold.”");

  await change(page, "Delete");
  const sure = page.getByRole("dialog", { name: "Delete this message?" });
  await expect(sure).toContainText("in all 2 versions");
  await sure.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
  await page.reload();
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(page.getByText("Stew")).toHaveCount(0);
  expect(service.asked).toHaveLength(2);
  expect(said.join("\n")).not.toMatch(/Marta|Stew|Soup|Cold/);
});

test("a reply that was stopped can be finished", async ({ page }) => {
  await play(page);
  service.answers = [begin("“Well,” Marta begins,"), say("“you had better come in.”")];
  await write(page, "Marta, may I come in?");
  await allow(page);
  await expect(newest(page)).toContainText("Marta begins,");
  await button(page, "Stop").click();
  await button(page, "Finish this reply").click();
  await expect(newest(page)).toContainText("Marta begins, “you had better come in.”");
  await expect(button(page, "Finish this reply")).toHaveCount(0);
});

test("a message that was typed and not sent waits until the story is opened again", async ({ page }) => {
  await play(page);
  await box(page).fill("I have been thinking about this all day.");
  const story = page.url();
  await page.goto("/#/");
  await expect(page.getByRole("link", { name: /Snowed In at the Lantern/ })).toBeVisible();
  await page.goto(story);
  await expect(box(page)).toHaveValue("I have been thinking about this all day.");
  await write(page, "Good evening.");
  await expect(page.getByRole("article").filter({ hasText: "Good evening." })).toBeVisible();
  await page.goto("/#/");
  await page.goto(story);
  await expect(box(page)).toHaveValue("");
});

test("a story is renamed, pinned, put in a folder, archived and deleted", async ({ page }) => {
  await play(page);
  await page.goto("/#/");
  const change = (name: string) => button(page, `Change ${name}`).click();
  await change("Snowed In at the Lantern");
  const dialog = page.getByRole("dialog", { name: "Change this story" });
  await dialog.getByLabel("Name").fill("The long winter");
  await dialog.getByLabel("Pin it").click();
  await dialog.getByLabel("Folder").selectOption({ label: "A new folder" });
  await dialog.getByLabel("Name of the folder").fill("Inns");
  await button(page, "Save").click();
  await expect(page.getByRole("link", { name: /Pinned\. *The long winter.*Played today/ })).toBeVisible();
  await page.getByRole("radio", { name: "Inns" }).check();
  await expect(page.getByRole("link", { name: /The long winter/ })).toBeVisible();

  await change("The long winter");
  await dialog.getByLabel("Put it in the archive").click();
  await button(page, "Save").click();
  await expect(page.getByRole("link", { name: /The long winter/ })).toHaveCount(0);
  await page.reload();
  await page.getByRole("radio", { name: "Archive" }).check();
  await change("The long winter");
  await button(page, "Delete the story").click();
  const sure = page.getByRole("dialog", { name: "Delete “The long winter”?" });
  await sure.getByRole("button", { name: "Delete the story" }).click();
  await expect(page.getByText("The story is deleted")).toBeVisible();
  await expect(page.getByRole("link", { name: /The long winter/ })).toHaveCount(0);
  expect(said.join("\n")).not.toMatch(/winter|Inns/);
});

test("somebody is sent out and called back, and others come in, all in one place", async ({ page }) => {
  await play(page);
  await page.setViewportSize({ width: 411, height: 801 });
  await button(page, "Here").click();
  const here = page.getByRole("dialog", { name: "Here" });
  const inScene = here.getByRole("list", { name: "In the scene", exact: true });
  const away = here.getByRole("list", { name: "Not in the scene" });
  const marta = { hasText: "Marta Quill" };
  await expect(inScene.getByRole("listitem").filter(marta)).toBeVisible();
  // Whom one plays oneself is not sent anywhere.
  await expect(here.getByRole("button", { name: /^Send out Sam/ })).toHaveCount(0);
  await button(page, "Send out Marta Quill").click();
  await expect(inScene.getByRole("listitem").filter(marta)).toHaveCount(0);
  await expect(away.getByRole("listitem").filter(marta)).toBeVisible();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/sent-out.png` });
  // The last message names her. Nobody asks whether to bring back whom one has just sent out.
  await expect(page.getByText("Marta Quill was called.")).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(inScene.getByRole("listitem").filter(marta)).toBeVisible();

  await button(page, "Send out Marta Quill").click();
  await here.getByRole("button", { name: "Bring in Marta Quill" }).click();
  await expect(inScene.getByRole("listitem").filter(marta)).toBeVisible();

  await button(page, "Send out Marta Quill").click();
  await expect(away.getByRole("listitem").filter(marta)).toBeVisible();
  await page.keyboard.press("Escape");
  service.answers = [say("Osric grunts.", YOURS)];
  await write(page, "Is anybody here?");
  await allow(page);
  await expect(newest(page)).toContainText("Osric grunts.");
  // No AI was asked for any of it, and the next one is told who is left.
  expect(service.asked).toHaveLength(1);
  expect(JSON.stringify(service.asked[0])).not.toMatch(/\[Here: [^\]]*Marta/);
  expect(said.join("\n")).not.toMatch(/Marta|Osric/);
});

test("whoever is in the scene stands whole beside the story, in each look and with a long name of a model", async ({ page }) => {
  await play(page, "Lamps of the North: Lantern 5.3 Evenings");
  const card = page.getByRole("region", { name: "Here now" });
  const out = button(page, "Send out Marta Quill");
  for (const look of looks) {
    await page.evaluate((look) => (document.documentElement.dataset.look = look), look);
    await settled(page);
    expect(await cutOff(page), look).toEqual([]);
    expect(await card.evaluate((one) => one.scrollWidth - one.clientWidth), look).toBeLessThanOrEqual(0);
    expect(await out.evaluate((one) => one.scrollWidth - one.clientWidth), look).toBeLessThanOrEqual(0);
    const [button, around] = [(await out.boundingBox())!, (await card.boundingBox())!];
    expect(button.x + button.width, look).toBeLessThanOrEqual(around.x + around.width);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/here-now-${look}.png` });
  }
});

test("a story without a picture has the painted room on Home too", async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 801 });
  await play(page);
  await page.evaluate(async () => {
    const { data } = window as unknown as { data: Data };
    const [story] = await data.list<SavedRoleplay>("chat");
    if (story?.state === "open") await data.save({ id: story.id, collection: "chat", content: { ...story.content, picture: null } });
  });
  await page.goto("/#/");
  await expect(heading(page, "Snowed In at the Lantern")).toBeVisible();
  const front = page.getByRole("main").locator(".front .art");
  await expect(front.locator("img")).toHaveAttribute("src", /inn/);
  const colour = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--hue-room"));
  await expect.poll(colour).not.toBe("");
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/home-no-picture.png` });
});

test("a new story begins at the top of its first text, and goes to its end with the first message", async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 600 });
  await play(page);
  const story = page.getByRole("region", { name: "The story" });
  const left = () => story.evaluate((one) => one.scrollHeight - one.clientHeight - one.scrollTop);
  expect(await left()).toBeGreaterThan(40);
  expect(await story.evaluate((one) => one.scrollTop)).toBe(0);
  // Nothing newer is there yet.
  await expect(button(page, "Newest")).toHaveCount(0);
  await page.reload();
  await expect(box(page)).toBeVisible();
  await settled(page);
  expect(await story.evaluate((one) => one.scrollTop)).toBe(0);
  await write(page, "I shake off the snow.");
  await allow(page);
  await expect(newest(page)).toContainText("She nods.");
  await expect.poll(left).toBeLessThan(2);
});

test("the services that read a story are listed, and one can be taken back", async ({ page }) => {
  await play(page);
  service.answers = [say("“Yes?”", YOURS)];
  await write(page, "Marta?");
  await allow(page);
  await expect(newest(page)).toContainText("“Yes?”");
  await quiet(page);
  await button(page, "Turns and settings").first().click();
  await unfold(page, "Who may read it");
  await button(page, "Take it back from Lamp under the stairs").click();
  await expect(page.getByText("None yet. You are asked before the first one reads anything.")).toBeVisible();
  await page.keyboard.press("Escape");
  await write(page, "Marta, are you still there?");
  await expect(page.getByRole("dialog", { name: "May this AI service read the story?" })).toBeVisible();
  expect(service.asked).toHaveLength(1);
});

test("the user plays somebody else, and answers as the one who stands by", async ({ page }) => {
  await play(page);
  service.answers = [say("“Evening, Sam.”", YOURS), say("“And who is this, Sam?”", "\n[Next: Sam]")];
  await write(page, "Good evening, Marta.");
  await allow(page);
  await expect(newest(page)).toContainText("“Evening, Sam.”");
  await quiet(page);
  await button(page, "You play Sam").click();
  await button(page, "Bring in another of yours").click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Mara");
  await button(page, "Add").click();
  await expect(button(page, "You play Mara. Change")).toBeVisible();
  await write(page, "Good evening too, Marta.");
  await expect(newest(page)).toContainText("“And who is this, Sam?”");
  await expect(page.getByText("asks Sam")).toBeVisible();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/asks-you.png` });
  await button(page, "Answer as Sam").click();
  await expect(button(page, "You play Sam. Change")).toBeVisible();
  await expect(page.getByText("asks Sam")).toBeHidden();
  await button(page, "You play Sam. Change").click();
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/two-personas.png` });
  await expect(page.getByText("Is there, sees everything and says nothing.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("article").filter({ hasText: "Good evening, Marta." })).toContainText("Sam");
  await expect(page.getByRole("article").filter({ hasText: "Good evening too" })).toContainText("Mara");
  expect(said.join("\n")).not.toMatch(/Mara|Sam/);
});

test("a scene director picks who is next, and a nudge counts for one reply", async ({ page }) => {
  const picture = async (name: string) => {
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` });
  };
  await play(page);
  service.answers = [say("“Evening, Sam.”", YOURS)];
  await write(page, "Good evening, Marta.");
  await allow(page);
  await expect(newest(page)).toContainText("“Evening, Sam.”");
  await quiet(page);
  expect(service.directing).toEqual([]);

  await button(page, "Turns and settings").click();
  await unfold(page, "Who speaks when");
  await page.getByLabel("Scene director").selectOption({ label: "small-compass, run by Lamp under the stairs, made for this" });
  await expect(page.getByLabel("It may nudge a reply")).toBeVisible();
  await expectAccessible(page);
  await picture("director-settings");
  await page.keyboard.press("Escape");

  await button(page, "Nudge the next reply").click();
  await page.getByLabel("Add one").fill("Somebody tells a joke about geese");
  await button(page, "Add").click();
  await expect(button(page, "Somebody tells a joke about geese")).toBeVisible();
  await expectAccessible(page);
  await picture("nudges");
  await button(page, "Somebody tells a joke about geese").click();
  await expect(page.getByText("For the next reply: Somebody tells a joke about geese.")).toBeVisible();
  await picture("nudged");

  service.answers = [say("“Two geese walk in,” says Osric."), say("“And out again.”"), say("“Ha.”")];
  service.directions = ["Pim Hallow", "Pim Hallow", "Marta Quill"];
  await button(page, "Osric Vane answers next").click();
  await expect(newest(page)).toContainText("Two geese walk in");
  await quiet(page);
  await expect(page.getByText("For the next reply")).toBeHidden();
  const words = ({ messages }: (typeof service.asked)[number]) =>
    messages.map(({ content }) => content).join("\n");
  expect(words(service.asked[1]!)).toContain("a joke about geese");
  await button(page, "Let them talk").click();
  await expect(newest(page)).toContainText("“And out again.”");
  expect(words(service.asked[2]!)).not.toContain("a joke about geese");
  // Chance decides who began. Its own tests look at whom it picks after that.
  await expect(page.getByText(/ is about to write$/)).toBeVisible();
  await button(page, "Stop").click();
  expect(service.directing.length).toBeGreaterThan(1);
  expect(service.questions).toEqual([]);
  expect(said.join("\n")).not.toMatch(/geese|Sam/);
});

/** A PNG of one colour after another, drawn by the browser. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [320, 190];
    const paint = canvas.getContext("2d")!;
    const colours = paint.createLinearGradient(0, 0, 320, 190);
    colours.addColorStop(0, "#24384f");
    colours.addColorStop(1, "#c9803a");
    paint.fillStyle = colours;
    paint.fillRect(0, 0, 320, 190);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });

test("the page takes the colours of the story's picture, and nothing of either is left once it locks", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await play(page);
  await page.evaluate(async (picture) => {
    const { data } = window as unknown as { data: Data };
    const [story] = await data.list<SavedRoleplay>("chat");
    if (story?.state !== "open") throw new Error("No story");
    const { id, collection, parent, content } = story;
    const bytes = Uint8Array.from(atob(picture), (sign) => sign.charCodeAt(0));
    await data.save({ id, collection, parent, content: { ...content, picture: await data.savePicture(id, bytes) } });
  }, await drawn(page));

  const taken = () => page.evaluate(() => document.documentElement.getAttribute("style") ?? "");
  await expect.poll(taken).toContain("--hue-room");
  await page.getByRole("link", { name: "Your stories" }).click();
  // Home begins with the story played last, so it takes them too.
  await expect(heading(page, "Snowed In at the Lantern")).toBeVisible();
  await expect.poll(taken).toContain("--hue-room");

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  const back = page.getByRole("banner").getByRole("link", { name: /Snowed In at the Lantern/ });
  await expect(back.locator("img")).toBeVisible();
  expect(await taken()).not.toMatch(/--(hue|lit|vivid)/);
  await expectAccessible(page);
  const address = await back.locator("img").getAttribute("src");
  // The map has them too, and the story still has them after it.
  const link = (await back.getAttribute("href"))!;
  const go = (to: string) => page.evaluate((hash) => void (location.hash = hash), to);
  await go(`${link}/map`);
  await expect(page).toHaveTitle("Map · InnKeeper");
  await expect.poll(taken).toContain("--hue-room");
  await page.goBack();
  await expect(back).toBeVisible();
  expect(await taken()).not.toMatch(/--(hue|lit|vivid)/);
  await back.click();
  await expect.poll(taken).toContain("--hue-room");
  await go(`${link}/map`);
  await expect(page).toHaveTitle("Map · InnKeeper");
  await expect(page.locator("[data-mark]").first()).toBeVisible();
  expect(await taken()).toContain("--hue-room");
  await page.goBack();
  await expect(page.getByRole("textbox", { name: /^Your message/ })).toBeVisible();
  await expect.poll(taken).toContain("--hue-room");
  const story = page.url();
  await page.goto(`${story}/worth`);
  await expect(heading(page, "Worth a look")).toBeVisible();
  await expect.poll(taken).toContain("--hue-room");
  await page.goto(story);
  await page.goto(story.replace(/#.*/, "#/settings"));
  await expect(back).toBeVisible();
  await button(page, "Lock").click();
  await expect(password(page)).toBeVisible();
  expect(await taken()).not.toMatch(/--(hue|lit|vivid)/);
  await expect(page.getByText("Snowed In at the Lantern")).toHaveCount(0);
  const isGone = page.evaluate((src) => fetch(src!).then(() => false, () => true), address);
  expect(await isGone).toBe(true);
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(kept).not.toMatch(/hue|vivid|Lantern/);
});

test("the colours of a story are picked by hand, kept, and given back to its picture", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await play(page);
  const lit = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--lit"));
  await expect.poll(lit).not.toBe("");
  const own = await lit();
  await button(page, "Turns and settings").click();
  await unfold(page, "What you see");
  const group = page.getByRole("group", { name: "Colours of the page" });
  await expect(group.getByRole("slider")).toHaveCount(0);
  await group.getByRole("switch", { name: "From the picture" }).uncheck();
  const light = group.getByRole("slider", { name: "Its light" });
  await light.fill("150");
  await expect(light).toHaveAttribute("aria-valuetext", "Green");
  expect(await lit()).toBe("150");
  await expectAccessible(page);
  const kept = () =>
    page.evaluate(async () => {
      const [story] = await (window as unknown as { data: Data }).data.list<SavedRoleplay>("chat");
      return story?.state === "open" ? story.content.colours : undefined;
    });
  await expect.poll(async () => (await kept())?.light).toBe(150);
  await page.reload();
  await expect(box(page)).toBeVisible();
  await expect.poll(lit).toBe("150");
  // Home begins with this story, so it has them too. On other pages they are the inn's again.
  await page.getByRole("link", { name: "Your stories" }).click();
  await expect(heading(page, "Snowed In at the Lantern")).toBeVisible();
  await expect.poll(lit).toBe("150");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  await expect(heading(page, "Settings")).toBeVisible();
  expect(await lit()).toBe("");
  await page.goBack();
  await expect(heading(page, "Snowed In at the Lantern")).toBeVisible();
  await page.waitForFunction(() => "data" in window);
  await page.goBack();
  await expect.poll(lit).toBe("150");
  await button(page, "Turns and settings").click();
  await unfold(page, "What you see");
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/colours.png` });
  await group.getByRole("switch", { name: "From the picture" }).check();
  await expect.poll(kept).toBeNull();
  await expect.poll(lit).toBe(own);
});

test("a picture of one's own, and one that an AI paints of this moment", async ({ page }) => {
  const picture = async (name: string) => {
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` });
  };
  await play(page);
  service.picture = await drawn(page);
  await change(page, "Picture of this moment");
  const file = { name: "door.png", mimeType: "image/png", buffer: Buffer.from(service.picture, "base64") };
  await page.locator("input[type=file]").setInputFiles(file);
  await page.getByLabel("What it shows").fill("The door of the inn");
  await expectAccessible(page);
  await button(page, "Keep this one").click();
  await expect(newest(page).getByRole("button", { name: "Picture: The door of the inn" })).toBeVisible();
  expect(service.painted).toEqual([]);

  service.answers = [say("“Shut that door.”", YOURS)];
  await write(page, "Good evening, Marta.");
  await allow(page);
  await expect(newest(page)).toContainText("Shut that door.");
  await quiet(page);
  await change(page, "Picture of this moment");
  await expect(page.getByText("It reads the newest messages, what people wear")).toBeVisible();
  await button(page, "Describe it for me").click();
  await expect(page.getByLabel("What Lamp under the stairs is told")).toHaveValue(/A low room by lamp light/);
  await expectAccessible(page);
  await picture("paint-moment");
  const told = page.getByLabel("What Lamp under the stairs is told");
  const words = await told.inputValue();
  await told.fill(`${words} Marta Quill stands in it.`);
  await expect(page.getByText("This names Marta Quill")).toBeVisible();
  await expectAccessible(page);
  await picture("paint-named");
  await told.fill(words);
  await expect(page.getByText("This names")).toHaveCount(0);
  await button(page, "Paint it with Lamp under the stairs").click();
  await expect(button(page, "Keep this one")).toBeVisible();
  await picture("painted-moment");
  expect(service.painted).toHaveLength(1);
  expect(service.painted[0]).toContain("A low room by lamp light, with snow on the floor.");
  expect(service.painted[0]).not.toMatch(/Marta|door/);
  await button(page, "Keep this one").click();
  await expect(newest(page).getByRole("button", { name: /^Picture: A low room/ })).toBeVisible();
  await expectAccessible(page);
  await picture("read-back-with-pictures");
  await newest(page).getByRole("button", { name: /^Picture: A low room/ }).click();
  await button(page, "Delete").last().click();
  await button(page, "Delete it for good").click();
  await expect(newest(page).getByRole("button", { name: /^Picture: / })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Picture: The door of the inn" })).toBeVisible();
  expect(said.join("\n")).not.toMatch(/lamp|door|Sam/);
});

test("a suggestion for one's own message goes into the box and is never sent", async ({ page }) => {
  await play(page);
  const shot = async (name: string) => {
    if (!process.env.SHOTS) return;
    for (const [size, viewport] of Object.entries(sizes)) {
      await page.setViewportSize(viewport);
      await page.screenshot({ path: `${process.env.SHOTS}/${name}-${size}.png` });
    }
  };
  await shot("1-suggest");
  await button(page, "Suggest").click();
  await expect(page.getByText("costs about as much as a reply")).toBeVisible();
  await shot("2-first-time");
  expect(service.asked).toEqual([]);
  await button(page, "Suggest").click();
  const question = page.getByRole("dialog", { name: "May this AI service read the story?" });
  await expect(question).toContainText("Your suggestion would come from small-lantern");
  expect(service.asked).toEqual([]);
  service.answers = [say("Sam: I shake off ", "the snow."), say("I ask for soup, and sit down."), say(`She nods.${YOURS}`)];
  await allow(page);
  await expect(box(page)).toHaveValue("I shake off the snow.");
  await expect(box(page)).toBeFocused();
  await expectAccessible(page);
  await shot("3-suggested");
  await expect(page.getByRole("article")).toHaveCount(1);
  await button(page, "Undo").click();
  await expect(box(page)).toHaveValue("");

  // On a phone it stands in the same row as the words, and has a word of its own.
  await page.setViewportSize(sizes.phone);
  await box(page).fill("((slower, please))");
  await expect(button(page, "Write it out")).toHaveCount(0);
  await box(page).fill("soup please");
  const inside = button(page, "Write it out");
  await expect(inside).toBeInViewport({ ratio: 1 });
  await expectAccessible(page);
  await inside.click();
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue("I ask for soup, and sit down.");
  expect(service.asked).toHaveLength(2);
  expect(service.asked[1]!.messages.map(({ content }) => content).join("\n")).toContain("soup please");
  await button(page, "Send").click();
  await expect(newest(page)).toContainText("She nods.");
  await quiet(page);
  await expect(page.getByRole("article").nth(-2)).toContainText("I ask for soup, and sit down.");
});

test("a quick reply can be read before the next one comes", async ({ page }) => {
  await play(page);
  const long = (who: string) => `${who} looks at the snow on the window and counts the lamps along the harbour wall. `.repeat(6).trim();
  service.answers = [say(long("Marta"), "\n[Next: Osric Vane]"), say(long("Osric"), YOURS)];
  await write(page, "Marta, what do you see out there?");
  await allow(page);
  await expect(newest(page)).toContainText("Marta looks");
  await expect(newest(page)).not.toContainText("wall. Marta");
  await expect(button(page, "Show all")).toBeVisible();
  await expectAccessible(page);
  await button(page, "Show all").click();
  // The AI has long said all of it, and nobody else has been asked.
  await expect(page.getByText("Osric Vane is about to write", { exact: true })).toBeVisible();
  await expect(newest(page)).toContainText(long("Marta"));
  await page.waitForTimeout(3500);
  await expect(newest(page)).toContainText(long("Marta"));
  expect(service.asked).toHaveLength(1);
  await button(page, "Go on").click();
  await expect(newest(page)).toContainText("Osric looks");

  // Whoever wants everything at once gets that, also in the next story.
  await button(page, "Turns and settings").click();
  await unfold(page, "What you see");
  const pace = page.getByRole("slider", { name: "How fast replies appear" });
  await expect(pace).toHaveAttribute("aria-valuetext", "At reading speed");
  await pace.fill("3");
  await expect(pace).toHaveAttribute("aria-valuetext", "All at once");
  await page.keyboard.press("Escape");
  await expect(newest(page)).toContainText(long("Osric"));
  await page.reload();
  await button(page, "Turns and settings").click();
  await unfold(page, "What you see");
  await expect(pace).toHaveAttribute("aria-valuetext", "All at once");
});

test("the user's message stays until the answer has words, and says how long that takes", async ({ page }) => {
  await play(page);
  const slow = (text: string) => later(5000, say(text, YOURS));
  service.answers = [
    slow("Marta wipes the bar and thinks of the old mill."),
    slow("Marta nods at the clock, which has stopped again."),
    slow("“Tomorrow, if the snow lets us,” says Marta at last."),
  ];
  await write(page, "Marta, what do you see out there?");
  await allow(page);
  const thinking = page.getByText("Marta Quill is thinking…", { exact: true });
  await expect(newest(page)).toContainText("what do you see out there?");
  await expect(thinking).toBeVisible();
  await expect(newest(page)).toContainText("old mill", { timeout: 10_000 });
  await quiet(page);
  await write(page, "Marta, how late is it?");
  await expect(thinking).toBeVisible();
  await expect(page.getByText("Usually about")).toHaveCount(0);
  await expect(newest(page)).toContainText("stopped again", { timeout: 10_000 });
  await quiet(page);
  await write(page, "Marta, when do we go?");
  await expect(newest(page)).toContainText("when do we go?");
  await expect(page.getByText("Usually about 5 seconds.", { exact: true })).toBeVisible();
  await expectAccessible(page);
  await expect(newest(page)).toContainText("“Tomorrow,", { timeout: 10_000 });
  await expect(page.getByText("Usually about")).toHaveCount(0);
});
