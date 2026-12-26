import { readdirSync, readFileSync, statSync } from "node:fs";
import { join as path, resolve } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  agree,
  button,
  fillDetails,
  finish,
  heading,
  inside,
  openSecurity,
  PASSWORD,
  press,
  shownCode,
  signIn,
  totp,
} from "./account/people";
import { begin, call, PretendService, say } from "./chat/service";
import { sizes } from "./gallery/checks";
import { SETUP_CODE } from "./servers";

// The whole app from an empty server on, the way people use it, with nothing put in
// place by a test page. It has a server of its own, whose log and files are read at the end.

const INN = "http://localhost:8100";
const target = resolve(import.meta.dirname, "../../target");
test.use({ actionTimeout: 15_000 });

/** Written by people or by the AI, and never to be read by whoever runs the server.
    Chance does not spell any of these in what is locked. */
const PRIVATE = [
  "Long Ferry", // the story
  "Quillon", // whom Ada plays
  "Tobias Fenn", // a character, and what is written about them
  "patched sailcloth",
  "Mirelle Dask",
  "captain is missing", // the situation
  "leaves without its captain", // the opening
  "who is steering", // the talk
  "ties the rope twice",
  "never sleeps on water",
  "coils the wet rope",
  "steers by a tin compass", // a line that Ada changes in this story only
  "climbs to the lens room",
  "Only the tide answers",
  "oilskin", // the Ledger
  "brass whistle", // memory
  "mended by three aunts", // what the AI wrote again
  "Kelder Jetty", // places on the map
  "Far Lighthouse",
  "waltz on the foredeck", // a secret wish, and its hint
  "fiddle is tuned",
  "Odile Marrow", // whom Keeper drafted
  "salted bread",
  "asks after the rope", // the talk with Keeper
  "Ferry left at dusk", // what whoever joins is told
  "Wendeline", // whom Bo plays
  "counts the lanterns", // what Bo writes
  "third lantern", // what the AI answers both
  "lowest hatch",
  "Night Kiln", // the chat from SillyTavern
  "Corwin Thistle",
  "blue glaze cracked",
  "whose cup it was",
  "potter's sister",
];
/** Told to no AI but the one that writes the hints, and to that one once. */
const WISH = "A waltz on the foredeck";
/** The key of the owner's AI service. */
const KEY = "sk-pretend-five-herons-on-one-roof";

let service: PretendService;
test.beforeAll(async () => void (service = await PretendService.start()));
test.afterAll(() => service.stop());

const dialog = (page: Page, name?: string | RegExp) => page.getByRole("dialog", { name });
const box = (page: Page) => page.getByRole("textbox", { name: /^Your message/ });
const saved = (page: Page) => expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
const nameField = (page: Page) => page.getByRole("textbox", { name: "Name", exact: true });

/** What a page sends to our server, and what it says to the console. */
class Heard {
  readonly sent: { address: string; text: string }[] = [];
  readonly said: string[] = [];

  listen(page: Page): void {
    page.on("console", (message) => this.said.push(message.text()));
    page.on("pageerror", (error) => this.said.push(error.message));
    page.on("request", (request) => {
      if (!request.url().startsWith(INN)) return;
      const body = request.postDataBuffer()?.toString("utf8") ?? "";
      const text = decodeURIComponent(request.url()) + JSON.stringify(request.headers()) + body;
      this.sent.push({ address: new URL(request.url()).pathname, text });
    });
    page.on("websocket", (socket) =>
      socket.on("framesent", ({ payload }) => this.sent.push({ address: "socket", text: payload.toString() })),
    );
  }
}
const heard = new Heard();

async function device(browser: Browser, viewport?: { width: number; height: number }): Promise<Page> {
  const context = await browser.newContext({
    ...(viewport && { viewport, hasTouch: true, isMobile: true }),
    baseURL: INN,
    reducedMotion: "reduce",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  heard.listen(page);
  return page;
}

/** Makes the account, and gives back its recovery code. */
async function joinWith(page: Page, link: string, email: string): Promise<string> {
  await page.goto(link);
  await agree(page);
  await fillDetails(page, email);
  const code = await shownCode(page);
  await finish(page);
  await inside(page);
  return code;
}

const filesIn = (folder: string): string[] =>
  readdirSync(folder).flatMap((name) => {
    const file = path(folder, name);
    return statSync(file).isDirectory() ? filesIn(file) : [file];
  });

/** The words as they stand in a file: plain, or somewhere inside of Base64, which looks
    different at each of three places. A letter of it holds six bits, and only those count
    that the words decide alone. For seven letters these are eight at least, so chance does
    not spell them. */
const codings = (words: string): Buffer[] => {
  const { length } = Buffer.from(words);
  const inside = [0, 1, 2].flatMap((at) => {
    const whole = Buffer.concat([Buffer.alloc(at), Buffer.from(words)]).toString("base64");
    const code = whole.slice(Math.ceil((at * 8) / 6), Math.floor(((at + length) * 8) / 6));
    return [code, code.replaceAll("+", "-").replaceAll("/", "_")];
  });
  return [Buffer.from(words), Buffer.from(words, "utf16le"), ...inside.map((code) => Buffer.from(code))];
};
const wanted = (all: string[]) => all.map((words) => ({ words, codings: codings(words) }));
const privately = wanted(PRIVATE);

/** The first of the words that is in there. */
const found = (bytes: Buffer, all = privately): string | undefined =>
  all.find(({ codings }) => codings.some((code) => bytes.includes(code)))?.words;

test("the search for private words finds them", () => {
  for (const words of PRIVATE) {
    expect(Math.min(...codings(words).map(({ length }) => length))).toBeGreaterThanOrEqual(7);
    for (const before of ["", "a", "ab", "abc"]) {
      const text = Buffer.from(`${before}${words}. And so on.`);
      expect(found(text)).toBeDefined();
      for (const coding of ["base64", "base64url"] as const) {
        expect(found(Buffer.from(text.toString(coding)))).toBeDefined();
      }
    }
  }
});

test("from an empty server to a second device, and whoever runs it reads nothing", async ({ browser }, info) => {
  test.setTimeout(process.env.CI ? 600_000 : 240_000);
  const keeper = await device(browser);
  const ada = await device(browser);
  const bo = await device(browser);
  const links: string[] = [];
  const codes: string[] = [];

  await test.step("the owner sets the inn up and offers an AI", async () => {
    await keeper.goto(INN);
    await keeper.getByLabel("Setup code").fill(SETUP_CODE);
    await button(keeper, "Begin").click();
    await agree(keeper, "Next");
    await keeper.getByLabel("Email").fill("keeper@desk.example");
    await keeper.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await button(keeper, "Next").click();
    const secret = await keeper.locator("form code").innerText();
    await keeper.getByLabel("Code", { exact: true }).fill(totp(secret));
    await button(keeper, "Make the account").click();
    await keeper.getByRole("link", { name: "Invite yourself and others" }).click();
    for (const _ of ["Ada", "Bo"]) {
      await button(keeper, "Invite someone").click();
      await button(keeper, "Make a link").click();
      links.push(await dialog(keeper).locator("code").innerText());
      await button(keeper, "Done").click();
    }
    await keeper.getByRole("link", { name: "AI services" }).click();
    await button(keeper, "Add a service").click();
    const adding = dialog(keeper, "Add an AI service");
    await adding.getByLabel("Name", { exact: true }).fill("The Attic");
    await adding.getByLabel("Address").fill(`${service.address}/v1`);
    await adding.getByLabel("Key", { exact: true }).fill(KEY);
    await adding.getByRole("button", { name: "Add", exact: true }).click();
    await dialog(keeper, "Models on The Attic").getByRole("button", { name: "Choose small-lantern" }).click();
    const offer = dialog(keeper, "Offer this model");
    await offer.getByLabel("Name people see").fill("Storyteller");
    await offer.getByRole("button", { name: "Offer it" }).click();
    await expect(keeper.getByRole("list", { name: "Models on The Attic" })).toContainText("In use");
    await button(keeper, "Add a model from The Attic").click();
    await button(keeper, "Type a name instead").click();
    const second = keeper.getByRole("dialog");
    await second.getByLabel("Name people see").fill("Reader");
    await second.getByLabel("Name at the service").fill("small-voice");
    await second.getByLabel("What it does").selectOption("speech");
    await second.getByRole("button", { name: "Offer it" }).click();
    await expect(keeper.getByRole("list", { name: "Models on The Attic" })).toContainText("Reader");
  });

  await test.step("two people join with their links", async () => {
    codes.push(await joinWith(ada, links[0]!, "ada@inn.example"));
    codes.push(await joinWith(bo, links[1]!, "bo@inn.example"));
  });

  await test.step("Ada writes a story of her own", async () => {
    await ada.getByRole("link", { name: "Write my own" }).click();
    await ada.getByLabel("What it is called").fill("The Long Ferry");
    await button(ada, "Add a persona").click();
    await dialog(ada, "Add a persona").getByLabel("Name").fill("Quillon");
    await button(ada, "Add").click();
    await button(ada, "Set it up first").click();
    for (const [name, about] of [
      ["Mirelle Dask", "She never sleeps on water."],
      ["Tobias Fenn", "Wears patched sailcloth and says little."],
    ] as const) {
      await button(ada, "New character").click();
      await nameField(ada).fill(name);
      const section = ada.getByRole("list", { name: "Sections" }).first().getByRole("textbox", { name: /, text$/ });
      await section.first().fill(about);
      await button(ada, "Done").click();
    }
    const situation = ada.locator('[data-part="situation"]');
    await situation.getByRole("button", { name: "Add a section" }).click();
    await situation.getByRole("textbox", { name: /, text$/ }).fill("The captain is missing.");
    await button(ada, "Add a way in").click();
    await ada.getByRole("textbox", { name: "How it begins" }).fill("The ferry leaves without its captain.");
    await button(ada, "Done").click();
    await saved(ada);
  });

  await test.step("Ada has hints written for a secret wish", async () => {
    const story = ada.url();
    await ada.goto("/#/collection");
    await ada.getByRole("radio", { name: "You play", exact: true }).check();
    await ada.getByRole("main").getByRole("button", { name: /^Quillon/ }).click();
    await ada.getByRole("link", { name: "Change", exact: true }).click();
    await ada.getByRole("link", { name: "Open the page" }).click();
    await button(ada, "Add a wish").click();
    await ada.getByRole("textbox", { name: "What do you wish for?", exact: true }).fill(WISH);
    await button(ada, "Have hints written").click();
    service.answers = [say("1. Somewhere a fiddle is tuned.\n2. The deck is swept.\n3. Somebody holds out a hand.")];
    await button(ada, "Let it read the wish").click();
    await expect(ada.getByRole("button", { name: new RegExp(`^${WISH}`) })).toContainText("3 hints, covered");
    await saved(ada);
    await ada.goto(story);
  });

  await test.step("the assistant writes a section again, and Ada keeps it", async () => {
    await ada.locator("button[data-row]").filter({ hasText: "Tobias Fenn" }).first().click();
    const section = ada.getByRole("list", { name: "Sections" }).first().getByRole("region").first();
    await section.getByRole("button", { name: "Adjust with AI" }).click();
    service.answers = [say("Wears patched sailcloth, mended by three aunts.")];
    await section.getByRole("button", { name: "Shorter" }).click();
    await button(ada, "Let it read").click();
    await section.getByRole("group", { name: /^New wording/ }).getByRole("button", { name: "Keep" }).click();
    await expect(section.getByRole("textbox", { name: /, text$/ })).toHaveValue(/three aunts/);
    await button(ada, "Done").click();
    await saved(ada);
  });

  await test.step("Ada draws a map with a place of her own", async () => {
    await ada.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
    await expect(ada.getByText("As Quillon knows it")).toBeVisible();
    await expect(heading(ada, "The Long Ferry")).toBeVisible();
    await button(ada, "Change the map").click();
    await button(ada, "Add").click();
    await button(ada, "Place").click();
    await ada.getByRole("group", { name: "New place", exact: true }).getByRole("button", { name: "Name" }).click();
    await nameField(ada).fill("Kelder Jetty");
    await ada.keyboard.press("Enter");
    await expect(ada.locator("[data-mark]").filter({ hasText: "Kelder Jetty" })).toBeVisible();
    await button(ada, "Add").click();
    await button(ada, "Place").click();
    await ada.getByRole("group", { name: "New place", exact: true }).getByRole("button", { name: "Name" }).click();
    await nameField(ada).fill("Far Lighthouse");
    await ada.keyboard.press("Enter");
    await expect(ada.locator("[data-mark]").filter({ hasText: "Far Lighthouse" })).toBeVisible();
    await button(ada, "Done").click();
    await ada.goBack();
    await saved(ada);
  });

  await test.step("Keeper reads the story once Ada lets it, and drafts somebody for it", async () => {
    await button(ada, "Ask Keeper").click();
    const keeper = dialog(ada, "Keeper");
    const ask = async (words: string) => {
      await keeper.getByRole("textbox", { name: "Ask Keeper" }).fill(words);
      await keeper.getByRole("button", { name: "Ask", exact: true }).click();
    };
    const odile = {
      kind: "character",
      name: "Odile Marrow",
      line: "Brings salted bread aboard.",
      sections: [{ title: "Appearance", text: "Flour on a grey coat." }],
    };
    service.answers = [call("read", { ref: "story-1" }), call("draft", odile), say("She asks after the rope.")];
    await ask("Who else could be aboard?");
    const draft = keeper.getByRole("region", { name: "Draft: Odile Marrow" });
    await expect(draft).toBeVisible();
    await expect(keeper).toContainText("She asks after the rope.");
    // It has read a story, so she decides about each part by itself.
    for (const part of ["Name", "In one line", "Appearance"]) await button(ada, `Keep ${part}`).click();
    await draft.getByRole("button", { name: /^Put into/ }).click();
    await expect(ada.locator('[data-part="people"]')).toContainText("Odile Marrow");
    await keeper.getByRole("button", { name: "Close" }).click();
    await saved(ada);
  });

  await test.step("two characters answer, and the Ledger and memory take note", async () => {
    await ada.getByRole("link", { name: "Start the story" }).click();
    await button(ada, "Begin like this").click();
    await expect(ada.getByText("The ferry leaves without its captain.")).toBeVisible();
    service.answers = [
      say("Tobias ties the rope twice. “Nobody.”\n[Now: Day 1, dusk | Kelder Jetty]\n[Next: Mirelle Dask]"),
      say("“Then I will,” says Mirelle, who never sleeps on water.\n[Next: Quillon]"),
    ];
    service.forms = [{ "Tobias Fenn": { wears: ["oilskin (soaked)"], heading: "Far Lighthouse" } }];
    await box(ada).fill("Tobias, who is steering?");
    await button(ada, "Send").click();
    await expect(ada.getByText("Tobias ties the rope twice.")).toBeVisible();
    await expect(ada.getByText("“Then I will,”")).toBeVisible();
    await expect(button(ada, "Stop")).toHaveCount(0);
    expect(JSON.stringify(service.asked.at(-1)!.messages)).toContain("who is steering");

    // An AI on somebody's own computer reads the story only after 20 quiet seconds.
    await expect(ada.getByText("Tobias Fenn leaves for Far Lighthouse.")).toBeVisible({ timeout: 45_000 });
    await button(ada, "Ledger").click();
    const ledger = dialog(ada, "Ledger");
    await ledger.getByRole("button", { name: /^Tobias Fenn/ }).click();
    await expect(ledger.getByRole("button", { name: /oilskin/ }).first()).toBeVisible();
    await ada.keyboard.press("Escape");
    service.finds = [
      [{ title: "The whistle", kind: "item", text: "Tobias keeps a brass whistle.", about: ["Tobias Fenn"], known_by: ["everyone"], messages: [2] }],
    ];
    await button(ada, "What is remembered").click();
    await button(ada, "Remember now").click();
    await expect(dialog(ada, "What is remembered").getByText(/brass whistle|The whistle/).first()).toBeVisible();
    await ada.keyboard.press("Escape");
  });

  await test.step("the map shows Tobias where the story is", async () => {
    await button(ada, "Turns and settings").click();
    await ada.getByRole("link", { name: "Map", exact: true }).click();
    const asList = async () => {
      await button(ada, "Settings of the map").click();
      await ada.getByRole("radio", { name: "List", exact: true }).check();
      await ada.keyboard.press("Escape");
    };
    await asList();
    const place = (name: string) => ada.getByRole("listitem").filter({ has: ada.getByRole("heading", { name }) });
    await expect(place("Kelder Jetty")).toContainText("Tobias Fenn");
    const map = ada.url();

    // He said where he is heading, and once the story goes on without him he walks there.
    const story = map.replace(/\/map$/, "");
    await ada.goto(story);
    service.answers = [say("Mirelle coils the wet rope.\n[Next: Quillon]")];
    await box(ada).fill("Quillon watches the lamp go.");
    await button(ada, "Send").click();
    await expect(ada.getByText("Mirelle coils the wet rope.")).toBeVisible();
    await expect(button(ada, "Stop")).toHaveCount(0);
    await ada.goto(map);
    await asList();
    // On a small map two messages are enough. Quillon did not see him arrive.
    await expect(place("Far Lighthouse")).toContainText(/Tobias Fenn\s*Said to be here/);
    await expect(place("Kelder Jetty")).not.toContainText("Tobias");
    // Back in the scene for what follows. Whoever is away is folded in.
    await ada.goto(`${story}/write`);
    await ada.getByRole("button", { name: /^Elsewhere/ }).click();
    await ada.locator("button[data-row]").filter({ hasText: "Tobias Fenn" }).first().click();
    await ada.getByRole("radio", { name: "In the scene", exact: true }).check();
    await button(ada, "Done").click();
    await saved(ada);
    await ada.goto(story);
  });

  await test.step("Ada has a reply read aloud", async () => {
    expect(service.spoken).toEqual([]);
    await button(ada, "Read aloud").click();
    // Ada has already let the service that also has this voice read the story.
    await expect.poll(() => service.spoken.map(({ input }) => input).join(" ")).toContain("Mirelle coils the wet rope.");
    await expect(button(ada, "Read aloud")).toBeVisible();
  });

  await test.step("Ada changes a line that counts only in this story", async () => {
    const story = ada.url();
    const text = ada.getByRole("list", { name: "Sections" }).first().getByRole("textbox", { name: /, text$/ }).first();
    await ada.goto(`${story}/write`);
    await ada.locator("button[data-row]").filter({ hasText: "Mirelle Dask" }).first().click();
    await expect(ada.getByText("Changes here count only in this story.")).toBeVisible();
    await expect(button(ada, "Back to the original")).toHaveCount(0);
    await text.fill("She steers by a tin compass.");
    await saved(ada);
    await expect(button(ada, "Back to the original")).toBeVisible();
    // In the collection she is as she was.
    await ada.goto("/#/collection");
    await ada.getByRole("list", { name: "Characters" }).getByRole("button", { name: "Mirelle Dask" }).click();
    await ada.getByRole("link", { name: "Change", exact: true }).click();
    await expect(text).toHaveValue("She never sleeps on water.");
    await ada.goto(story);
  });

  await test.step("the group splits up, and whoever stays behind does not know what the others do", async () => {
    const here = (name: string) => button(ada, `Place: ${name}`);
    const all = () => service.asked.at(-1)!.messages.map(({ content }) => content).join("\n");
    service.answers = [say("Mirelle climbs to the lens room.\n[Now: Day 1, night | Far Lighthouse]\n[Next: Quillon]")];
    await box(ada).fill("After you, Mirelle.");
    await button(ada, "Send").click();
    await expect(ada.getByText(/^You are at Far Lighthouse now/)).toBeVisible();
    // She is told what counts in this story, not what stands in the collection.
    expect(all()).toContain("She steers by a tin compass.");
    expect(all()).not.toContain("She never sleeps on water.");
    await button(ada, "Stay at Kelder Jetty").click();
    const who = dialog(ada, "Who stays behind?");
    for (const name of ["Quillon", "Odile Marrow"]) await who.getByRole("switch", { name }).check();
    await who.getByRole("button", { name: "Leave them" }).click();
    await expect(ada.getByText(/Quillon wasn’t there/)).toBeVisible();
    await expect(ada.getByText("Mirelle climbs to the lens room.")).toHaveCount(0);
    await expect(here("Kelder Jetty")).toBeVisible();

    service.answers = [say("Only the tide answers.\n[Next: Odile Marrow]"), say("Odile shakes her head.\n[Next: Quillon]")];
    await box(ada).fill("Odile, is anybody else down here?");
    await button(ada, "Send").click();
    await expect(ada.getByText("Only the tide answers.")).toBeVisible();
    await expect(ada.getByText("Odile shakes her head.")).toBeVisible();
    await expect(button(ada, "Stop")).toHaveCount(0);
    // Only the narrator may know what no persona was there for.
    expect(all()).toContain("[Write Odile Marrow's next");
    expect(all()).toContain("is anybody else down here?");
    expect(all()).not.toContain("lens room");

    // He goes after them, and they are together again.
    await here("Kelder Jetty").click();
    await dialog(ada, "Here").getByRole("button", { name: /^Far Lighthouse/ }).click();
    // The narrator says where they are now, and then one of them answers.
    service.answers = [
      say("Mirelle holds the door for him.\n[Next: Quillon]"),
      say("Mirelle points up the stairs.\n[Next: Quillon]"),
    ];
    await button(ada, "Send").click();
    await expect(ada.getByText("Mirelle holds the door for him.")).toBeVisible();
    await expect(ada.getByText("Mirelle points up the stairs.")).toBeVisible();
    await expect(here("Far Lighthouse")).toBeVisible();
    await expect(button(ada, "Stop")).toHaveCount(0);
  });

  await test.step("Ada shares the story with Bo, who opens and keeps it", async () => {
    await ada.goto("/#/");
    await ada.getByRole("main").getByRole("link", { name: /The Long Ferry/ }).click();
    await ada.goto(`${ada.url()}/write`);
    await button(ada, "Share privately").click();
    await ada.getByRole("radio", { name: "No", exact: true }).check();
    await button(ada, "See what they get").click();
    const read = button(ada, "I have read it, nothing private is in it");
    await expect(heading(ada, "This is what they get")).toBeVisible();
    for (let left = await read.count(); left > 0; left--) {
      await read.first().click();
      // Each is saved before it goes.
      await expect(read).toHaveCount(left - 1);
    }
    await button(ada, "Make the link").click();
    await button(ada, "Copy link").click();
    await expect(button(ada, "Copied")).toBeVisible();
    await bo.goto(await ada.evaluate(() => navigator.clipboard.readText()));
    await button(bo, "Open it").click();
    await button(bo, "Show it").click();
    await expect(heading(bo, "The Long Ferry")).toBeVisible();
    await button(bo, "Add a persona").click();
    await dialog(bo, "Add a persona").getByLabel("Name").fill("Bo");
    await button(bo, "Add").click();
    await button(bo, "Keep it").click();
    await expect(bo.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("The Long Ferry");
    await expect(bo.locator('[data-part="people"]')).toContainText("Mirelle Dask");
  });

  await test.step("Ada publishes a character, and Bo copies it", async () => {
    await ada.goto("/#/collection/new");
    await button(ada, "Write it all myself").click();
    await nameField(ada).fill("Juniper Ashlock");
    await ada.getByRole("list", { name: "Sections" }).first().getByRole("textbox", { name: /, text$/ }).first().fill("Sells maps of places that moved.");
    await saved(ada);
    await ada.goto("/#/library/publish");
    await ada.getByRole("radio", { name: "Characters" }).check();
    await ada.getByRole("list", { name: "What you have" }).getByRole("button", { name: "Juniper Ashlock" }).click();
    await ada.getByRole("textbox", { name: "Pen name" }).fill("Harbour Light");
    await button(ada, "Make this name").click();
    await ada.getByRole("radio", { name: "SFW" }).first().check();
    await button(ada, "Look it over").click();
    await expect(ada.getByText(/^Nothing of yours was found/)).toBeVisible();
    await ada.getByRole("checkbox", { name: "I have looked through it" }).check();
    await button(ada, "Publish").click();
    await expect(heading(ada, "It is on the shelf")).toBeVisible();
    await bo.goto("/#/library");
    await bo.getByRole("combobox", { name: "Kind" }).selectOption("People");
    await bo.getByRole("searchbox").fill("Juniper");
    await bo.getByRole("link", { name: "Juniper Ashlock" }).click();
    await button(bo, "Keep for later").click();
    await expect(bo.getByText("It is in your collection")).toBeVisible();
  });

  await test.step("Ada finds words again, in all stories and in one", async () => {
    await ada.goto("/#/");
    await ada.getByRole("searchbox", { name: "Search in all stories" }).fill("rope twice");
    await expect(ada.getByRole("main").locator("mark").first()).toHaveText("rope");
    await ada.getByRole("searchbox", { name: "Search in all stories" }).fill("");
    await ada.getByRole("main").getByRole("link", { name: /The Long Ferry/ }).click();
    await button(ada, "Turns and settings").click();
    await button(ada, "Search this story").click();
    const search = dialog(ada, "Search this story");
    await search.getByRole("searchbox").fill("who is steering");
    await search.getByRole("button", { name: /who is steering/ }).click();
    await expect(search).toBeHidden();
    await expect(ada.getByText("Tobias, who is steering?")).toBeInViewport();
  });

  await test.step("Bo plays along in Ada's story, and gets nothing from before", async () => {
    await button(ada, "Turns and settings").click();
    await ada.getByRole("link", { name: "Play it with others" }).click();
    await ada.getByLabel("What the others call you").fill("Ada");
    await ada.getByRole("radio", { name: "No", exact: true }).check();
    await ada.getByLabel("What happened so far").fill("The Ferry left at dusk.");
    await ada.getByLabel("Who is it for?").fill("Bo");
    await button(ada, "Make a link").click();
    await button(ada, "Copy link").last().click();
    await bo.goto(await ada.evaluate(() => navigator.clipboard.readText()));
    await button(bo, "Add a persona").click();
    await dialog(bo, "Add a persona").getByLabel("Name").fill("Wendeline");
    await button(bo, "Add").click();
    await expect(dialog(bo, "Add a persona")).toHaveCount(0);
    await bo.getByLabel("What the others call you").fill("Bo");
    await bo.getByLabel(/may read what I write here/).check();
    await button(bo, "Ask to join").click();
    const code = await bo.getByText(/^Code: /).textContent();
    const door = ada.getByRole("region", { name: "Bo asks to join" });
    await expect(door).toContainText(code!, { timeout: 15_000 });
    await door.getByLabel("They told me the same code").check();
    await door.getByRole("button", { name: "Let them in" }).click();
    await expect(ada.getByRole("list", { name: "Who plays" }).getByRole("listitem").filter({ hasText: "Bo" })).toBeVisible({ timeout: 15_000 });
    await ada.getByRole("link", { name: "The Long Ferry" }).click();
    await expect(box(ada)).toBeVisible();
    await bo.getByRole("link", { name: "Play", exact: true }).click({ timeout: 25_000 });
    await expect(box(bo)).toBeVisible({ timeout: 15_000 });
    await expect(bo.getByText("The Ferry left at dusk.").first()).toBeVisible();
    await expect(bo.getByText("who is steering")).toHaveCount(0);

    // Ada's AI answers what Bo writes, and both read it.
    service.answers = [say("Mirelle lights the third lantern.\n[Next: Quillon]")];
    await box(bo).fill("Wendeline counts the lanterns.");
    await button(bo, "Send").click();
    for (const page of [ada, bo]) {
      await expect(page.getByText("lights the third lantern").first()).toBeVisible({ timeout: 25_000 });
      await button(page, "Read back").click();
      await expect(page.getByText("Wendeline counts the lanterns.")).toBeVisible();
    }
  });

  await test.step("the story ends for both, and Bo keeps a copy", async () => {
    await button(ada, "Turns and settings").click();
    await ada.getByRole("link", { name: "Play it with others" }).click();
    await button(ada, "End it for everyone").click();
    await button(ada, "End it").click();
    await expect(ada.getByText("Ended. The story is yours alone.")).toBeVisible();
    await bo.getByRole("link", { name: "Keep a copy" }).click({ timeout: 20_000 });
    await button(bo, "Keep a copy").click();
    await bo.getByRole("link", { name: "Open my copy" }).click({ timeout: 20_000 });
    await expect(bo.getByText("lights the third lantern").first()).toBeVisible();
    await expect(bo.getByText("who is steering")).toHaveCount(0);
  });

  await test.step("Ada stops a reply, and has it finished", async () => {
    await ada.getByRole("link", { name: "The Long Ferry" }).click();
    service.answers = [begin("Tobias hangs up his lantern and opens the")];
    await box(ada).fill("Is anybody below?");
    await button(ada, "Send").click();
    await expect(ada.getByText("Tobias hangs up his lantern and opens the")).toBeVisible();
    await button(ada, "Stop").click();
    service.answers = [say("lowest hatch.\n[Next: Quillon]")];
    await button(ada, "Finish this reply").click();
    await expect(ada.getByText("Tobias hangs up his lantern and opens the lowest hatch.")).toBeVisible();
    await expect(button(ada, "Stop")).toHaveCount(0);
  });

  await test.step("Ada brings in a chat from SillyTavern, and it goes on here", async () => {
    await ada.goto("/#/");
    await ada.getByRole("main").getByRole("link", { name: "Bring in a chat from SillyTavern" }).click();
    const lines = [
      { chat_metadata: {}, user_name: "unused", character_name: "unused" },
      { name: "Corwin Thistle", is_user: false, mes: "The blue glaze cracked again." },
      { name: "Quillon", is_user: true, mes: "Ask whose cup it was." },
    ];
    const buffer = Buffer.from(lines.map((line) => JSON.stringify(line)).join("\n"));
    await ada.locator("input[type=file]").setInputFiles({ name: "Night Kiln.jsonl", mimeType: "", buffer });
    await expect(ada.getByText("2 messages", { exact: true })).toBeVisible();
    await ada.getByLabel("Name of the story").fill("The Night Kiln");
    await button(ada, "Make it a story").click();
    service.answers = [say("“It was the potter's sister's,” says Corwin.")];
    await box(ada).fill("Well?");
    await button(ada, "Send").click();
    // No AI has read the old chat until she says so.
    await expect(button(ada, "Allow for this story")).toBeVisible();
    expect(JSON.stringify([service.asked, service.read, service.remembering])).not.toContain("blue glaze");
    await button(ada, "Allow for this story").click();
    await expect(ada.getByText("“It was the potter's sister's,”")).toBeVisible();
    await expect(button(ada, "Stop")).toHaveCount(0);
    expect(JSON.stringify(service.asked.at(-1)!.messages)).toContain("The blue glaze cracked again.");
  });

  const copy = info.outputPath("ada.innkeeper");
  await test.step("Ada saves everything to a file", async () => {
    await openSecurity(ada);
    await press(ada, "Save everything to a file");
    await button(ada, "Save a copy").click();
    await ada.getByLabel("Your password now", { exact: true }).fill(PASSWORD);
    await button(ada, "Put my copy together").click();
    await expect(ada.getByText("Your copy is ready.")).toBeVisible();
    const waiting = ada.waitForEvent("download");
    await ada.getByRole("link", { name: "Save the file" }).click();
    await (await waiting).saveAs(copy);
    expect(found(readFileSync(copy))).toBeUndefined();
  });

  await test.step("everything is there on Ada's second device", async () => {
    const phone = await device(browser, sizes.phone);
    await signIn(phone, "ada@inn.example");
    await phone.getByRole("main").getByRole("link", { name: /The Long Ferry/ }).click();
    await expect(phone.getByText("Tobias hangs up his lantern and opens the lowest hatch.")).toBeVisible();
    await button(phone, "Read back").click();
    await expect(phone.getByText("“Then I will,”")).toBeVisible();
    await expect(phone.getByText("Tobias, who is steering?")).toBeVisible();
    await button(phone, "Ledger").click();
    await dialog(phone, "Ledger").getByRole("button", { name: /^Tobias Fenn/ }).click();
    await expect(dialog(phone, "Ledger").getByRole("button", { name: /oilskin/ }).first()).toBeVisible();
    await phone.keyboard.press("Escape");
    await button(phone, "What is remembered").click();
    await expect(dialog(phone, "What is remembered").getByText(/brass whistle|The whistle/).first()).toBeVisible();
    await phone.goto("/#/");
    await phone.getByRole("main").getByRole("link", { name: /The Long Ferry/ }).click();
    await phone.goto(`${phone.url()}/write`);
    await expect(phone.locator('[data-part="people"]')).toContainText("Odile Marrow");
    await phone.locator("button[data-row]").filter({ hasText: "Mirelle Dask" }).first().click();
    const about = phone.getByRole("list", { name: "Sections" }).first().getByRole("textbox", { name: /, text$/ });
    await expect(about.first()).toHaveValue("She steers by a tin compass.");
    await button(phone, "Done").click();
    await phone.locator('[data-part="world"]').getByRole("link", { name: "Map" }).click();
    await expect(phone.locator("[data-mark]").filter({ hasText: "Kelder Jetty" })).toBeVisible();
    await phone.goto("/#/");
    await phone.getByRole("main").getByRole("link", { name: /The Night Kiln/ }).click();
    await expect(phone.getByText("“It was the potter's sister's,”")).toBeVisible();
    await phone.goto("/#/collection");
    await expect(
      phone.getByRole("list", { name: "Characters" }).getByRole("button", { name: "Juniper Ashlock" }),
    ).toBeVisible();
  });

  await test.step("nothing of it can be read by whoever runs the server", async () => {
    // What is asked of the owner's AI passes through the server. It must, and nothing else may.
    const told = heard.sent.filter(({ text }) => found(Buffer.from(text)));
    expect([...new Set(told.map(({ address }) => address))]).toEqual(["/api/relay/chat", "/api/relay/speak"]);
    expect(heard.sent.some(({ address }) => address.startsWith("/api/records"))).toBe(true);
    expect(found(Buffer.from(heard.said.join("\n")))).toBeUndefined();

    // The wish went out once, to have its hints written. No AI that writes the story got it.
    const { asked, read, remembering, questions } = service;
    const all = [...asked, ...read, ...remembering, ...questions].map((one) => JSON.stringify(one));
    expect(all.filter((one) => /waltz/i.test(one))).toHaveLength(1);

    const files = filesIn(path(target, "e2e-whole-data"));
    expect(files.some((file) => file.endsWith("innkeeper.db"))).toBe(true);
    // The search works: what was published can be read there.
    expect(files.some((file) => readFileSync(file).includes("Sells maps of places"))).toBe(true);
    // Nor what opens it, or the owner's own key.
    expect(codes.every((code) => code.length > 20)).toBe(true);
    const secrets = wanted([PASSWORD, KEY, ...codes.flatMap((code) => [code, code.replaceAll("-", "")])]);
    for (const file of files) {
      expect(found(readFileSync(file)), file).toBeUndefined();
      expect(found(readFileSync(file), secrets) !== undefined, `a secret in ${file}`).toBe(false);
    }
    const log = readFileSync(path(target, "e2e-whole.log"));
    expect(log.toString()).toContain("/api/records");
    expect(found(log)).toBeUndefined();
    expect(found(log, secrets) !== undefined, "a secret in the log").toBe(false);
  });
});
