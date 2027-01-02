// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { newPiece, openScene } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import type { Piece } from "../../protocol/Piece";
import { newPersona } from "../characters/personas";
import { LIVES_HERE, newTie } from "../characters/ties";
import { emptyBook } from "../characters/records";
import { besideCast } from "../chat/begin";
import { Story } from "../chat/story.svelte";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import { type Company, gapsOf, inOrder, type Missing, onlyMissing, saidOf, saidOfAll, tieGapsOf } from "./missing";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, modelsOf, person, section, Store } from "./testing";

loadVault();

let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
});
afterEach(() => {
  talk?.close();
  ai.stop();
});

const LONG = "Mends nets on the quay and talks to the gulls. ".repeat(14);
const parts = (piece: Piece) => gapsOf(piece).map(({ part }) => part);
/** A sister and a home. */
const TIES = [newTie(null, "Ada", { what: "sister" }), newTie(null, "Rope Lane", { what: LIVES_HERE })];
/** Somebody with everything but these. */
const tim = (part: Partial<Piece> = {}): Piece => {
  const one = person("Tim", { ties: TIES, summary: "Sells eels on the quay.", age: 40, sections: [section("Profile", "Tim sells eels and hates mornings."), section("Personality", "Gruff and kind."), section("Appearance", ""), section("Background", "Born on a barge."), section("Way of talking", "Short words.")], ...part });
  return part.voice === undefined ? { ...one, voice: { ...one.voice!, examples: 'Tim: "Eels."' } } : one;
};

function begin(people: Piece[], open: "scene" | Piece = "scene", home = true) {
  for (const one of people) store.put(one.kind && "voice" in one && one.voice ? "character" : "persona", one);
  const scene = { ...openScene({ id: crypto.randomUUID(), name: "The Quay", narrator: besideCast() }), cast: people.map(({ id }) => ({ piece: id, importance: null, group: null })) };
  if (home) store.put("scene", scene);
  screen = { name: "change", thing: open === "scene" ? scene.id : open.id };
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => screen, onsignedout: () => {} });
}
const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
/** The same people in an open story, some of them changed there. */
async function beginStory(people: Piece[], readers: object[], change: Record<string, Partial<Piece>> = {}) {
  for (const one of people) store.put("character", one);
  const robin = newPersona("Robin", "Wet boots.");
  store.put("persona", robin);
  const chat = openRoleplay(JSON.stringify({
    id: crypto.randomUUID(), name: "The Harbour", personas: [{ id: robin.id, kind: "persona" }], playing: robin.id,
    narrator: { style: "voices_everyone" }, seed: 1, readers, cast: people.map(({ id }) => ({ piece: id, place: "stage" })),
  }));
  store.put("chat", chat);
  const story = new Story(store.data, chat.id);
  await story.open();
  for (const { id, name } of people) if (change[name]) await story.changeHere(id, (now) => ({ ...now, ...change[name] }));
  story.close();
  screen = { name: "write", story: chat.id };
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => screen, onsignedout: () => {} });
}
const saved = async ({ id }: Piece) => ((await store.get(id)) as { content: Piece }).content;
const names = (all: readonly Missing[]) => all.map(({ name }) => name);

test("whoever lacks the same is said together", () => {
  const one = (name: string, part: "clothes" | "age"): Missing => ({ id: name, name, gaps: [{ part, title: "" }], isBare: false });
  expect(saidOfAll([one("Robin", "clothes"), one("Osric", "age"), one("Pim", "clothes")])).toBe("Robin and Pim have no clothes in the Ledger yet. Osric has no age yet.");
});

test("an empty section is missing, and one that is not there only on a thin page", () => {
  expect(gapsOf(tim())).toEqual([{ part: "appearance", title: "Appearance" }]);
  const bare = person("Ada");
  expect(parts(bare)).toEqual(["line", "personality", "appearance", "way_of_talking", "profile", "background", "examples", "age"]);
  expect(parts(person("Ada", { summary: "Keeps bees.", age: 30, sections: [section("Notes", LONG)] }))).toEqual(["examples"]);
  expect(parts(person("Ada", { summary: "Keeps bees.", age: 30, sections: [section("Notes", LONG), section("Background", " ")] }))).toEqual(["background", "examples"]);
});

test("a title of one's own counts for what it means", () => {
  const own = tim({ sections: [section("Looks", "Tall."), section("Voice", "Low."), section("History", "Born at sea."), section("Temperament", "Mild."), section("About Tim", "Sells eels.")] });
  expect(parts(own)).toEqual([]);
  expect(gapsOf(tim({ sections: [...own.sections.slice(1), section("Physical description", "")] }))).toEqual([{ part: "appearance", title: "Physical description" }]);
});

test("what no AI may read, what is locked and what was left empty is no gap, and secrets never are", () => {
  const with_ = (one: Piece["sections"][number]) => parts(tim({ sections: [...tim().sections.filter(({ title }) => title !== "Appearance"), one] }));
  expect(with_(section("Appearance", "", "nobody"))).toEqual([]);
  expect(with_(section("Looks", "A scar under the hat.", "nobody"))).toEqual([]);
  expect(with_({ ...section("Appearance", ""), locked: true })).toEqual([]);
  expect(with_(section("Secrets", ""))).toEqual(["appearance"]);
  expect(parts(tim({ left_empty: ["appearance"] }))).toEqual([]);
});

test("the line says what is missing, and not more than anybody reads", () => {
  const said = (piece: Piece) => saidOf({ id: piece.id, name: piece.name, gaps: gapsOf(piece), isBare: false });
  expect(said(tim())).toBe("Tim has no Appearance yet.");
  expect(said(tim({ age: null }))).toBe("Tim has no Appearance and no age yet.");
  expect(said(person("Ada"))).toBe("Ada has no line under the name, no Personality, no Appearance, and 5 more empty parts.");
});

test("only what is empty is taken from what the AI wrote", () => {
  const { fitting, problems } = onlyMissing(
    { name: "Tom", line: "New.", age: "22", examples: "New.", sections: [{ title: "Looks", text: "Tall." }, { title: "Profile", text: "New." }, { title: "Secrets", text: "New." }] },
    tim({ age: null }),
    ["appearance", "age"],
  );
  expect(fitting).toEqual({ sections: [{ title: "Appearance", text: "Tall." }] });
  // No page says that age.
  expect(problems.join()).toContain("Ask the person");
  expect(onlyMissing({ age: "52", sections: [] }, tim({ age: null, summary: "A man of 52 years, aged 52." }), ["age"]).fitting.age).toBe("52");
});

test("whoever is hidden is not named, nor is whom one plays, and no AI is asked", async () => {
  const me = newPersona("Me", "");
  begin([tim(), tim({ name: "Nix", spoiler: true }), me]);
  expect(names(await talk.lacking())).toEqual(["Tim"]);
  expect(ai.asked).toHaveLength(0);
});

test("for ages alone a scene has another button, but a page has not", async () => {
  const old = tim({ age: null, sections: [...tim().sections.filter(({ title }) => title !== "Appearance"), section("Appearance", "Tall.")] });
  begin([old]);
  expect(await talk.lacking()).toEqual([]);
  screen = { name: "change", thing: old.id };
  expect(names(await talk.lacking())).toEqual(["Tim"]);
});

test("a press drafts what is missing in one request, and touches nothing else", async () => {
  const one = tim();
  begin([one], one, false);
  const ref = "character-1";
  ai.moves = [{ draft: { ref, name: "Tom", line: "Another.", sections: [{ title: "Appearance", text: "Tall and wet." }, { title: "Profile", text: "Another." }] } }, "Too much."];
  await talk.fillIn(await talk.lacking());
  expect(ai.asked).toHaveLength(1);
  expect(ai.sent).toContain("Missing there: section “Appearance”");
  expect(ai.sent).toContain("hates mornings");
  const [draft] = answerOf(talk).drafts;
  expect(draft!.fields.map(({ what, title, text }) => [what, title, text])).toEqual([["section", "Appearance", "Tall and wet."]]);
  expect((await saved(one)).sections).toEqual(one.sections);
  // It waits on the card now, and is not offered twice.
  expect(await talk.lacking()).toEqual([]);
  talk.drafts.throwAway(draft!, draft!.fields[0]!.id);
  expect(await talk.lacking()).toEqual([]);
});

test("nobody is left out if the AI drafts them one after the other", async () => {
  const [one, two] = [tim(), tim({ name: "Una" })];
  begin([one, two]);
  const looks = (ref: string) => ({ draft: { ref, sections: [{ title: "Appearance", text: `Tall, ${ref}.` }] } });
  ai.moves = [looks("character-2"), looks("character-3"), "Too much."];
  await talk.fillIn(await talk.lacking());
  expect(answerOf(talk).drafts).toHaveLength(2);
  expect(ai.asked).toHaveLength(2);
});

test("what the person keeps to themselves is not told, also not that it is there", async () => {
  const one = tim({ sections: [...tim().sections, section("Voice", "Lisps when he lies.", "nobody"), section("Way of talking", "")] });
  begin([one], one, false);
  ai.moves = ["Hm."];
  await talk.fillIn(await talk.lacking());
  expect(ai.sent).not.toContain("Lisps");
  expect(ai.sent).toContain("Missing there: section “Appearance”");
});

test("“Leave empty” is remembered on the character, and says nothing more in this conversation", async () => {
  const one = tim();
  begin([one, tim({ name: "Una" }), tim({ name: "Vic" }), tim({ name: "Wim" })]);
  const all = await talk.lacking();
  expect(all).toHaveLength(4);
  await talk.leaveEmpty(all.slice(0, 3));
  expect(await saved(one)).toEqual({ ...one, left_empty: ["appearance"] });
  expect(names(await talk.lacking())).toEqual(["Wim"]);
  expect(talk.isFull).toBe(true);
  expect(ai.asked).toHaveLength(0);
  talk.startOver();
  expect(talk.isFull).toBe(false);
});

test("“Undo” takes away only what that press added", async () => {
  const one = tim({ age: null, left_empty: ["age"] });
  begin([one]);
  await talk.leaveEmpty(await talk.lacking());
  expect((await saved(one)).left_empty).toEqual(["age", "appearance"]);
  await talk.undoEmpty();
  expect(await saved(one)).toEqual(one);
  expect(names(await talk.lacking())).toEqual(["Tim"]);
  expect([talk.isFull, talk.left]).toEqual([false, undefined]);
});

test("after “Undo” an older version can open them again", async () => {
  const one = tim();
  begin([one]);
  await talk.leaveEmpty(await talk.lacking());
  await talk.undoEmpty();
  expect(await saved(one)).not.toHaveProperty("left_empty");
});

test("what could not be saved is said, and the line stays", async () => {
  const one = tim();
  begin([one]);
  const all = await talk.lacking();
  const save = vi.spyOn(store, "saveAll").mockRejectedValue(new Error("offline"));
  await talk.leaveEmpty(all);
  expect(talk.problem).toBe("It could not be saved. Try again.");
  expect([talk.isFull, talk.left]).toEqual([false, undefined]);
  expect(await saved(one)).toEqual(one);
  save.mockRestore();
  await talk.leaveEmpty(all);
  expect([talk.problem, talk.isFull]).toEqual(["", true]);
});

test("in a story it is as they are there, and nobody hidden there is named", async () => {
  const [one, una, nix] = [tim(), tim({ name: "Una" }), tim({ name: "Nix" })];
  const full = tim().sections.map((it) => ({ ...it, text: it.text || "Tall." }));
  await beginStory([one, una, nix], [{ own: HOME }], { Una: { sections: full }, Nix: { spoiler: true } });
  const all = await talk.lacking();
  expect(names(all)).toEqual(["Tim"]);
  await talk.leaveEmpty(all);
  expect((await saved(one)).left_empty).toEqual(["appearance"]);
  expect(await talk.lacking()).toEqual([]);
  // The same in every other story.
  screen = { name: "change", thing: one.id };
  expect(await talk.lacking()).toEqual([]);
});

test("a story that the AI may not read is asked about first, and a no sends nothing", async () => {
  const one = tim();
  await beginStory([one], []);
  const all = await talk.lacking();
  const press = async (yes: boolean) => {
    const filling = talk.fillIn(all);
    await vi.waitFor(() => expect(talk.question).not.toBeNull());
    talk.reply(yes);
    await filling;
  };
  await press(false);
  expect(ai.asked).toHaveLength(0);
  expect(talk.problem).toContain("may not read it");
  talk.startOver();
  ai.moves = [{ draft: { ref: "character-2", sections: [{ title: "Appearance", text: "Tall." }] } }];
  await press(true);
  expect(ai.sent).toContain("hates mornings");
  // It counts in this story, like every change that is asked for in it.
  expect(answerOf(talk).drafts[0]?.only?.name).toBe("The Harbour");
});

const looks = () => tim().sections.map((it) => ({ ...it, text: it.text || "Tall." }));
/** Somebody whose page is whole, and who belongs to nobody. */
const lone = (name: string, part: Partial<Piece> = {}) => tim({ name, sections: looks(), ties: [], ...part });
const isOne = (parts: Partial<Company> = {}): Company => ({ others: [], sortOf: () => undefined, ...parts });
const lacks = (piece: Piece, parts?: Partial<Company>) => tieGapsOf(piece, isOne(parts)).map(({ part }) => part);

test("who belongs to somebody, and where they live", () => {
  const [vera, tom] = [lone("Vera"), lone("Tom")];
  const to = (one: Piece, what: string, reader: "everyone" | "character" | "narrator" | "nobody" = "everyone") => ({ ...vera, ties: [newTie(one.id, one.name, { what, reader })] });
  const sortOf = () => "person" as const;
  expect(lacks(vera)).toEqual(["ties", "home"]);
  expect(lacks(to(tom, "brother"), { sortOf })).toEqual(["home"]);
  expect(lacks(to(tom, "brother", "nobody"), { sortOf })).toEqual(["home"]);
  expect(lacks({ ...vera, ties: TIES })).toEqual([]);
  // A connection to the place where they work is neither.
  expect(lacks({ ...vera, ties: [newTie(null, "Mill", { what: "works here" })] })).toEqual(["ties", "home"]);
  // What somebody else says of them counts too, and so does a home on the map.
  expect(lacks(tom, { others: [to(tom, "brother")], sortOf, isHoused: true })).toEqual([]);
  expect(lacks({ ...vera, left_empty: ["ties", "home"] })).toEqual([]);
});

test("neither a secret nor somebody hidden shows in what is missing", () => {
  const [vera, nix] = [lone("Vera"), lone("Nix")];
  const secret = { ...vera, ties: [newTie(nix.id, "Nix", { what: "sister", reader: "narrator" }), newTie(null, "Crypt", { what: LIVES_HERE, reader: "narrator" })] };
  expect(lacks(secret, { sortOf: () => "person" })).toEqual(["ties", "home"]);
  expect(lacks({ ...vera, ties: [newTie(nix.id, "Nix", { what: "sister" })] }, { sortOf: () => "hidden" })).toEqual(["ties", "home"]);
  expect(lacks(nix, { others: [secret] })).toEqual(["ties", "home"]);
});

test("connections are named once the rest of the page is there", async () => {
  begin([lone("Vera"), lone("Osric", { sections: tim().sections }), lone("Nix", { spoiler: true })]);
  expect(saidOfAll(await talk.lacking())).toBe("Vera has no connections and no home yet. Osric has no Appearance yet.");
  await talk.leaveEmpty((await talk.lacking()).slice(0, 1));
  expect(names(await talk.lacking())).toEqual(["Osric"]);
});

test("connections come after everything else, so that clothes and places are not pushed out", () => {
  const one = (id: string, part: "clothes" | "ties" | "place"): Missing => ({ id, name: id, gaps: [{ part, title: "" }], isBare: false });
  const [people, places] = [[one("Marta", "ties"), one("Pim", "clothes")], [one("Mill", "place")]];
  expect(names(inOrder(people, places, false))).toEqual(["Pim", "Mill", "Marta"]);
  expect(names(inOrder(people, places, true))).toEqual(["Mill", "Pim"]);
});

const fields = (name: string) => talk.drafts.all.find(({ title }) => title === name)?.fields.map(({ title, text, reader }) => [title, text, reader]);

test("a press drafts connections, both sides of them, and no more than is missing", async () => {
  const [vera, osric, marta] = [lone("Vera"), lone("Osric"), lone("Marta", { ties: TIES })];
  begin([vera, osric, marta, lone("Nix", { spoiler: true })]);
  ai.moves = [
    {
      draft: {
        ref: "character-2", line: "Another.",
        ties: [
          { who: "Osric", what: "brother", line: "Osric owes Vera a boat.", back: "sister" },
          { who: "Marta", what: "friend", line: "They sing together.", back: "friend" },
          { who: "Jory", what: "uncle" },
          // Whoever lives there knows of it.
          { who: "Crypt", what: "lives here", knows: "narrator" },
          { who: "Rope Lane", what: "lives here" },
          { who: "Mill", what: "works here" },
        ],
      },
    },
    "Here.",
  ];
  await talk.fillIn(await talk.lacking());
  expect(talk.problem).toBe("");
  expect(ai.sent).toContain("Missing there: ties to people, a tie to where they live");
  expect(ai.sent).toContain("Who is there");
  expect(ai.sent).not.toContain("Nix");
  expect(JSON.stringify(ai.asked[0]!.tools)).toContain('"back_line"');
  expect(fields("Vera")).toEqual([["Osric", "brother: Osric owes Vera a boat.", "everyone"], ["Marta", "friend: They sing together.", "everyone"], ["Crypt", "lives here", "character"]]);
  // Marta has a sister already, so nothing is added to her page.
  expect(fields("Osric")).toEqual([["Vera", "sister: Osric owes Vera a boat.", "everyone"]]);
  expect(fields("Marta")).toBeUndefined();
  // His home is still missing.
  expect(saidOfAll(await talk.lacking())).toBe("Osric has no home yet.");
});

test("the places of the scene are named for a home, and none that is hidden", async () => {
  const vera = lone("Vera");
  begin([vera]);
  const book = { ...emptyBook(), name: "Harbour" };
  store.put("lorebook", book);
  const place = (name: string, part: Partial<Piece> = {}) => ({ ...newPiece({ built_in: "place" }, []), name, ...part });
  const salt = place("Salt House");
  for (const one of [salt, place("Drowned Crypt", { spoiler: true })]) store.put("lore", one, book.id);
  const scene = (await store.get((screen as { thing: string }).thing)) as { content: object };
  store.put("scene", { ...scene.content, books: [book.id] } as never);
  ai.moves = [{ draft: { ref: "character-2", ties: [{ who: "Salt House", what: "home" }] } }, "Here."];
  await talk.fillIn(await talk.lacking());
  expect(ai.sent).toContain("Salt House");
  expect(ai.sent).not.toContain("Crypt");
  const [draft] = talk.drafts.all;
  expect(draft!.fields.map(({ to, text }) => [to, text])).toEqual([[salt.id, "lives here"]]);
  await talk.drafts.keepAll(draft!);
  expect((await saved(vera)).ties).toMatchObject([{ to: salt.id, what: LIVES_HERE }]);
});

test("what only the narrator knows comes onto no card in other words", async () => {
  const tie = (who: string, what: string, more: object = {}) => ({ who, what, ...more });
  const secret = [newTie(null, "The Drowned Crypt", { what: LIVES_HERE, reader: "narrator" }), newTie(null, "Jory Vane", { what: "father", reader: "narrator" })];
  for (const ties of [
    [tie("Crypt under the chapel", "lives here", { knows: "narrator" })],
    [tie("the old crypt", "lives here")],
    [tie("Uncle Jory", "uncle")],
    [tie("Rope Lane", "lives here", { line: "The crypt’s door is hers." })],
    // By another name altogether it says itself that this is no open home.
    [tie("Wet stairs", "lives here", { knows: "narrator" })],
  ]) {
    store = new Store();
    begin([lone("Vera", { ties: secret }), lone("Marta", { ties: TIES })]);
    const before = saidOfAll(await talk.lacking());
    expect(before).toBe("Vera has no connections and no home yet.");
    ai.moves = [{ draft: { ref: "character-2", ties: [...ties, tie("Marta", "friend")] } }, "Here."];
    await talk.fillIn(await talk.lacking());
    expect(fields("Vera")).toEqual([["Marta", "friend", "everyone"]]);
    talk.close();
  }
});

test("no love is drafted unless both are known to be grown up", async () => {
  const [vera, osric, marta] = [lone("Vera"), lone("Osric", { age: null, ties: TIES }), lone("Marta", { ties: TIES })];
  begin([vera, osric, marta]);
  ai.moves = [{ draft: { ref: "character-2", ties: [{ who: "Osric", what: "lover" }, { who: "Jory", what: "husband" }, { who: "Marta", what: "crush" }] } }, "Here."];
  await talk.fillIn(await talk.lacking());
  expect(fields("Vera")?.map(([title]) => title)).toEqual(["Marta"]);
});

test("a page that is open by itself counts everybody, and stays as it was left after a reload", async () => {
  const [vera, osric] = [lone("Vera"), lone("Osric")];
  begin([vera, { ...osric, ties: [newTie(vera.id, "Vera", { what: "sister" })] }], vera);
  expect(saidOfAll(await talk.lacking())).toBe("Vera has no home yet.");
  await talk.leaveEmpty(await talk.lacking());
  expect((await saved(vera)).left_empty).toEqual(["home"]);
  talk.close();
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => screen, onsignedout: () => {} });
  expect(await talk.lacking()).toEqual([]);
});

test.each(["narrator", "everyone"] as const)("nothing from a part for the narrator alone gets onto a card for it: %s", async (knows) => {
  const secret = { ...section("Secrets", "Vera sleeps in the drowned crypt, and Abbot Corvin is her father."), reader: "narrator" as const };
  begin([lone("Vera", { sections: [...looks(), secret] })]);
  ai.moves = [
    {
      draft: {
        ref: "character-2",
        ties: [
          { who: "Abbot Corvin", what: "father", knows },
          { who: "Jory", what: "uncle", line: "Jory taught her to row." },
          { who: "Drowned crypt", what: "lives here", knows },
        ],
      },
    },
    "Here.",
  ];
  await talk.fillIn(await talk.lacking());
  expect(ai.sent).toContain("drowned crypt");
  expect(fields("Vera")).toEqual([["Jory", "uncle: Jory taught her to row.", "everyone"]]);
});

test.each([["narrator", true], ["narrator", false], ["character", true]] as const)("a connection that is a secret is not drafted for everybody: %s, by name %s", async (reader, byName) => {
  const jory = lone("Jory", { ties: [TIES[1]!] });
  const vera = lone("Vera", { ties: [newTie(byName ? null : jory.id, "Jory", { what: "father", line: "He never told.", reader }), TIES[1]!] });
  begin([vera, jory]);
  ai.moves = [
    { draft: { ref: "character-2", ties: [{ who: "Jory", what: "father", back: "daughter" }] }, "draft#2": { ref: "character-3", ties: [{ who: "Vera", what: "daughter", back: "father" }] } },
    "Here.",
  ];
  const all = await talk.lacking();
  expect(names(all)).toContain("Jory");
  await talk.fillIn(all);
  expect(talk.drafts.all.flatMap(({ fields }) => fields)).toEqual([]);
});

test("a home that only the narrator knows stays so, also where it has a page by now", async () => {
  const vera = lone("Vera", { ties: [TIES[0]!, newTie(null, "Crypt", { what: LIVES_HERE, reader: "narrator" })] });
  begin([vera]);
  const book = { ...emptyBook(), name: "Harbour" };
  store.put("lorebook", book);
  const crypt = { ...newPiece({ built_in: "place" }, []), name: "Crypt" };
  store.put("lore", crypt, book.id);
  const scene = (await store.get((screen as { thing: string }).thing)) as { content: object };
  store.put("scene", { ...scene.content, books: [book.id] } as never);
  ai.moves = [{ draft: { ref: "character-2", ties: [{ who: "Crypt", what: "lives here" }] } }, "Here."];
  await talk.fillIn(await talk.lacking());
  expect(talk.drafts.all.flatMap(({ fields }) => fields)).toEqual([]);
});

test("the places of somebody hidden in the story are not named", async () => {
  const [vera, nix] = [lone("Vera"), lone("Nix")];
  const book = { ...emptyBook(), name: "Cellars" };
  store.put("lorebook", book);
  const crypt = { ...newPiece({ built_in: "place" }, []), name: "Crypt" };
  store.put("lore", crypt, book.id);
  await beginStory([vera, { ...nix, voice: { ...nix.voice!, books: [book.id] } }], [{ own: HOME }], { Nix: { spoiler: true } });
  const [one] = await talk.lacking();
  await talk.fillIn([{ ...one!, gaps: one!.gaps.filter(({ part }) => part === "ties" || part === "home") }]);
  expect(ai.sent).toContain("Who is there");
  expect(ai.sent).not.toContain("Crypt");
});
