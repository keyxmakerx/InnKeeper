import { expect, test } from "vitest";
import { drawsWhole, isNamedIn, isNobody, isRole, meansStory, wantsNew, wantsTelling, withoutNames } from "./words";

test.each([
  "make a new scene with characters",
  "Make a brand new scene with two new characters. Don't look at any of my other scenes or characters. Write the draft now.",
  "Make me a story",
  "create a character",
  "Make me someone who mends clocks",
  "Make me an old miller and his granddaughter who still goes to school",
  "Make me a thief with a secret",
  "I want a new character, a baker who is afraid of bread",
  "Another scene please, in a harbour",
  "Now a second character, her rival",
  "One more person for the crew",
  "Come up with three people for a heist",
  "Make a character: Sister Odile, a nun who brings bread to the prison",
  "write a new scene with a girl called Vera Holt",
  "Make my wife Clara, a baker who is tired of my jokes",
  "Make my little brother Tim",
  "Create my boss, a woman who forgets every name",
])("wants something new: %s", (words) => {
  // A name that is not said to be a new one may be of somebody they have.
  expect(wantsNew(words)).toBe(!words.includes("Odile"));
});

test.each([
  "Make a new scene with Marta in it",
  "Make a new scene with my knight",
  "Write a new scene for this story",
  "Make a change to the character",
  "Write a summary of the story",
  "Give Ivo a scar",
  "Make me a short list of ideas",
  "Make me a map",
  "Write me an opening",
  "Write me a reply",
  "Make me a description of the cellar",
  "Write me an event for tonight",
  "Write me a short, funny poem",
  "Write me an example of how she talks",
  "Make me the old miller",
  "Make my wife older",
  "Make my wife Clara older",
  "Make my brother a baker",
  "Make my knight Tom, a man who sings",
  "Which character is afraid of water?",
  "What is new?",
  "Look for a new character in the library",
  "Mach mir eine neue Szene",
])("may be about something that is there: %s", (words) => {
  expect(wantsNew(words)).toBe(false);
});

test("somebody of the person's is new only if they have nobody of that name", () => {
  const words = "Make my wife Clara, a baker who is tired of my jokes";
  expect(wantsNew(words, ["Ivo"])).toBe(true);
  expect(wantsNew(words, ["Clara Holt"])).toBe(false);
  expect(wantsNew("Make my brother Tim, a friend of Ivo")).toBe(false);
});

test("somebody new may belong to somebody who is only drafted", () => {
  const words = "Another character, the brother of Vera Holt";
  expect(wantsNew(words)).toBe(false);
  expect(wantsNew(withoutNames(words, ["Vera Holt"]))).toBe(true);
  expect(wantsNew(withoutNames(words, ["Vera"]))).toBe(false);
  expect(withoutNames("Verity knows Vera", ["Vera"])).toBe("Verity knows ");
});

test("knows a thing by a word of its name, and not by a common one", () => {
  expect(isNamedIn("Marta Quill", "what does marta’s sister, quill say?")).toBe(true);
  expect(isNamedIn("The Lantern", "Read the LANTERN.")).toBe(true);
  expect(isNamedIn("The Lantern", "Make the new scene")).toBe(false);
  expect(isNamedIn("A new scene", "Make a new scene")).toBe(false);
});

test("a word with a letter behind it is no name", () => {
  expect(["CharacterA", "Friend One", "char 2", "Person B", "Mana", "Charlotte", "Friend"].map(isNobody)).toEqual([true, true, true, true, false, false, false]);
});

test("a role is no name, and a name in small letters is no role", () => {
  const words = "a scene with anna, the director and her young son";
  expect(["Director", "The Director", "son", "Anna", "The Sun"].map((one) => isRole(one, words))).toEqual([true, true, true, false, false]);
  const several = "a scene with a father and his two sons, and a robot called Unit 7";
  expect(["Son 1", "Son_Two", "Father", "Unit 7", "Daughter 1"].map((one) => isRole(one, several))).toEqual([true, true, true, false, false]);
});

test("a name in quotes counts, and one that is to be left alone does not", () => {
  expect(isNamedIn("Marta Quill", "Read “Marta Quill” first")).toBe(true);
  expect(isNamedIn("Marta Quill", 'What does "Marta Quill" want?')).toBe(true);
  expect(isNamedIn("Gable", "Don't read Gable.")).toBe(false);
  expect(isNamedIn("Gable", "Make a scene without looking at Gable")).toBe(false);
  expect(isNamedIn("Marta", "Don’t read Gable, look at Marta")).toBe(true);
  expect(isNamedIn("Marta", "don't use Gable but Marta")).toBe(true);
  expect(isNamedIn("Gable", "Why don't you read Gable?")).toBe(true);
  expect(isNamedIn("Gable", "Gable does not talk like that")).toBe(true);
});

test("knows what small models write instead of a name", () => {
  expect(["Person 2", "name1", "character", "ferryman_son", "New woman"].map(isNobody)).toEqual([true, true, true, true, true]);
  expect(["The Stranger", "Persona", "Vera"].map(isNobody)).toEqual([false, false, false]);
});

test("knows when a whole place is to be drawn", () => {
  for (const words of ["draw the school as it's described", "I want you to draw it like it is described", "Make a map of the city with a university in it", "please redraw the inn from its description"])
    expect(drawsWhole(words), words).toBe(true);
  for (const words of ["draw a river through the map", "move the dorms outside as described", "add a gym", "Is there a map of the city?"])
    expect(drawsWhole(words), words).toBe(false);
});

test.each([
  ["Read my story and tell me what Marta did last", true, true],
  ["What has happened so far?", true, true],
  ["Can you read the story and tell me what to do next?", true, true],
  ["Make a character for the ferryman we met last night", false, true],
  ["Draw the school as in the story", false, true],
  ["Read Vera and make her older", false, false],
  ["Put a well behind the inn", false, false],
])("tells hearing from making, and what means a story: %s", (words, tells, story) => {
  expect([wantsTelling(words), meansStory(words)]).toEqual([tells, story]);
});
