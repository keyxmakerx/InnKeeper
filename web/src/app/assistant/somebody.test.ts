// @vitest-environment node
import { afterEach, beforeEach, expect, test } from "vitest";
import { AiError } from "../ai";
import { loadVault } from "../data/testing";
import { PretendAi } from "./pretendAi";
import { somebodyIn, writeSomebody } from "./somebody";

const MARTA = `DRAFT character
Name: Marta Quill
Age: 52
Line: She runs the ferry at Low Harbour.
Traits: Blunt, Curious, Patient
## Appearance
Broad hands, a grey braid.
## Secrets
She rowed the thief across.
## Past (narrator)
Her brother drowned here.
## Example lines
Marta: "Sit. You're rocking her."
## Opening
Marta holds out a hand for the fare.
END`;

loadVault();
let ai: PretendAi;
beforeEach(async () => void (ai = await PretendAi.start()));
afterEach(() => ai.stop());
const never = new AbortController().signal;

test("one sentence becomes somebody with every part", async () => {
  ai.moves = [MARTA];
  const marta = await writeSomebody("A gruff ferrywoman with a guilty secret", ai.choice("attic"), never);
  expect(marta).toMatchObject({
    name: "Marta Quill",
    age: 52,
    line: "She runs the ferry at Low Harbour.",
    examples: `Marta: "Sit. You're rocking her."`,
    opening: "Marta holds out a hand for the fare.",
  });
  expect(marta.sections).toEqual([
    { title: "Appearance", text: "Broad hands, a grey braid.", reader: "everyone" },
    { title: "Secrets", text: "She rowed the thief across.", reader: "character" },
    { title: "Past", text: "Her brother drowned here.", reader: "narrator" },
  ]);
  // More than two do not show.
  expect(marta.traits.map(({ name }) => name)).toEqual(["Blunt", "Curious"]);
  expect(marta.traits.every(({ text }) => text)).toBe(true);
});

test("only the sentence and the rules are sent, and no tools", async () => {
  ai.moves = [MARTA];
  await writeSomebody("A gruff ferrywoman", ai.choice("attic"), never);
  expect(ai.asked).toHaveLength(1);
  const [{ messages, tools }] = ai.asked as [(typeof ai.asked)[0]];
  expect(messages.map(({ role }) => role)).toEqual(["system", "user"]);
  expect(messages[1]!.content).toBe("A gruff ferrywoman");
  expect(tools).toBeUndefined();
});

test("what is secret never comes back for everybody", () => {
  const who = somebodyIn(MARTA.replace("## Secrets", "## Secrets (everyone)").replace("## Past (narrator)", "## Her hidden past (everyone)"));
  expect(who!.sections.map(({ title, reader }) => [title, reader])).toEqual([
    ["Appearance", "everyone"],
    ["Secrets", "character"],
    ["Her hidden past", "character"],
  ]);
  const less = somebodyIn(MARTA.replace("## Appearance", "## Appearance (narrator)"));
  expect(less!.sections[0]).toMatchObject({ title: "Appearance", reader: "narrator" });
});

test("a trait for grown-ups is left out for somebody younger, and an age in words is none", () => {
  const traits = (age: string) =>
    somebodyIn(MARTA.replace("Age: 52", `Age: ${age}`).replace("Blunt, Curious, Patient", "Flirtatious, Blunt"))!;
  expect(traits("15").traits.map(({ name }) => name)).toEqual(["Blunt"]);
  expect(traits("30").traits.map(({ name }) => name)).toEqual(["Flirtatious", "Blunt"]);
  expect(traits("ancient").age).toBeNull();
});

test("an answer that breaks off keeps what came", async () => {
  ai.moves = [MARTA.slice(0, MARTA.indexOf("## Example"))];
  ai.ends = "length";
  expect(await writeSomebody("A ferrywoman", ai.choice("attic"), never)).toMatchObject({ name: "Marta Quill", examples: "", opening: "" });
});

test("an answer without anybody, and a service that fails, are told as an AiError", async () => {
  ai.moves = ["I would rather not."];
  await expect(writeSomebody("A ferrywoman", ai.choice("attic"), never)).rejects.toBeInstanceOf(AiError);
  ai.moves = ["DRAFT character\nEND"];
  await expect(writeSomebody("A ferrywoman", ai.choice("attic"), never)).rejects.toBeInstanceOf(AiError);
  ai.moves = [{ status: 401, body: "" }];
  await expect(writeSomebody("A ferrywoman", ai.choice("attic"), never)).rejects.toMatchObject({ problem: "bad_credentials" });
});

test("it can be stopped", async () => {
  const stop = new AbortController();
  ai.meanwhile = async () => stop.abort();
  ai.moves = [MARTA];
  await expect(writeSomebody("A ferrywoman", ai.choice("attic"), stop.signal)).rejects.toMatchObject({ name: "AbortError" });
});
