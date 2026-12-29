import { expect, test } from "@playwright/test";
import type { Data } from "../src/app/data";
import { button, heading, join, leave, password, PASSWORD, someone } from "./account/people";
import { beside, talk, touch, unfold, wish } from "./chat/line";
import { addService, allow, beginStory, box, newest, play, quiet, said, service, withService, write, YOURS } from "./chat/play";
import { begin, say } from "./chat/service";
import { lines, looks } from "../src/ui/theme";
import { cutOff, expectAccessible, sizes } from "./gallery/checks";

withService();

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

test("a story keeps the usual in mind until the user picks more or less, and says what that costs", async ({ page }) => {
  await play(page);
  await button(page, "Turns and settings").click();
  await unfold(page, "Memory, Ledger and lore");
  const mind = page.getByRole("group", { name: "How much characters keep in mind" });
  await expect(mind.getByRole("radio", { name: "Usual" })).toBeChecked();
  await expect(page.getByText("each reply costs about half as many tokens again")).toBeVisible();
  await mind.getByRole("radio", { name: "Less" }).check();
  await expect(mind.getByRole("radio", { name: "Less" })).toBeChecked();
  await expect(page.getByText("characters forget small things sooner")).toBeVisible();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/mind-less.png` });
  await page.keyboard.press("Escape");
  await button(page, "Turns and settings").click();
  await expect(page.getByText("less kept in mind")).toBeVisible();
  await unfold(page, "Memory, Ledger and lore");
  await mind.getByRole("radio", { name: "More" }).check();
  await expect(mind.getByRole("radio", { name: "More" })).toBeChecked();
  await expect(page.getByText("so less is forgotten")).toBeVisible();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/mind.png` });
  await page.keyboard.press("Escape");
  await button(page, "Turns and settings").click();
  await expect(page.getByText("more kept in mind")).toBeVisible();
  await unfold(page, "Memory, Ledger and lore");
  await mind.getByRole("radio", { name: "Usual" }).check();
  await expect(mind.getByRole("radio", { name: "Usual" })).toBeChecked();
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

test("a story that outgrows the AI says nothing while the Scribe is on, and offers it where it is off", async ({ page }) => {
  await play(page);
  const long = "The snow lies deep on the road over the pass. ".repeat(160);
  const grown = page.getByText("This story has grown long");
  service.answers = Array.from({ length: 6 }, (_, one) => say(`Marta nods, ${one}.`, YOURS));
  for (let at = 0; at < 4; at += 1) {
    await write(page, `Marta, ${at}. ${long}`);
    if (at === 0) await allow(page);
    await expect(newest(page)).toContainText(`Marta nods, ${at}.`);
  }
  await quiet(page);
  // The first message is no longer sent.
  expect(JSON.stringify(service.asked.at(-1)!.messages)).not.toContain("Marta, 0.");
  await expect(grown).toHaveCount(0);

  await button(page, "What is remembered").click();
  const remembers = page.getByRole("switch", { name: "Remember by itself" });
  // Opening the page saves how far it was looked at, and can show the switch as it was for a
  // moment. So what counts is where it ends.
  await remembers.click();
  await expect(remembers).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(grown).toBeVisible();
  await expectAccessible(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/grown-long.png` });
  await button(page, "Switch on").click();
  await expect(grown).toHaveCount(0);
  await button(page, "What is remembered").click();
  await expect(remembers).toBeChecked();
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
      await beginStory(page);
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
