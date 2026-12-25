import { expect, type Page, test } from "@playwright/test";
import type { SavedService } from "../src/app/ai/mine.svelte";
import { TRY } from "../src/app/aloud/try";
import type { Data } from "../src/app/data";
import { button, join, someone } from "./account/people";
import { call, PretendService, say } from "./chat/service";
import { expectAccessible, sizes } from "./gallery/checks";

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
const voices = (page: Page) => page.getByRole("dialog", { name: "Voices" });
const heard = () => service.spoken.map(({ voice, input }) => `${voice}: ${input}`);

async function addService(page: Page, speaks = true) {
  await page.waitForFunction(() => "data" in window);
  const own: SavedService = {
    name: "Lamp under the stairs",
    kind: "openai_compatible",
    base_url: `${service.address}/v1`,
    key: null,
    models: [
      { id: "small-lantern", name: "small-lantern", context_tokens: 8000 },
      ...(speaks
        ? [
            {
              id: "small-voice",
              name: "small-voice",
              purpose: "speech" as const,
              context_tokens: null,
            },
          ]
        : []),
    ],
    no_retention: true,
  };
  await page.evaluate(
    (content) =>
      (window as unknown as { data: Data }).data.save({
        collection: "provider",
        parent: null,
        content,
      }),
    own,
  );
}

/** Signs up, begins the inn story as Sam and gets one reply. */
async function play(page: Page, reply: string, speaks = true) {
  await join(page, someone(), "e2e-chat-data");
  await addService(page, speaks);
  await page.getByRole("button", { name: /Snowed In at the Lantern/ }).click();
  await button(page, "Add a persona").click();
  await page.getByLabel("Name").fill("Sam");
  await button(page, "Add").click();
  await button(page, "Begin the story").click();
  await expect(box(page)).toBeVisible();
  service.answers = [say(reply)];
  await box(page).fill("I shake off the snow. Marta looks up.");
  await button(page, "Send").click();
  await button(page, "Allow for this story").click();
  await expect(newest(page)).toContainText(reply.slice(0, 12));
  await expect(button(page, "Stop")).toHaveCount(0);
}

test("a reply is read in two voices, and a voice can be changed", async ({ page }) => {
  await play(page, "Marta looks up. “Boots off,” she says. *She points at the mat.*");
  expect(service.spoken).toEqual([]);
  await button(page, "Read aloud").click();
  await expect
    .poll(heard)
    .toEqual([
      "af_heart: Marta looks up.",
      "am_michael: Boots off,",
      "af_heart: she says. She points at the mat.",
    ]);
  await expect(button(page, "Read aloud")).toBeVisible();

  await button(page, "Turns and settings").click();
  await button(page, "Voices").click();
  await expect(voices(page)).toContainText("Lamp under the stairs gets the text of each message");
  const marta = voices(page).getByLabel("Voice of Marta Quill", { exact: true });
  await expect(marta).toHaveValue("am_michael");
  await expect(voices(page)).toContainText("The narrator");
  await marta.selectOption("bf_emma");
  await button(page, "Change how Marta Quill sounds").click();
  await page.getByLabel("Pace of Marta Quill").fill("1.25");
  service.spoken.length = 0;
  await button(page, "Hear the voice of Marta Quill").click();
  await expect
    .poll(() => service.spoken)
    .toMatchObject([{ voice: "bf_emma", input: TRY, speed: 1.25 }]);
  await button(page, "Close").click();

  // It is remembered, and nothing of it is anywhere but in the encrypted records.
  await page.reload();
  service.spoken.length = 0;
  await button(page, "Read aloud").click();
  await expect.poll(heard).toContain("bf_emma: Boots off,");
  await expect.poll(() => service.spoken.length).toBe(3);
  const kept = await page.evaluate(() =>
    JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
  );
  expect(kept).not.toMatch(/emma|voice|Boots/i);
  expect(said.join("\n")).not.toMatch(/Marta|Boots|mat|emma/i);
});

test("a tap stops it, and so does leaving. Only the next part is made ahead", async ({ page }) => {
  service.seconds = 20;
  await play(page, "Marta looks up. “Boots off,” she says. *She points at the mat.*");
  await button(page, "Read aloud").click();
  await expect(page.getByText("The narrator is heard.")).toBeVisible();
  await expect.poll(() => service.spoken.length).toBe(2);
  await button(page, "Stop reading aloud").click();
  await expect(page.getByText("The narrator is heard.")).toHaveCount(0);

  await button(page, "Read aloud").click();
  await expect(page.getByText("The narrator is heard.")).toBeVisible();
  await page.evaluate(() => void (location.hash = "#/"));
  await expect(page.getByText("The narrator is heard.")).toHaveCount(0);
  await page.waitForTimeout(400);
  expect(service.spoken.length).toBeLessThanOrEqual(4);
});

for (const how of ["Hide from the AI", "Delete"]) {
  test(`reading ends at once: ${how}`, async ({ page }) => {
    service.seconds = 1;
    const boots = ["red", "blue", "green", "brown", "black", "white", "small", "tall"].map(
      (kind) =>
        `Marta counts the ${kind} boots that stand along the wall by the door of the inn, and then she shakes her head.`,
    );
    await play(page, boots.join(" "));
    await button(page, "Read back").first().click();
    await newest(page).click();
    // It would take half a minute to appear.
    await button(page, "Show all").click();
    await button(page, "Read aloud").last().click();
    await expect.poll(() => service.spoken.length).toBeGreaterThan(1);
    await button(page, how).last().click();
    if (how === "Delete")
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /Delete/ })
        .last()
        .click();
    await expect(button(page, "Stop reading aloud")).toHaveCount(0);
    const before = service.spoken.length;
    // Long enough for several more.
    await page.waitForTimeout(4000);
    expect(service.spoken).toHaveLength(before);
    expect(before).toBeLessThan(boots.length);
  });
}

test("new replies are read by themselves once that is switched on", async ({ page }) => {
  await play(page, "“One.”");
  await button(page, "Turns and settings").click();
  await button(page, "Voices").click();
  await page.getByLabel("Read new replies aloud").check();
  await button(page, "Close").click();
  await page.waitForTimeout(300);
  expect(service.spoken).toEqual([]);
  service.answers = [say("“Two.”\n[Next: Sam]")];
  await box(page).fill("And then?");
  await button(page, "Send").click();
  // Whoever it is that answers.
  await expect.poll(() => service.spoken.map(({ input }) => input)).toEqual(["Two."]);
});

test("a service that may not read this story yet gets nothing of it", async ({ page }) => {
  const other = await PretendService.start();
  try {
    await play(page, "“One.”", false);
    const content: SavedService = {
      name: "Voices in the attic",
      kind: "openai_compatible",
      base_url: `${other.address}/v1`,
      key: null,
      models: [{ id: "small-voice", name: "small-voice", purpose: "speech", context_tokens: null }],
      no_retention: true,
    };
    await page.evaluate(
      (content) =>
        (window as unknown as { data: Data }).data.save({
          collection: "provider",
          parent: null,
          content,
        }),
      content,
    );
    await button(page, "Read aloud").click();
    await expect(voices(page)).toContainText("New for this story");
    await expect(voices(page).getByLabel("Voice of Marta Quill", { exact: true })).toBeVisible();
    expect(other.spoken).toEqual([]);
    await button(page, "Allow for this story").click();
    await expect(voices(page)).toHaveCount(0);
    await expect.poll(() => other.spoken.map(({ input }) => input)).toEqual(["One."]);
    expect(service.spoken).toEqual([]);
  } finally {
    other.stop();
  }
});

test("without a service and without a voice of the device, it says what to do", async ({
  page,
}) => {
  await page.addInitScript(() => {
    speechSynthesis.getVoices = () =>
      [
        { voiceURI: "far", name: "Far", lang: "en-US", localService: false },
      ] as SpeechSynthesisVoice[];
  });
  await play(page, "“One.”", false);
  await button(page, "Read aloud").click();
  await expect(voices(page)).toContainText("Nothing here can read aloud yet");
  await expect(voices(page).getByRole("link", { name: "Add your own" })).toBeVisible();
});

for (const [name, viewport] of Object.entries(sizes)) {
  test(`the page with the voices works on a ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await play(page, "Marta looks up. “Boots off,” she says.");
    await button(page, "Turns and settings").click();
    await button(page, "Voices").click();
    await button(page, "Change how Marta Quill sounds").click();
    await expect(page.getByLabel("Pace of Marta Quill")).toBeVisible();
    await expectAccessible(page);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(wide).toBeLessThanOrEqual(0);
    if (process.env.PICTURES) {
      await page.screenshot({ path: `${process.env.PICTURES}/voices-${name}.png` });
      service.seconds = 5;
      await button(page, "Close").click();
      await button(page, "Read aloud").click();
      await expect(page.getByText("The narrator is heard.")).toBeVisible();
      await page.screenshot({ path: `${process.env.PICTURES}/reading-${name}.png` });
    }
  });
}

test("Keeper gives everybody a voice: each is heard and kept or left, and then they read", async ({ page }) => {
  await play(page, "Marta looks up. “Boots off,” she says.");
  await button(page, "Ask Keeper").click();
  const keeper = page.getByRole("dialog", { name: "Keeper" });
  const give = [
    { who: "Marta Quill", voice: "bf_emma", mix: "af_heart", pace: 1.25 },
    { who: "Osric Vane", voice: "am_michael" },
    { who: "narrator", voice: "ff_siwis" },
  ];
  const calls = service.asked.length;
  service.answers = [call("voice", {}), call("voice", { give }), say("Listen to them first.")];
  await keeper.getByRole("textbox", { name: "Ask Keeper" }).fill("Give everybody here a voice");
  await keeper.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(keeper).toContainText("Listen to them first.");
  expect(JSON.stringify(service.asked.slice(calls))).toContain("Emma, British English, a woman’s voice");
  const draft = keeper.getByRole("region", { name: /^Draft/ });
  await expect(draft).toContainText("Emma, British English, mixed with Heart, pace 125%");
  await expect(draft).toContainText("Keeper cannot hear voices");
  // Nobody asked to hear anything yet.
  expect(service.spoken).toEqual([]);
  for (const [name, viewport] of Object.entries(sizes)) {
    await page.setViewportSize(viewport);
    await draft.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    if (process.env.PICTURES) await draft.screenshot({ path: `${process.env.PICTURES}/keeper-voices-${name}.png` });
  }

  service.seconds = 20;
  await button(page, "Hear it: Voice of Marta Quill").click();
  await expect.poll(() => service.spoken).toMatchObject([{ voice: "bf_emma+af_heart", input: TRY, speed: 1.25 }]);
  await button(page, "Stop: Voice of Marta Quill").click();
  await expect(button(page, "Hear it: Voice of Marta Quill")).toBeVisible();

  await draft.getByRole("button", { name: "Throw away Voice of the narrator" }).click();
  await draft.getByRole("button", { name: "Keep the rest" }).click();
  await expect(draft.getByRole("button", { name: "Keep the rest" })).toHaveCount(0);
  await keeper.getByRole("button", { name: "Close" }).click();

  service.seconds = 0.2;
  service.spoken.length = 0;
  await button(page, "Read aloud").click();
  await expect.poll(heard).toEqual(["af_heart: Marta looks up.", "bf_emma+af_heart: Boots off,", "af_heart: she says."]);
  expect(said.join("\n")).not.toMatch(/Marta|Boots|emma/i);
});
