import { type Browser, expect, type Page, test } from "@playwright/test";
import { invite, PASSWORD, someone } from "./account/people";
import type {} from "./together/main";

test.use({ baseURL: "http://localhost:8096" });

type Person = { page: Page; email: string; sent: string[]; got: string[] };

/** A browser of its own, with everything that goes in and out of it. */
async function browserOf(browser: Browser): Promise<Omit<Person, "email">> {
  const page = await (await browser.newContext()).newPage();
  const sent: string[] = [];
  const got: string[] = [];
  page.on("request", (request) => sent.push(request.url(), request.postData() ?? ""));
  page.on("response", async (response) => {
    // The request for news stays open.
    if (response.url().includes("/api/") && !response.url().endsWith("/news")) got.push(await response.text().catch(() => ""));
  });
  await load(page);
  return { page, sent, got };
}

async function load(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForFunction(() => "table" in window);
}

async function arrive(browser: Browser): Promise<Person> {
  const email = someone();
  const mine = await browserOf(browser);
  const token = invite("e2e-together-data").split("#")[1]!;
  await mine.page.evaluate((args) => window.table.signUp(...args), [token, email, PASSWORD] as const);
  await mine.page.evaluate(() => window.table.open());
  return { ...mine, email };
}

const texts = ({ page }: Person) => page.evaluate(() => window.table.texts());
const look = ({ page }: Person) => page.evaluate(() => window.table.look());
const say = ({ page }: Person, text: string) => page.evaluate((what) => window.table.say(what), text);
const lastOf = async (person: Person, count = 1) => (await texts(person)).slice(-count);

async function comeIn(host: Person, guest: Person, name: string, since: "from here on" | "from the beginning" = "from here on") {
  const link = await host.page.evaluate((label) => window.table.invite(label), name);
  const code = await guest.page.evaluate((args) => window.table.ask(...args), [link, name] as const);
  expect(await guest.page.evaluate(() => window.table.whereAt())).toBe("waiting");
  await expect.poll(() => host.page.evaluate(() => window.table.knocks())).toEqual([{ name, code }]);
  await host.page.evaluate((args) => window.table.letIn(...args), [name, since] as const);
  expect(await guest.page.evaluate(() => window.table.whereAt())).toBe("in");
  await guest.page.evaluate(() => window.table.sitDown());
  await expect.poll(async () => (await look(host)).people.find((one) => one.name === name)?.here).toBe(true);
  // The host's browser gives them their place a moment later.
  await expect.poll(async () => (await look(guest)).people.length).toBeGreaterThan(0);
}

/** The host with Tom and Una, each with an account and a browser of their own. */
async function sit(browser: Browser) {
  const [host, tom, una] = (await Promise.all([1, 2, 3].map(() => arrive(browser)))) as [Person, Person, Person];
  await host.page.evaluate(() => window.table.openInn("Sam"));
  await expect.poll(async () => (await look(host)).plays).toBe(true);
  await comeIn(host, tom, "Tom");
  return { host, tom, una };
}

test("three people write one story, and the server can read none of it", async ({ browser }) => {
  const { host, tom, una } = await sit(browser);
  await say(host, "Mind the brass step.");
  await expect.poll(() => lastOf(tom)).toEqual(["Sam: Mind the brass step."]);
  await comeIn(host, una, "Una");
  await say(host, "Welcome, Una.");
  await expect.poll(() => lastOf(una)).toEqual(["Sam: Welcome, Una."]);
  await say(tom, "Pull up a chair.");
  await say(una, "Is there soup left?");
  const said = ["Sam: Welcome, Una.", "Tom: Pull up a chair.", "Una: Is there soup left?"];
  for (const person of [host, tom, una]) await expect.poll(() => lastOf(person, 3)).toEqual(said);
  // Portraits come along, drawn anew.
  const portraits = ({ page }: Person) => page.evaluate(() => window.table.portraits());
  await expect.poll(() => portraits(una)).toMatchObject({ Tom: "40 x 60" });
  await expect.poll(() => portraits(host)).toMatchObject({ Tom: "40 x 60", Una: "40 x 60" });
  // Who came later reads nothing from before.
  expect(await texts(una)).toEqual(said);
  expect(await look(una)).toMatchObject({ troubles: [], waiting: undefined });

  const everything = [host, tom, una].flatMap(({ sent, got }) => [...sent, ...got]).join("\n");
  expect(everything).toContain("/api/together/write");
  for (const word of ["brass step", "Pull up a chair", "there soup left", "wears a hat"]) {
    expect(everything).not.toContain(word);
    for (const shift of [0, 1, 2]) {
      const encoded = Buffer.from(" ".repeat(shift) + word).toString("base64").slice(4, -4);
      expect(everything).not.toContain(encoded);
    }
  }
});

test("all three at once end up with one order", async ({ browser }) => {
  const { host, tom, una } = await sit(browser);
  await comeIn(host, una, "Una");
  await Promise.all([say(host, "One."), say(tom, "Two."), say(una, "Three.")]);
  await expect.poll(async () => (await lastOf(host, 3)).toSorted()).toEqual(["Sam: One.", "Tom: Two.", "Una: Three."]);
  const order = await lastOf(host, 3);
  for (const person of [tom, una]) await expect.poll(() => lastOf(person, 3)).toEqual(order);
});

test("whoever was taken out reads nothing more, and the others go on", async ({ browser }) => {
  const { host, tom, una } = await sit(browser);
  await comeIn(host, una, "Una");
  await say(tom, "I hum loudly.");
  await expect.poll(() => lastOf(una)).toEqual(["Tom: I hum loudly."]);
  await host.page.evaluate(() => window.table.takeOut("Tom"));
  await expect.poll(async () => (await look(una)).people.map(({ name }) => name)).toEqual(["Sam"]);
  await say(una, "Finally quiet.");
  await expect.poll(() => lastOf(host)).toEqual(["Una: Finally quiet."]);
  await expect.poll(() => texts(una)).toEqual(["Tom: I hum loudly.", "Una: Finally quiet."]);
  expect(await look(tom)).toMatchObject({ alone: true });
  await expect(say(tom, "Hello?")).rejects.toThrow();
  expect(await tom.page.evaluate(() => window.table.whereAt())).toBe("gone");
});

test("somebody leaves with their words, and a new device reads the rest", async ({ browser }) => {
  const { host, tom, una } = await sit(browser);
  await comeIn(host, una, "Una");
  await say(tom, "Forget me.");
  await say(una, "Never.");
  await expect.poll(() => lastOf(host, 2)).toEqual(["Tom: Forget me.", "Una: Never."]);
  await tom.page.evaluate(() => window.table.leave(true));
  // The host's browser makes the new key by itself.
  await expect.poll(async () => (await look(una)).people.map(({ name }) => name)).toEqual(["Sam"]);
  await say(una, "He is gone.");
  await expect.poll(() => texts(una)).toEqual(["Una: Never.", "Una: He is gone."]);
  await expect.poll(async () => (await look(una)).troubles).toEqual([]);

  await una.page.evaluate(() => window.table.stop());
  const second = { ...(await browserOf(browser)), email: una.email };
  await second.page.evaluate((args) => window.table.signIn(...args), [una.email, PASSWORD, true] as const);
  await second.page.evaluate(() => window.table.open());
  await second.page.evaluate(() => window.table.comeBack());
  expect(await texts(second)).toEqual(["Una: Never.", "Una: He is gone."]);
  expect(await look(second)).toMatchObject({ troubles: [] });
});

test("the others write on while the host is away", async ({ browser }) => {
  const { host, tom, una } = await sit(browser);
  await comeIn(host, una, "Una");
  await host.page.evaluate(() => window.table.stop());
  await expect.poll(async () => (await look(tom)).waiting).toBe("host away");
  await say(tom, "Where did Sam go?");
  await expect.poll(() => lastOf(una)).toEqual(["Tom: Where did Sam go?"]);
  await host.page.evaluate(() => window.table.comeBack());
  await expect.poll(() => lastOf(host)).toEqual(["Tom: Where did Sam go?"]);
  await expect.poll(async () => (await look(tom)).waiting).toBeUndefined();
  await tom.page.evaluate(() => window.table.typing());
  await expect.poll(async () => (await look(host)).people.find(({ name }) => name === "Tom")?.writing).toBe(true);
});

test("what the others wrote can be reported, also with a picture", async ({ browser }) => {
  const { host, tom, una } = await sit(browser);
  await comeIn(host, una, "Una");
  await say(host, "Mind the step.");
  await expect.poll(() => lastOf(una)).toEqual(["Sam: Mind the step."]);
  await say(una, "A rude word.");
  await expect.poll(() => lastOf(host)).toEqual(["Una: A rude word."]);
  await say(tom, "Now now.");
  await host.page.evaluate(() => window.table.sayPicture("Snow falls."));
  await expect.poll(async () => (await texts(tom)).at(-1)).toContain("Snow falls.");
  const all = ["Mind the step.", "A rude word.", "Snow falls. (picture)"];
  const before = tom.sent.length;
  // The server refuses what it did not take, or cannot read.
  expect(await tom.page.evaluate(() => window.table.report())).toEqual(all);
  expect(tom.sent.slice(before).filter((one) => one.endsWith("/api/together/report"))).toHaveLength(3);
});
