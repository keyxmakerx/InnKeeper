import { expect, test } from "vitest";
import type { PublicStory } from "../../protocol/PublicStory";
import type { Data } from "../data";
import { partsOf } from "./lines";
import { findPrivate, Passages, readMine, withPlayer } from "./private";
import { replaceNames } from "./publish";
import { full, piece } from "./testing";

const story = (text: string) => {
  const character = piece(1, "Wren");
  character.sections = [{ title: "Past", text, reader: "everyone", place: null, shows: null }];
  return partsOf({ body: { character }, kinds: [], books: [] });
};

const open = (content: object) => ({ state: "open", content });
const store = (personas: string[], messages: object[], own: object[] = []) =>
  ({
    list: async (collection: string) =>
      collection === "persona"
        ? personas.map((name) => open({ name }))
        : collection === "chat"
          ? [{ id: "chat", ...open({}) }]
          : collection === "own"
            ? own.map(open)
          : messages.map((one) => open({ from: "narrator", name: "", opening: null, ...one })),
  }) as unknown as Pick<Data, "list">;

const look = async (text: string, personas: string[] = [], messages: object[] = []) =>
  (await findPrivate(await readMine(store(personas, messages)), "sam.fenwick@inn.example", story(text))).map(
    ({ what, words, at }) => [what, words, at],
  );

test("the email and the names of personas are found where they stand", async () => {
  const at = "Wren: Past";
  expect(await look("Write to SAM.FENWICK@inn.example.")).toEqual([
    ["email", "SAM.FENWICK@inn.example", at],
    ["email", "SAM.FENWICK", at],
  ]);
  expect(await look("She waits for robin vale. Vale is late.", ["Robin Vale"])).toEqual([
    ["persona", "robin vale", at],
    ["persona", "Vale", at],
  ]);
  // Whatever signs a name or an address holds.
  for (const odd of ["Jean-Luc", "O'Neil (old)", "a.b+c", "[x]{2}|^$\\/"]) {
    expect(await look(`Ask ${odd} first.`, [odd])).toContainEqual(["persona", odd, at]);
  }
  // A part of another word, or an everyday word, is no name.
  expect(await look("The valet took a rose.", ["Robin Vale", "Rose"])).toEqual([["persona", "rose", at]]);
  expect(await look("Nothing here.", ["Robin Vale", " ", "."])).toEqual([]);
});

test("an older name on a persona's messages is found too", async () => {
  const messages = [{ from: { persona: "p" }, name: "Marlow", text: "Hello." }];
  expect(await look("Marlow owes her a coat.", ["Robin"], messages)).toEqual([
    ["persona", "Marlow", "Wren: Past"],
  ]);
});

test("a passage from a chat is found in full, whatever its marks and case", async () => {
  const said = "I left the key under the third blue stone, by the gate, and ran.";
  const messages = [{ text: `"Listen," she said. "${said}" Then silence.` }];
  const text = "Before: i left the key — under the third blue stone by the gate and ran! After.";
  expect(await look(text, [], messages)).toEqual([
    ["chat", "i left the key — under the third blue stone by the gate and ran", "Wren: Past"],
  ]);
  expect(await look("I left the key under the third stone.", [], messages)).toEqual([]);
});

test("the opening of a chat is what gets published, and is not pointed out", async () => {
  const text = "Come in from the cold and sit by the fire with us.";
  expect(await look(text, [], [{ text, opening: "o" }])).toEqual([]);
  expect(await look(text, [], [{ text }])).toHaveLength(1);
});

test("titles are looked through as well", async () => {
  const story = full();
  if (story.body === "lorebook" || !("scene" in story.body)) throw new Error("no scene");
  const { scene } = story.body;
  scene.sections[0]!.title = "What Robin did";
  scene.openings[0]!.title = "Robin at the door";
  scene.openings[0]!.text = "";
  scene.groups[0]!.name = "Friends of Robin";
  scene.cast[0]!.piece.voice!.openings[0]!.title = "Ask sam.fenwick@inn.example";
  const mine = await readMine(store(["Robin"], []));
  const found = await findPrivate(mine, "sam.fenwick@inn.example", partsOf(story));
  expect(found.filter(({ what }) => what === "persona")).toHaveLength(3);
  expect(found.filter(({ what }) => what === "email")).toHaveLength(2);
  expect(found.some(({ canGive }) => canGive)).toBe(false);
});

/** Every text that someone wrote, as the way to it. */
function* written(at: unknown, path: string[] = []): Iterable<string[]> {
  if (typeof at === "string") {
    const keys = path.join(".");
    if (/(name|title|text|summary|examples|called|instructions|description|point|fact|time|what|line)$/.test(keys)) {
      // The second tie leads to somebody in the item, and takes its name from there.
      if (!keys.endsWith("ties.1.name")) yield path;
    }
    else if (/(stamp\.place|(any|also|tags)\.\d+)$/.test(keys)) yield path;
  } else if (typeof at === "object" && at !== null) {
    for (const [key, inside] of Object.entries(at)) yield* written(inside, [...path, key]);
  }
}

test("a name is found wherever someone can write, and the button is there only where it helps", async () => {
  const mine = await readMine(store(["Zorble"], []));
  const find = (story: PublicStory) => findPrivate(mine, "sam.fenwick@inn.example", partsOf(story));
  let looked = 0;
  for (const path of written(full())) {
    // The made-up words are shared between its pieces.
    const story = JSON.parse(JSON.stringify(full())) as PublicStory;
    const holder = path.slice(0, -1).reduce<any>((inside, step) => inside[step], story);
    holder[path.at(-1)!] = "Ask Zorble";
    const found = await find(story);
    expect(found.length, path.join(".")).toBeGreaterThan(0);
    replaceNames(story, ["Zorble"]);
    const after = await find(story);
    expect(after.length === 0, path.join(".")).toBe(found.some(({ canGive }) => canGive));
    looked += 1;
  }
  expect(looked).toBeGreaterThan(40);
});

test("the name that a persona has in one story only is found too", async () => {
  const own = [
    { what: "persona", now: { piece: { name: "Zorble" } } },
    { what: "character", now: { piece: { name: "Wren" } } },
    { what: "persona", now: { same_as: "x" } },
  ];
  const mine = await readMine(store(["Robin"], [], own));
  expect([...mine.names]).toEqual(["Robin", "Zorble"]);
});

test("it is said if something could not be searched", async () => {
  const missed = async (collection: string) => {
    const whole = store(["Robin"], [{ text: "Hello." }]);
    const list = async (name: string) =>
      name === collection ? [{ id: "x", state: "damaged" }] : whole.list(name as "chat");
    return (await readMine({ list } as unknown as Pick<Data, "list">)).missed;
  };
  for (const one of ["persona", "chat", "own", "message"]) expect(await missed(one)).toBe(true);
  expect(await missed("none")).toBe(false);
});

test("every spelling of a name is found, and only that one gives way", async () => {
  expect((await look("He will ask Will.", ["Will"])).map(([, words]) => words)).toEqual(["will", "Will"]);
  expect(withPlayer("He will ask Will.", "Will")).toBe("He will ask {{user}}.");
});

test("a name gives way to whoever plays, and other words stay", () => {
  expect(withPlayer("Robin saw robin's robins.", "Robin")).toBe("{{user}} saw robin's robins.");
});

test("a text and a chat that repeat themselves take no time", () => {
  const long = "la ".repeat(50_000);
  const found = new Passages([{ at: "x", text: long, prose: true }]).in(long);
  expect(found.length).toBeGreaterThan(0);
});

test("in a tie the player's name gives way only where all of it is theirs", async () => {
  const mine = await readMine(store(["Robin"], []));
  const wren = (name: string): PublicStory => {
    const ties = [{ to: null, name, what: "Robin's sister", line: "Waits for Robin.", reader: "everyone" as const }];
    return { body: { character: { ...piece(1, "Wren"), ties } }, kinds: [], books: [] };
  };
  const after = async (name: string) => {
    const story = wren(name);
    const canGive = (await findPrivate(mine, "sam.fenwick@inn.example", partsOf(story))).map((one) => one.canGive);
    replaceNames(story, ["Robin"]);
    const { ties } = typeof story.body === "object" && "character" in story.body ? story.body.character : {};
    return [canGive, ties?.[0]?.name, ties?.[0]?.what, ties?.[0]?.line];
  };
  expect(await after("Robin")).toEqual([[true, true, true], "{{user}}", "{{user}}'s sister", "Waits for {{user}}."]);
  expect(await after("Robin's aunt")).toEqual([[false, true, true], "Robin's aunt", "{{user}}'s sister", "Waits for {{user}}."]);
});
