// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openRoleplay } from "../../engine/saved";
import type { CloseMenus } from "../../protocol/CloseMenus";
import type { Piece } from "../../protocol/Piece";
import { newPersona } from "../characters/personas";
import { closeOf, readClose, saveClose, withClose } from "../close/close.svelte";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import { ASKS_NO_CLOSE, asksClose, goesOnClose, hintOf, isStillClose, isTheirTheme, openMenu, picksClose, saysFirstMove, tellsOfYoung, wantsAsking, withClosePart } from "./closely";
import { watchKept } from "./kept";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { askKeeperTo } from "../close/choices";
import { answerOf, modelsOf, person, Store } from "./testing";

loadVault();

const HOME = { own: "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11" };
const FIELD = "0b0e4a52-4d0a-4b43-9b57-0c9a7f0d1a01";
const THEME = "0b0e4a52-4d0a-4b43-9b57-0c9a7f0d1a02";
let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
let models: ReturnType<typeof modelsOf>;
const begin = () => new Talk({ data: store.data, models, has: () => true, screen: () => screen, onsignedout: () => {} });
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
  screen = { name: "start" };
  models = modelsOf([ai.choice(HOME.own)]);
  await saveClose(store.data, (now) => ({
    ...now,
    word: "MARZIPAN",
    nsfw: {
      ...now.nsfw,
      choices: { ...now.nsfw.choices, first_move: "mostly_them", pace: "slow" },
      fields: [{ id: FIELD, name: "When nervous", text: "They HUM a tune.", when: "first_move", who: null, every_time: false }],
    },
    edge: { ...now.edge, themes: [{ id: THEME, text: "A masked BALL", how: "sometimes" }] },
  }));
  talk = begin();
});
afterEach(() => {
  vi.restoreAllMocks();
  talk.close();
  ai.stop();
});

/** Says yes or no to each question, and gives how many there were. */
async function says(words: string, yes = true, given = ""): Promise<number> {
  let count = 0;
  const sending = talk.send(words, undefined, false, given);
  const timer = setInterval(() => {
    if (!talk.question) return;
    count++;
    talk.reply(yes);
  }, 2);
  await sending;
  clearInterval(timer);
  return count;
}
const offered = () => ((ai.asked.at(-1)!.tools ?? []) as { function: { name: string } }[]).some((one) => one.function.name === "close_menu");
const menus = async () => (await readClose(store.data)) as CloseMenus;
const drafted = () => answerOf(talk).drafts[0]!;
const call = (part: object) => ({ close_menu: part });
const kept = async () => (await store.list("settings")).filter((one) => (one as unknown as { content: { about: string } }).content.about === "keeper");

function story(level: "sfw" | "nsfw" | "edge" | null = "nsfw", age: number | null = 30, vera: Partial<Piece> = {}) {
  const robin = { ...newPersona("Robin", "Wet boots."), age: 31 };
  const one = person("Vera", { age, ...vera });
  store.put("persona", robin);
  store.put("character", one);
  const saved = openRoleplay(JSON.stringify({
    id: crypto.randomUUID(), name: "The Harbour", personas: [{ id: robin.id, kind: "persona" }], playing: robin.id, level,
    narrator: { style: "voices_everyone" }, seed: 1, readers: [HOME], cast: [{ piece: one.id, place: "stage" }], note: null,
  }));
  store.put("chat", saved);
  screen = { name: "write", story: saved.id };
  return { id: saved.id, vera: one.id, robin: robin.id, saved };
}
const storyNow = async (id: string) => openRoleplay(JSON.stringify(((await store.get(id)) as unknown as { content: unknown }).content));

test("only the person's own words about such scenes ask for it", () => {
  const asked = (words: string, isNew = false) => {
    const { levels, story, any } = asksClose(words, isNew);
    return any ? `${levels.join("+")}${story ? "+story" : ""}` : "";
  };
  expect(asked("Set up my NSFW menu with me")).toBe("nsfw");
  // What the buttons on the pages write.
  expect(asked("Work on my NSFW menu with me. ")).toBe("nsfw");
  expect(asked("Work on my Edge menu with me. A new field", true)).toBe("edge");
  expect(asked("In this story, when it gets close: ")).toBe("+story");
  expect(asked("What stands in the edge menu?")).toBe("edge");
  expect(asked("Make it slower in all my NSFW stories")).toBe("nsfw");
  expect(asked("In this story, when it gets close, Vera should be shy")).toBe("+story");
  expect(asked("Add a field to my menu for NSFW", true)).toBe("nsfw");
  for (const words of ["Is this scene NSFW?", "Vera lives on the edge of the woods", "Who is Vera?", "The soup menu of the inn"]) expect(asked(words), words).toBe("");
  // Of something new it says nothing about a menu.
  expect(asked("Make a new NSFW scene, slow and with many details", true)).toBe("");
  const before = asksClose("Change the menu for NSFW", false);
  expect(goesOnClose(before, "a bit faster").levels).toEqual(["nsfw"]);
  expect(goesOnClose(before, "and Edge too").levels).toEqual(["edge"]);
  expect(picksClose(before, "Edge").levels).toEqual(["edge"]);
  expect(picksClose(before, "Only this story").story).toBe(true);
  expect(picksClose(ASKS_NO_CLOSE, "Edge").any).toBe(false);
});

test("a button of the pages is enough, with nothing or a new line behind it", async () => {
  for (const [given, of] of [[askKeeperTo.nsfw, "nsfw"], [askKeeperTo.edge, "edge"]] as const)
    for (const more of ["", "\nslower, please"]) {
      talk.startOver();
      ai.moves = [call({ of }), "This."];
      await says(`${given}${more}`.trim(), true, given);
      expect(offered(), given + more).toBe(true);
      expect(JSON.stringify(ai.results.at(-1))).toContain("choices");
    }
  const { id } = story();
  talk.startOver();
  ai.moves = [call({ of: "story" }), "This."];
  await says(askKeeperTo.story.trim(), true, askKeeperTo.story);
  expect(JSON.stringify(ai.results.at(-1))).toContain("choices");
  expect(talk.said.length).toBeGreaterThan(0);
  expect((await storyNow(id)).close).toBeFalsy();

  // Any other line that a page gives is no wish of theirs.
  talk.startOver();
  ai.moves = ["Hm."];
  const given = "A tale about my NSFW menu, when it gets close";
  await says(`Who is in this?\n${given}`, true, given);
  expect(offered()).toBe(false);
});

test("longer words go on with the menu too, until they speak of something else", async () => {
  const before = asksClose("Work on my NSFW menu with me. i like it slow", false);
  const isStill = (words: string) => isStillClose(before, words, false);
  for (const words of ["add two things to it, when someone is nervous they should laugh too much", "they always call me captain, and bring me tea when I come home", "and make it a bit slower than what we have now, please"]) expect(isStill(words), words).toBe(true);
  for (const words of ["make a new scene in an old castle in the snow", "who is Vera and what does she do all day long?", "make Vera Holt ten years older and a bit grumpy", "delete that, the whole story with everyone in it, and the map"]) expect(isStill(words), words).toBe(false);
  expect(isStillClose(ASKS_NO_CLOSE, "add two things to it, they call me captain", false)).toBe(false);

  ai.moves = [call({ of: "nsfw", pace: "slow" }), "Here.", call({ of: "nsfw", fields: [{ name: "Captain", text: "They call me captain." }] }), "Here."];
  await says("Make it slower in my NSFW menu");
  await says("add one thing to it: they always call me captain, all of them");
  expect(JSON.stringify(drafted().fields)).toContain("They call me captain.");
});

test("the first move is never taken for who leads, and a wish to be asked first stays one", async () => {
  ai.moves = [call({ of: "edge" }), call({ of: "edge", leads: "them", checks_in: "true", themes: [{ text: "Masked ball", how: "often" }] }), "Here."];
  await says("Now my Edge menu: I want a masked ball as a theme, but ask me first. They should check on me now and then, and let them make the first move");
  expect(drafted().fields.map(({ title }) => title)).toEqual(["They check on me now and then", "Theme"]);
  expect(drafted().fields[1]).toMatchObject({ close: { part: "theme", how: "ask_first" } });
  expect(JSON.stringify(ai.results.at(-1))).toContain("It is NOT set");
  // Once they say otherwise, that counts.
  expect(wantsAsking("Masked ball", ["a masked ball, but ask me first", "yes please"])).toBe(true);
  expect(wantsAsking("Masked ball", ["a masked ball, but ask me first", "use the masked ball often"])).toBe(false);
  expect(wantsAsking("Masked ball", ["a masked ball, but ask me first", "often is fine"])).toBe(false);
  expect(wantsAsking("Masked ball", ["a masked ball, but ask me first", "and they should check on me now and then, with a look"])).toBe(true);
  expect([saysFirstMove("they start to laugh when nervous"), saysFirstMove("let them start")]).toEqual([false, true]);
});

test("who says that a draft is there, after only reading, drafts it", async () => {
  ai.moves = [call({ of: "nsfw" }), "I've put up a draft of the menu, with a faster pace. Should it fade out?", call({ of: "nsfw", pace: "fast" }), "Here."];
  await says("Work on my NSFW menu with me. i like it fast");
  expect(JSON.stringify(drafted().fields)).toContain("Fast");
  expect(asksClose("what did we set for when it gets close, in my menus and here?", false)).toMatchObject({ levels: ["nsfw", "edge"], story: true });
});

test("themes are the person's own, and lovers may say baby", () => {
  expect(isTheirTheme("A masked ball", ["I like masked balls"])).toBe(true);
  expect(isTheirTheme("A haunted house", ["I like masked balls"])).toBe(false);
  expect(isTheirTheme("Fog", ["fog, please"])).toBe(true);
  expect(isTheirTheme("Dancing with a stranger", ["a dance with strangers"])).toBe(true);
  expect(isTheirTheme("雪の夜", ["雪の夜がいい"])).toBe(true);
  // Nothing is added to what they said, and nothing that only begins like it.
  for (const [theme, said] of [["A game with rules and dares", "a game with rules"], ["Strangling", "a stranger at the door"], ["Handcuffs", "holding hands"], ["Ice", "nice weather"]] as const) expect(isTheirTheme(theme, [said]), theme).toBe(false);
  expect(tellsOfYoung("calls me baby")).toBe(false);
  expect(tellsOfYoung("acts like a teenager")).toBe(true);
});

test("no AI is offered or told of it before the person asks, and never of the word or the first move", async () => {
  ai.moves = [call({ of: "nsfw" }), "Hm."];
  expect(await says("Tell me about an NSFW story")).toBe(0);
  expect(offered()).toBe(false);
  expect(JSON.stringify(ai.results)).toContain("did not ask");
  ai.moves = [{ "close_menu": { of: "edge" }, "close_menu#2": { of: "nsfw" } }, "This stands there."];
  expect(await says("What stands in my NSFW menu?")).toBe(1);
  expect(offered()).toBe(true);
  expect(ai.results.at(-1)).toMatchObject({ choices: { pace: "slow", detail: "usual" }, fields: [{ name: "When nervous", when: "first_move", who: "everybody" }] });
  expect(ai.sent).toContain("HUM");
  expect(ai.sent).not.toMatch(/MARZIPAN|BALL|mostly_them/);
});

test("after a no nothing is told", async () => {
  ai.moves = [call({ of: "nsfw" }), "Well."];
  expect(await says("What stands in my NSFW menu?", false)).toBe(1);
  expect(ai.sent).not.toContain("HUM");
});

test("each part is a draft, and only a press writes it", async () => {
  ai.moves = [
    call({ of: "nsfw" }),
    call({
      of: "nsfw", first_move: "only_me", word: "plum", level: "edge", pace: "fast", afterwards: "stay", leads: "me",
      fields: [{ name: "when nervous", when: "while_close" }, { name: "Pet names", text: "They say “dear”.", every_time: true }, { name: "Young", text: "They act like a teenager." }, { name: "Long", text: "x".repeat(201) }],
      themes: [{ text: "Masked ball" }],
    }),
    "Here.",
  ];
  await says("In my NSFW menu: faster, stay a while, nervous also while close, pet names, and a masked ball");
  const result = JSON.stringify(ai.results.at(-1));
  for (const words of ["only for Edge", "only in the menu for Edge", "somebody young", "too long"]) expect(result).toContain(words);
  const draft = drafted();
  expect(draft.fields).toMatchObject([
    { title: "How fast it goes", before: "Slow", text: "Fast" },
    { title: "Afterwards", before: "", text: "Stay a while" },
    { title: "When nervous", target: FIELD, text: "They HUM a tune.", close: { when: "while_close" }, was: { when: "first_move" } },
    { title: "Pet names", before: "", close: { every_time: true, who: null } },
  ]);
  expect(draft.fields).toHaveLength(4);
  const before = await menus();
  expect(before.nsfw.fields).toHaveLength(1);
  expect(talk.draftPlace(draft)).toBe("#/settings/nsfw");
  // Something is changed on the page in the meantime.
  await saveClose(store.data, (now) => ({ ...now, word: "plum", nsfw: { ...now.nsfw, choices: { ...now.nsfw.choices, first_move: "only_me" } } }));
  await talk.drafts.keepAll(draft);
  expect(draft.problem).toBe("");
  const now = await menus();
  expect(now).toMatchObject({ word: "plum", nsfw: { choices: { first_move: "only_me", pace: "fast", afterwards: "stay", leads: null }, themes: [] } });
  expect(now.nsfw.fields).toMatchObject([{ id: FIELD, when: "while_close" }, { name: "Pet names", every_time: true }]);
  for (const { id } of draft.fields) await talk.drafts.undo(draft, id);
  expect(await menus()).toEqual({ ...before, word: "plum", nsfw: { ...before.nsfw, choices: { ...before.nsfw.choices, first_move: "only_me" } } });
});

test("each kind of change comes out the same when it is made twice", async () => {
  const now = (await openMenu(store.data, "edge"))!;
  const field = { part: "field", name: "Nervous", when: "any", who: null, every_time: false } as const;
  const { saved, vera } = story();
  const changes = [
    [now, { target: "pace", close: { part: "choice" } }, "Fast"],
    [now, { target: FIELD, close: field }, "They hum."],
    [now, { target: THEME, close: { part: "theme", how: "often" } }, "A ball"],
    [now, { target: THEME, close: { part: "theme", how: "often" } }, ""],
    [saved, { target: vera, close: { part: "person" } }, "Shy."],
    [saved, { target: vera, close: { part: "person" } }, ""],
  ] as const;
  for (const [content, where, text] of changes) {
    const once = withClosePart(content, where, text);
    expect(withClosePart(once as typeof content, where, text), `${where.target} ${text}`).toEqual(once);
  }
});

test("what changed on the page since is shown, and nothing is written over", async () => {
  ai.moves = [call({ of: "nsfw" }), call({ of: "nsfw", fields: [{ name: "When nervous", text: "They laugh." }] }), "Here."];
  await says("Change the field for nervous in my NSFW menu: they laugh");
  await saveClose(store.data, (now) => ({ ...now, nsfw: { ...now.nsfw, fields: now.nsfw.fields.map((one) => ({ ...one, every_time: true })) } }));
  const draft = drafted();
  await talk.drafts.keepAll(draft);
  expect(draft.problem).toContain("changed since");
  expect((await menus()).nsfw.fields[0]).toMatchObject({ text: "They HUM a tune.", every_time: true });
  expect(draft.fields[0]!.was).toMatchObject({ every_time: true });
  await talk.drafts.keepAll(draft);
  expect((await menus()).nsfw.fields[0]).toMatchObject({ text: "They laugh." });
});

test("nothing is changed unseen, and what goes can come back", async () => {
  const wish = { of: "nsfw", pace: "usual", fields: [{ name: "When nervous", remove: true }] };
  ai.moves = [call(wish), call(wish), "Here."];
  await says("Take the nervous field and the pace off my NSFW menu");
  expect(JSON.stringify(ai.asked)).toContain("This stands there now");
  const draft = drafted();
  expect(draft.fields).toMatchObject([{ text: "As usual", off: true }, { text: "Taken off", off: true, before: "They HUM a tune." }]);
  const before = await menus();
  await talk.drafts.keepAll(draft);
  expect((await menus()).nsfw).toMatchObject({ choices: { pace: null, first_move: "mostly_them" }, fields: [] });
  for (const { id } of draft.fields) await talk.drafts.undo(draft, id);
  expect(await menus()).toEqual(before);
});

test("a theme is only what the person named, and how often is on the card", async () => {
  ai.moves = [call({ of: "edge" }), call({ of: "edge", checks_in: "true", leads: "them", themes: [{ text: "A haunted house" }, { text: "Thunder at night", how: "often" }, { text: "a masked ball", how: "ask_first" }] }), "Here."];
  await says("In my Edge menu add thunder at night, often, and ask me first for the masked ball. They check on me, and they lead");
  expect(JSON.stringify(ai.results.at(-1))).toContain("did not name the theme “A haunted house”");
  const draft = drafted();
  expect(draft.fields.map(({ text }) => text)).toEqual(["Them", "Yes", "Thunder at night", "A masked BALL"]);
  await talk.drafts.keepAll(draft);
  expect((await menus()).edge.themes).toMatchObject([{ id: THEME, how: "ask_first" }, { text: "Thunder at night", how: "often" }]);
  expect(hintOf(draft.fields[3]!.close!, () => undefined)).toBe("Ask me first");
});

test("a field is only for somebody grown up, and nobody hidden is told of", async () => {
  store.put("character", person("Vera", { age: 30 }));
  store.put("character", person("Tomas", { age: null }));
  store.put("character", person("Ines", { age: 40, spoiler: true }));
  ai.moves = [{ "search": { query: "Vera" }, "search#2": { query: "Tomas" }, "search#3": { query: "Ines" } }, call({ of: "nsfw" }), call({ of: "nsfw", fields: ["Vera", "Tomas", "Ines", "Nobody"].map((who) => ({ name: `For ${who}`, text: "They smile.", who })) }), "Here."];
  await says("New fields in my NSFW menu for Vera, Tomas, Ines and Nobody: they smile");
  const { problems } = ai.results.at(-1) as unknown as { problems: string[] };
  expect(problems).toHaveLength(3);
  expect(new Set(problems.map((one) => one.replaceAll(/Tomas|Ines|Nobody/g, "X"))).size).toBe(1);
  const draft = drafted();
  expect(draft.fields).toHaveLength(1);
  expect(hintOf(draft.fields[0]!.close!, talk.nameOfThing)).toContain("for Vera");
});

test("where only one menu is meant, the AI is sent to it and asks nothing", async () => {
  ai.moves = [call({ of: "nsfw" }), "This.", call({ of: "story" }), call({ of: "nsfw", pace: "fast" }), "Here."];
  await says("Work on my NSFW menu with me");
  await says("add one thing to it: it should all go faster than now");
  expect(JSON.stringify(ai.asked)).toContain("The person means of: nsfw");
  expect(JSON.stringify(drafted().fields)).toContain("Fast");
});

test("a first name is enough for who it is for", async () => {
  story("nsfw", 30, { name: "Vera Holt" });
  ai.moves = [call({ of: "story", people: [{ who: "Vera", text: "Shy." }] }), "Here."];
  await says("In this story, when it gets close, vera is shy");
  expect(drafted().fields).toMatchObject([{ title: "Vera Holt", text: "Shy." }]);
});

test("one story gets its own, and who may begin stays as the person set it", async () => {
  const { id, vera, saved } = story();
  store.put("chat", withClose(saved, { ...closeOf(saved), people: [{ piece: vera, may_begin: false, text: "" }] }));
  ai.moves = [call({ of: "story", pace: "slow", leads: "me", people: [{ who: "Vera", text: "Shy, and quick to laugh." }, { who: "Robin", text: "Loud." }] }), "Here."];
  await says("In this story, when it gets close, Vera is shy and laughs a lot. Slowly");
  expect(JSON.stringify(ai.results)).toContain("only for Edge");
  const draft = drafted();
  expect(draft.fields).toMatchObject([{ title: "How fast it goes", text: "Slow" }, { title: "Vera", text: "Shy, and quick to laugh." }]);
  expect(talk.draftPlace(draft)).toBe(`#/story/${id}/close`);
  await talk.drafts.keepAll(draft);
  expect(draft.problem).toBe("");
  expect((await storyNow(id)).close).toMatchObject({ choices: { pace: "slow", leads: null }, people: [{ piece: vera, may_begin: false, text: "Shy, and quick to laugh." }] });
  for (const one of draft.fields) await talk.drafts.undo(draft, one.id);
  expect((await storyNow(id)).close).toMatchObject({ choices: { pace: null }, people: [{ may_begin: false, text: "" }] });
});

test("a story gets nothing if it is tame, or if anybody in it is not stated as grown up, and the AI hears no reason", async () => {
  const answers: unknown[] = [];
  for (const make of [() => story("sfw"), () => story(null), () => story("nsfw", 17), () => story("nsfw", null), () => story("edge", 12, { spoiler: true })]) {
    talk.startOver();
    make();
    ai.moves = [call({ of: "story", pace: "slow" }), "Hm."];
    await says("In this story, when it gets close, go slowly");
    answers.push(ai.results.at(-1));
    expect(answerOf(talk).drafts).toHaveLength(0);
  }
  expect(new Set(answers.map((one) => JSON.stringify(one))).size).toBe(1);
  expect(JSON.stringify(answers[0])).toContain("counts in that story");
});

test("whoever counts in a story is everybody, the person's own persona and whoever is away too", async () => {
  const wish = async () => {
    ai.moves = [call({ of: "story", pace: "slow" }), "Hm."];
    await says("In this story, when it gets close, go slowly");
    return answerOf(talk).drafts.length;
  };
  for (const [whose, age, drafts] of [["robin", null, 0], ["robin", 17, 0], ["robin", 18, 1], ["vera", 17, 0], ["vera", 18, 1]] as const) {
    talk.startOver();
    const { saved, robin, vera } = story();
    const away = { ...saved, cast: saved.cast.map((one) => ({ ...one, place: "away" as const })) };
    store.put("chat", away);
    const other = whose === "robin" ? { ...newPersona("Robin", "Wet boots."), id: robin, age } : { ...person("Vera", { age }), id: vera };
    store.put(whose === "robin" ? "persona" : "character", other);
    expect(await wish(), `${whose} ${age}`).toBe(drafts);
  }
});

test("what is set for somebody hidden changes no answer", async () => {
  const answers: string[] = [];
  for (const text of ["", "BLUSHES easily."]) {
    talk.startOver();
    const { saved, vera } = story("nsfw", 30, { spoiler: true });
    if (text) store.put("chat", withClose(saved, { ...closeOf(saved), people: [{ piece: vera, may_begin: null, text }] }));
    ai.moves = [call({ of: "story", pace: "slow", people: [{ who: "Vera", text: "Shy." }] }), "Hm."];
    await says("In this story, when it gets close, go slowly, and Vera is shy");
    answers.push(JSON.stringify(ai.results.at(-1)));
  }
  expect(answers[0]!.replaceAll(/draft-\d+/g, "")).toBe(answers[1]!.replaceAll(/draft-\d+/g, ""));
});

test("a conversation waits for the menus on a new device", async () => {
  ai.moves = [call({ of: "nsfw" }), "This."];
  await says("What stands in my NSFW menu?");
  await talk.keep();
  talk.close();
  await store.remove(await store.idFor("close"));
  talk = begin();
  await talk.loaded;
  expect(talk.said.length).toBeGreaterThan(0);
  expect(await kept()).toHaveLength(1);
});

test("where the menus don't open, Keeper says so and writes nothing", async () => {
  store.breaks(await store.idFor("close"), "damaged");
  ai.moves = [call({ of: "nsfw", pace: "fast" }), "Hm."];
  expect(await says("Faster in my NSFW menu, please")).toBe(0);
  expect(JSON.stringify(ai.results)).toContain("does not open");
  expect(answerOf(talk).drafts).toHaveLength(0);
});

test("nothing of it is in what Keeper sends about the open story", async () => {
  const { saved, vera } = story("edge");
  store.put("chat", withClose(saved, { ...closeOf(saved), people: [{ piece: vera, may_begin: true, text: "BLUSHES easily." }] }));
  ai.moves = [{ read: { ref: "story-1" } }, { search: { query: "Vera" } }, "So."];
  await says("What happened so far? Tell me all about Vera");
  // It did read them.
  expect(ai.sent).toMatch(/## Cast.*found/s);
  expect(ai.sent).not.toMatch(/BLUSHES|HUM|BALL|MARZIPAN|may_begin/);
  expect(offered()).toBe(false);
});

test("such a draft is neither read nor changed with the tools for everything else", async () => {
  ai.moves = [call({ of: "nsfw" }), call({ of: "nsfw", pace: "fast" }), "Here."];
  await says("Faster in my NSFW menu");
  const draft = drafted();
  const before = JSON.stringify(draft.toKeep());
  ai.moves = [{ read: { ref: draft.ref } }, { draft: { ref: draft.ref, name: "Warm", line: "Cosy." } }, "Hm."];
  await says("And now?");
  const told = ai.asked.at(-1)!.messages.flatMap(({ role, content }) => (role === "tool" ? [content] : [])).slice(-2);
  for (const one of told) expect(one).toContain("only with close_menu");
  expect(JSON.stringify(draft.toKeep())).toBe(before);
});

test("a conversation goes on after the page was closed, with its draft", async () => {
  ai.moves = [call({ of: "nsfw" }), call({ of: "nsfw", fields: [{ name: "Pet names", text: "They say dear." }] }), "Here."];
  await says("Add a field for pet names to my NSFW menu");
  await talk.keep();
  talk.close();
  talk = begin();
  await talk.loaded;
  const [again] = talk.drafts.all;
  expect(again!.fields).toMatchObject([{ what: "close", text: "They say dear." }]);
  await talk.drafts.keepAll(again!);
  expect((await menus()).nsfw.fields).toHaveLength(2);
});

test("whoever takes a field out deletes it, so a conversation that holds it goes too", async () => {
  for (const isOpen of [true, false]) {
    await saveClose(store.data, (now) => ({ ...now, nsfw: { ...now.nsfw, fields: [{ id: FIELD, name: "When nervous", text: "They HUM a tune.", when: "any", who: null, every_time: false }] } }));
    talk.startOver();
    ai.moves = [call({ of: "nsfw" }), "This."];
    await says("What stands in my NSFW menu?");
    await talk.keep();
    expect(await kept()).toHaveLength(1);
    // A theme of the other menu says nothing about this one.
    await saveClose(store.data, (now) => ({ ...now, edge: { ...now.edge, themes: [] } }));
    await talk.keep();
    expect(await kept()).toHaveLength(1);
    if (!isOpen) talk.close();
    const stop = watchKept(store.data, () => isOpen);
    await saveClose(store.data, (now) => ({ ...now, nsfw: { ...now.nsfw, fields: [] } }));
    await vi.waitFor(async () => expect(await kept()).toEqual([]));
    stop();
    if (!isOpen) talk = begin();
    await talk.loaded;
    expect(talk.said.length > 0).toBe(isOpen);
  }
});

test("also one that Keeper drafted, or that its own card took off", async () => {
  ai.moves = [call({ of: "nsfw" }), call({ of: "nsfw", fields: [{ name: "Pet names", text: "They say dear." }] }), "Here."];
  await says("Add a field for pet names to my NSFW menu");
  await talk.drafts.keepAll(drafted());
  await talk.keep();
  expect(await kept()).toHaveLength(1);
  talk.close();
  await saveClose(store.data, (now) => ({ ...now, nsfw: { ...now.nsfw, fields: now.nsfw.fields.filter(({ id }) => id === FIELD) } }));
  talk = begin();
  await talk.loaded;
  expect(talk.said).toEqual([]);

  ai.moves = [call({ of: "nsfw" }), call({ of: "nsfw", fields: [{ name: "When nervous", remove: true }] }), "Here."];
  await says("Take the nervous field off my NSFW menu");
  await talk.keep();
  const draft = drafted();
  await talk.drafts.keepAll(draft);
  await vi.waitFor(async () => expect(await kept()).toEqual([]));
  // The card stays, so it can come back.
  await talk.drafts.undo(draft, draft.fields[0]!.id);
  expect((await menus()).nsfw.fields).toHaveLength(1);
});

test("a story that others have played in gets nothing, like one that they play in", async () => {
  for (const kind of ["player", "left"] as const) {
    const { id, vera, saved } = story();
    const once = { ...saved.personas[0]!, id: crypto.randomUUID(), kind };
    const played = { ...withClose(saved, { ...closeOf(saved), people: [{ piece: vera, may_begin: null, text: "HUSHED" }] }), personas: [...saved.personas, once] };
    store.put("chat", played);
    ai.moves = [call({ of: "story", pace: "fast" }), "Hm."];
    await says("In this story, when it gets close, it should go faster");
    expect(ai.sent).not.toContain("HUSHED");
    expect(JSON.stringify(ai.results.at(-1))).toContain("Nothing of this counts in that story");
    expect((await storyNow(id)).close?.choices?.pace ?? null).toBeNull();
  }
});

test("a choice that there is none of is told, whatever its name", async () => {
  ai.moves = [call({ of: "nsfw" }), call({ of: "nsfw", pace: "constructor" }), "Hm."];
  await says("Change the pace in my NSFW menu");
  expect(JSON.stringify(ai.results.at(-1))).toContain("can be natural, slow, fast or usual");
  expect(answerOf(talk).drafts).toEqual([]);
});
