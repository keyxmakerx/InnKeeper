// @vitest-environment node
import { describe, expect, it } from "vitest";
import { faces } from ".";
import { fittingFaces } from "./fitting";
import { looks } from "./looks";

/** By their numbers, which are easier to look up than addresses. */
const offered = (age: number | null, text: string, world?: string, most?: number) =>
  fittingFaces({ age, looks: text, world }, most).map((src) => faces.indexOf(src));
const all = (age: number | null, text: string, world?: string) => offered(age, text, world, faces.length);
const lookOf = (at: number) => looks[at]!;

/** Enough different people that every face is somebody's. */
const PEOPLE = [
  "He has black hair.",
  "She has black hair.",
  "He has grey hair.",
  "She has grey hair.",
  "He is blond.",
  "She is blonde.",
  "Her hair is red.",
  "His hair is brown.",
  "Her hair is brown.",
  "They have dark hair.",
  "A dancer with short black hair, bracelets and a smile.",
  "A tall man.",
  "A small woman.",
  ...["elf", "dwarf", "orc", "vampire", "ghost", "robot", "stag", "moth", "demon"].map((kind) => `He is a ${kind}.`),
  ...["elf", "dwarf", "orc", "vampire", "ghost", "robot", "stag", "moth", "demon"].map((kind) => `She is a ${kind}.`),
  "He has fox ears.",
  "She has wolf ears.",
];

describe("the table", () => {
  it("has a line for every face", () => {
    expect(looks).toHaveLength(faces.length);
  });

  it("draws a clean line at 18", () => {
    for (const [at, { ages }] of looks.entries()) {
      const [from, to] = ages;
      expect(from, `face ${at}`).toBeLessThanOrEqual(to);
      expect(from < 18, `face ${at}`).toBe(to < 18);
    }
  });
});

describe("somebody under 18", () => {
  const young = new Set([...looks.keys()].filter((at) => lookOf(at).ages[1] < 18));

  it("is only offered faces that look it, at every age", () => {
    for (let age = 0; age < 18; age++)
      for (const text of PEOPLE)
        for (const at of all(age, text)) {
          expect(young.has(at), `face ${at} for ${age}: ${text}`).toBe(true);
          expect(age, `face ${at}: ${text}`).toBeGreaterThanOrEqual(lookOf(at).ages[0]);
        }
  });

  it("gets a face where one fits, and none where none does", () => {
    expect(offered(16, "A girl with short black hair and brown skin.")).toEqual([82]);
    expect(offered(16, "A girl with red hair and pale skin.")).toEqual([]);
    expect(offered(9, "A boy with brown hair and scraped knees.")).toEqual([]);
  });

  it("does not look older because the words say so", () => {
    expect(offered(16, "She has black hair and looks thirty.")).toEqual([]);
    expect(offered(15, "He is an elf with black hair, and seems forty.")).toEqual([]);
  });

  it("gives no young face to anybody grown", () => {
    for (let age = 18; age <= 110; age++)
      for (const text of PEOPLE) for (const at of all(age, text)) expect(young.has(at), `face ${at} for ${age}: ${text}`).toBe(false);
  });

  it.each([
    [300, "A vampire who looks fourteen. She has black hair."],
    [30, "She looks like a girl of 12. Black hair."],
    [25, "He looks like a 9 year old. Brown hair."],
    [200, "An elf with silver hair, she looks like a child."],
    [40, "A schoolgirl with black hair."],
    [40, "She is sixteen years old and has black hair."],
  ])("counts for whoever only looks it, with %i years: %s", (age, text) => {
    for (const at of all(age, text)) expect(young.has(at), `face ${at}`).toBe(true);
  });

  it("offers nothing where no age is stated", () => {
    for (const text of PEOPLE) expect(offered(null, text)).toEqual([]);
  });
});

describe("somebody grown", () => {
  it("only gets faces that pass for that age", () => {
    for (let age = 18; age < 100; age++)
      for (const text of ["He has a coat.", "She has a coat.", "He has brown hair."])
        for (const at of all(age, text)) {
          const [from, to] = lookOf(at).ages;
          expect(from <= age && age <= to, `face ${at} for ${age}`).toBe(true);
        }
  });

  it("gets who is described first", () => {
    expect(offered(29, "Red curls, wet raincoat, freckles. She watches the door.")[0]).toBe(70);
    expect(offered(36, "Captain of a pirate ship. He wears an eyepatch, black hair tied back.")[0]).toBe(6);
    expect(offered(27, "A knight with short blonde hair and blue eyes. She is stubborn.")[0]).toBe(7);
  });

  it("never gets hair, skin or roots that the words deny", () => {
    for (const at of all(35, "A black man with a short beard.")) expect(lookOf(at).skin).toContain("dark");
    for (const at of all(27, "Korean woman with long black hair.")) expect(lookOf(at).words).toContain("asian");
    for (const at of all(55, "He has grey hair.")) expect(["hidden", ...lookOf(at).hair]).toContain(lookOf(at).hair.length ? "grey" : "hidden");
    expect(offered(22, "She has pink hair and a nose ring.")).toEqual([]);
    expect(offered(50, "He is bald, with a grey beard.")).toEqual([]);
  });

  it("gets no beard where there is none", () => {
    const text = "A clean-shaven man with grey hair and a suit.";
    expect(all(50, text).length).toBeGreaterThan(0);
    for (const at of all(50, text)) expect(lookOf(at).words).not.toContain("beard");
  });

  it("stays in the story's time", () => {
    const text = "She has brown hair.";
    expect(all(30, text, "A castle, a sword and a king without a kingdom").length).toBeGreaterThan(0);
    for (const at of all(30, text, "A castle, a sword and a king without a kingdom")) expect(lookOf(at).worlds).toContain("fantasy");
    for (const at of all(30, text, "A starship between two planets")) expect(lookOf(at).worlds).toContain("space");
  });
});

describe("what somebody is", () => {
  it.each([
    ["An elven archer with long silver hair. She smiles rarely.", "elf"],
    ["The baker. An orc. He brings lunch.", "orc"],
    ["He has fox ears and brown hair.", "fox"],
    ["She has slim antlers and brown skin.", "deer"],
    ["She has been a ghost since the war.", "ghost"],
  ] as const)("shows in the face: %s", (text, kind) => {
    const got = all(28, text);
    expect(got.length).toBeGreaterThan(0);
    for (const at of got) expect(lookOf(at).kinds).toContain(kind);
  });

  it.each([
    "She rides a dragon and has brown hair.",
    "He has a wolf tattoo on his arm and brown hair.",
    "A woman with red hair, a coat and a cat.",
    "Red hair, and she does what she likes. The lion is made of brass.",
  ])("is not what they own, meet or wear: %s", (text) => {
    const got = all(30, text);
    expect(got.length).toBeGreaterThan(0);
    for (const at of got) expect(lookOf(at).kinds).toContain("human");
  });

  it("gets no face where nobody painted one", () => {
    expect(offered(900, "A green and gold dragon. She sleeps on the cards.")).toEqual([]);
    expect(offered(30, "A talking cat with grey hair. She is rude.")).toEqual([]);
  });

  it("does not count an elf's years", () => {
    expect(offered(240, "An elf with long silver hair. She is patient.")).toEqual(offered(90, "An elf with long silver hair. She is patient."));
    expect(offered(240, "An elf with long silver hair. She is patient.").length).toBeGreaterThan(0);
  });
});

describe("what is offered", () => {
  it("is nothing where the words say nothing that it knows", () => {
    expect(offered(40, "")).toEqual([]);
    expect(offered(40, "Quiet. Likes tea.")).toEqual([]);
    expect(offered(40, "Eine große Frau mit grauen Haaren.")).toEqual([]);
  });

  it("is at most three, fewer where fewer fit, each once and the same every time", () => {
    for (const text of PEOPLE)
      for (const age of [18, 25, 40, 60, 80]) {
        const got = offered(age, text);
        expect(got.length).toBeLessThanOrEqual(3);
        expect(new Set(got).size).toBe(got.length);
        expect(offered(age, text)).toEqual(got);
      }
    expect(offered(24, "A young man with fox ears and brown hair.")).toEqual([104]);
  });

  it("is not the same three for everybody alike, but the same for one of them each time", () => {
    const alike = (id: string) => fittingFaces({ age: 41, looks: "He is thin, with dark hair.", id });
    const ids = Array.from({ length: 20 }, (_, at) => `person ${at}`);
    expect(new Set(ids.map((id) => alike(id).join())).size).toBeGreaterThan(5);
    for (const id of ids) expect(alike(id)).toEqual(alike(id));
  });

  it("still puts first what is plainly said", () => {
    const who = { age: 41, looks: "He is thin, with dark hair and glasses." };
    const withGlasses = (some: readonly string[]) => some.map((src) => lookOf(faces.indexOf(src)).words.includes("glasses"));
    const usual = withGlasses(fittingFaces(who));
    expect(usual[0]).toBe(true);
    for (let at = 0; at < 200; at++) expect(withGlasses(fittingFaces({ ...who, id: `person ${at}` }))[0]).toBe(true);
  });

  it("leaves out whom others in the story already wear", () => {
    const who = { age: 29, looks: "She has red curls and freckles." };
    const [first] = fittingFaces(who);
    expect(fittingFaces(who, 3, [first!])).not.toContain(first);
  });
});
