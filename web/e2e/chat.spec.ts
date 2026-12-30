import { expect, type Locator, type Page, test } from "@playwright/test";
import type { Data } from "../src/app/data";
import { button } from "./account/people";
import { change, talk, touch, wish } from "./chat/line";
import { addService, allow, box, newest, play, quiet, said, service, withService, write, YOURS } from "./chat/play";
import { begin, breakOff, fail, refuse, say, silence } from "./chat/service";
import { looks } from "../src/ui/theme";
import { expectAccessible, sizes } from "./gallery/checks";

withService();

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
  await expect(page.getByText("Reply 1 of up to 3")).toBeVisible();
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

/** What the browser keeps takes `ms` longer from now on, as on a slow device. */
const slowly = (page: Page, ms: number) =>
  page.evaluate((ms) => {
    const { data } = window as unknown as { data: Data };
    const save = data.saveAll.bind(data);
    data.saveAll = async (drafts) => {
      await new Promise((done) => setTimeout(done, ms));
      return save(drafts);
    };
  }, ms);

/** Whether it is checked, at every picture the browser draws in two seconds. */
const checkedIn2s = (box: Locator) =>
  box.evaluate(async (box: HTMLInputElement) => {
    const all = new Set<boolean>();
    for (const end = performance.now() + 2000; performance.now() < end; ) {
      all.add(box.checked);
      await new Promise(requestAnimationFrame);
    }
    return [...all];
  });

for (const { what, role, name } of [
  { what: "a switch", role: "switch", name: "Keep to this from now on" },
  { what: "whom one picks", role: "radio", name: "Osric Vane" },
] as const) {
  test(`${what} stays as it was pressed while what was picked before it is still being saved`, async ({ page }) => {
    await play(page);
    service.answers = [say("No spiders, then.")];
    await wish(page, "No spiders.");
    await allow(page);
    await expect(talk(page).getByText("No spiders, then.")).toBeVisible();
    const agreed = talk(page).getByRole("region", { name: "Goes along into the story" });
    await slowly(page, 300);
    await agreed.getByRole("radio", { name: "Marta Quill" }).click();
    const pressed = agreed.getByRole(role, { name });
    await pressed.click();
    expect(await checkedIn2s(pressed)).toEqual([true]);
    await expect(agreed).toContainText(`Only ${role === "radio" ? name : "Marta Quill"} hears it.`);
  });
}

test("going on waits for what was picked just before", async ({ page }) => {
  await play(page);
  service.answers = [say("No spiders, then."), say("“Soup?”", YOURS)];
  await wish(page, "No spiders.");
  await allow(page);
  await expect(talk(page).getByText("No spiders, then.")).toBeVisible();
  await slowly(page, 1000);
  await talk(page).getByRole("radio", { name: "Nobody else" }).click();
  await button(page, "Go on with the story").click();
  await expect.poll(() => service.asked.length).toBeGreaterThan(1);
  expect(JSON.stringify(service.asked[1]!.messages)).not.toContain("No spiders");
});

test("going on waits for other words, and for a wish that is taken away", async ({ page }) => {
  await play(page);
  service.answers = [say("No spiders, then."), say("“Soup?”", YOURS), say("More soup, then."), say("“Bread?”", YOURS)];
  await wish(page, "No spiders.");
  await allow(page);
  const agreed = talk(page).getByRole("region", { name: "Goes along into the story" });
  await agreed.getByRole("switch", { name: "Keep to this from now on" }).check();
  await agreed.getByRole("button", { name: "Change: What goes along" }).click();
  await slowly(page, 700);
  await agreed.getByRole("textbox").fill("No thunder.");
  await button(page, "Go on with the story").click();
  await expect(newest(page)).toContainText("“Soup?”");
  await quiet(page);
  expect(JSON.stringify(service.asked[1]!.messages)).toContain("No thunder.");
  expect(JSON.stringify(service.asked[1]!.messages)).not.toContain("No spiders.");

  await wish(page, "More soup.");
  await expect(talk(page).getByText("More soup, then.")).toBeVisible();
  await quiet(page);
  await talk(page).getByRole("button", { name: "Take away: No thunder." }).click();
  const { length } = service.asked;
  await button(page, "Go on with the story").click();
  await expect.poll(() => service.asked.length).toBeGreaterThan(length);
  // It stands where it was said, and holds no longer.
  expect(JSON.stringify(service.asked[length]!.messages)).not.toContain("- No thunder.");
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

test("what one reads stays in view while a phone's keyboard comes and goes", async ({ page }) => {
  await page.setViewportSize(sizes.phone);
  await play(page);
  const long = "She counts the lamps along the harbour wall, one after the other. ".repeat(12);
  service.answers = [say(`“One.” ${long}`, YOURS), say(`“Two.” ${long}`, YOURS)];
  await write(page, "Marta, what do you see?");
  await allow(page);
  await button(page, "Show all").click();
  await quiet(page);
  await write(page, "And then?");
  await button(page, "Show all").click();
  await quiet(page);

  const keyboard = async (isUp: boolean) => {
    await page.setViewportSize({ ...sizes.phone, height: isUp ? 460 : sizes.phone.height });
    await page.waitForTimeout(300);
  };
  const log = page.getByRole("region", { name: "The story", exact: true });
  const below = () => log.evaluate((it) => Math.round(it.scrollHeight - it.scrollTop - it.clientHeight));
  const place = () => log.evaluate((it) => it.scrollTop);
  await box(page).focus();
  for (const isUp of [true, false]) {
    await keyboard(isUp);
    expect(await below()).toBeLessThan(3);
    await expect(button(page, "Swipe up to write")).toHaveCount(0);
  }
  // Somebody who reads back stays there.
  await log.evaluate((it) => (it.scrollTop -= 400));
  await button(page, "Newest").waitFor();
  const before = await place();
  for (const isUp of [true, false]) {
    await keyboard(isUp);
    expect(await place()).toBe(before);
    await expect(button(page, "Swipe up to write")).toHaveCount(0);
  }

  // The same in the talk beside the story.
  service.answers = [say(long)];
  await wish(page, "What did I miss?");
  const end = talk(page).getByRole("article").last();
  await expect(end).toContainText("She counts");
  await quiet(page);
  await expect(end).toBeInViewport();
  const lower = () => end.evaluate((it) => Math.round(it.getBoundingClientRect().bottom - it.closest(".body")!.getBoundingClientRect().bottom));
  await expect.poll(lower).toBeLessThan(1);
  await keyboard(true);
  expect(await lower()).toBeLessThan(1);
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
  const drawn = () => page.evaluate(() => new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next))));
  const drag = async (distance: number) => {
    const at = (y: number) => [{ x: 200, y: 380 + y }];
    const move = async (y: number) => {
      await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(y) });
      // Or a busy machine takes several moves for one, and the page goes less far than the finger.
      await drawn();
    };
    await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
    for (let step = 1; step <= 20; step += 1) await move((distance * step) / 20);
    // Held for a moment, so that it does not go on by itself.
    for (let held = 0; held < 5; held += 1) await move(distance);
    await page.waitForTimeout(120);
    await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  // The page follows a long reply to its end when the next frame is drawn, not at once.
  await expect.poll(top).toBeLessThan(0);
  await drawn();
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
  await expect(page.getByText("Reply 2 of up to 3")).toBeVisible();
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
