import type { Accent } from "../../src/ui/theme";
import type { Reader } from "../../src/ui/readers";
import scenePicture from "../../src/app/home/pictures/low-season.webp";

/** Everybody and everything here is made up. */
export const scene = scenePicture;
export const title = "The Last Light";
const faces = import.meta.glob<string>("../../src/app/characters/faces/{68,70,72,74,76,77,78,79}.webp", { eager: true, query: "?url", import: "default" });
const face = (number: number) => faces[`../../src/app/characters/faces/${number}.webp`]!;

export type Bond = "family" | "love" | "friends" | "trouble" | "place" | "thing" | "other";
export interface One { id: string; name: string; short: string; line: string; age?: number; src?: string; accent: Accent; place?: boolean; thing?: boolean; you?: boolean; his?: string; him?: string }
/** One side: what `to` is to `from`. */
export interface Tie { id: string; from: string; to: string; what: string; line: string; reader: Reader; bond: Bond; covered?: boolean; along?: boolean }

const she = { his: "her", him: "her" };
const he = { his: "his", him: "him" };
export const all: One[] = [
  { id: "vera", name: "Vera Holm", short: "Vera", age: 29, line: "Keeps the lighthouse, and keeps to herself.", src: face(74), accent: "green", ...she },
  { id: "tobias", name: "Tobias Holm", short: "Tobias", age: 34, line: "Builds boats that nobody has ordered yet.", src: face(77), accent: "orange", ...he },
  { id: "edda", name: "Edda Holm", short: "Edda", age: 58, line: "Runs the Herring House and hears everything.", src: face(76), accent: "teal", ...she },
  { id: "magnus", name: "Magnus Holm", short: "Magnus", age: 81, line: "Kept the light for forty years. Says it was easier then.", src: face(79), accent: "blue", ...he },
  { id: "ines", name: "Ines Duarte", short: "Ines", age: 31, line: "The harbour’s doctor, for people and now and then for goats.", src: face(68), accent: "purple", ...she },
  { id: "astrid", name: "Astrid Voss", short: "Astrid", age: 47, line: "Harbour master. Has a plan for everything, on paper.", src: face(72), accent: "red", ...she },
  { id: "jory", name: "Jory Pell", short: "Jory", age: 20, line: "Mends engines and asks too many questions.", src: face(78), accent: "pink", ...he },
  { id: "henrik", name: "Henrik Holm", short: "Henrik", line: "Only a name. He has no page.", accent: "gray", ...he },
  { id: "sam", name: "Sam Reyes", short: "Sam", age: 27, line: "You. Came for a week and has not said why.", src: face(70), accent: "gold", you: true, his: "their", him: "them" },
  { id: "storm", name: "The storm of ’05", short: "The storm", line: "Took three boats and Henrik Holm.", accent: "gold", thing: true },
  { id: "secret", name: "A secret", short: "A secret", line: "Covered.", accent: "gray" },
  { id: "light", name: "The lighthouse", short: "Lighthouse", line: "At the end of the breakwater.", accent: "gold", place: true },
  { id: "yard", name: "The boatyard", short: "Boatyard", line: "Tar, sawdust and one good stove.", accent: "gold", place: true },
  { id: "house", name: "The Herring House", short: "Herring House", line: "Six rooms to let, soup at seven.", accent: "gold", place: true },
  { id: "office", name: "The harbour office", short: "Office", line: "A desk, a flag and a very loud clock.", accent: "gold", place: true },
];
export const by = (id: string): One => all.find((one) => one.id === id)!;

const tie = (from: string, to: string, bond: Bond, what: string, line: string, reader: Reader = "everyone", covered = false): Tie =>
  ({ id: `${from}-${to}`, from, to, bond, what, line, reader, ...(covered ? { covered } : {}) });

const begin = (): Tie[] => [
  tie("edda", "storm", "thing", "in her past", "She does not speak of it."),
  tie("sam", "house", "place", "lives here", "Paid for a week, in advance."),
  tie("tobias", "yard", "place", "lives here", "In the loft, because the stove is there."),
  tie("tobias", "edda", "family", "mother", "He eats there on Fridays and mends something in return."),
  tie("tobias", "ines", "love", "was married to her", "Three years. He still has her key and hasn’t said so.", "character"),
  tie("ines", "tobias", "love", "was married to him", "It ended well, she says, a little too quickly."),
  tie("ines", "house", "place", "lives here", "The front room, until she finds something better. It has been two years."),
  tie("edda", "tobias", "family", "son", "The one who comes when the roof leaks."),
  tie("edda", "henrik", "family", "husband", "She still lays his place at Christmas."),
  tie("edda", "house", "place", "lives here", "Behind the kitchen, with the door open."),
  tie("magnus", "house", "place", "lives here", "The room with the view of the light."),
  tie("magnus", "henrik", "family", "son", "He taught him to sail, and thinks of that."),
  tie("astrid", "office", "place", "works here", "First to come, last to go."),
  tie("jory", "yard", "place", "works here", "Sweeps, solders and hopes to stay."),
  tie("jory", "tobias", "friends", "boss", "The first who let him finish a sentence."),
];
/** What Keeper writes when it is asked to fill in the rest of Vera's. */
export const written: { id: string; mine: Tie; theirs?: Tie }[] = [
  { id: "light", mine: tie("vera", "light", "place", "lives here", "Two rooms under the lamp. The stairs ring when somebody comes.") },
  { id: "tobias", mine: tie("vera", "tobias", "family", "brother", "Mends what she breaks and never asks."), theirs: tie("tobias", "vera", "family", "sister", "He would still row out for her in any weather.") },
  { id: "edda", mine: tie("vera", "edda", "family", "mother", "They talk every Sunday, and never about the storm."), theirs: tie("edda", "vera", "family", "daughter", "Has her father’s way of not answering.") },
  { id: "henrik", mine: tie("vera", "henrik", "family", "father", "Lost at sea when she was nine. His radio is still on her shelf.") },
  { id: "ines", mine: tie("vera", "ines", "friends", "best friend", "Knows all there is to know, apart from one thing.", "character"), theirs: tie("ines", "vera", "friends", "best friend", "The first one here who asked her to stay for supper.") },
  { id: "storm", mine: tie("vera", "storm", "thing", "in her past", "She was nine, and she was the one who saw the light go out.") },
  { id: "magnus", mine: tie("vera", "magnus", "family", "grandfather", "Taught her the light, and checks it from his window."), theirs: tie("magnus", "vera", "family", "granddaughter", "Does it better than he did. He won’t tell her.", "character") },
  { id: "astrid", mine: tie("vera", "astrid", "trouble", "rival", "Would like a machine in the tower by spring."), theirs: tie("astrid", "vera", "trouble", "rival", "The last keeper on this coast, and proud of it.") },
  { id: "jory", mine: tie("vera", "jory", "family", "half-brother", "She found the letter in the radio. He doesn’t know.", "character", true) },
];

const guest = tie("vera", "sam", "friends", "guest", "Rings the bell at odd hours. She minds less than she says.");

export class Town {
  ties = $state<Tie[]>(begin());
  /** Covered ones that the person has looked at. */
  seen = $state<string[]>([]);
  /** Which of Keeper's are kept or thrown away. */
  drafts = $state<Record<string, "kept" | "gone">>({});
  asked = $state(false);
  of(id: string) { return this.ties.filter(({ from }) => from === id); }
  side(from: string, to: string) { return this.ties.find((one) => one.from === from && one.to === to); }
  hidden(one: Tie | undefined) { return !!one?.covered && !this.seen.includes(one.id); }
  look(id: string) { this.seen.push(id); }
  put(from: string, to: string, change: Partial<Tie>) {
    const now = this.side(from, to);
    if (now) Object.assign(now, change);
    else this.ties.push({ ...tie(from, to, "other", "", ""), ...change });
  }
  drop(from: string, to: string) { this.ties = this.ties.filter((one) => !(one.from === from && one.to === to)); }
  decide(id: string, state: "kept" | "gone" | undefined) {
    const { mine, theirs } = written.find((one) => one.id === id)!;
    this.drop(mine.from, mine.to);
    if (theirs) this.drop(theirs.from, theirs.to);
    if (state === "kept") this.ties.push({ ...mine }, ...(theirs ? [{ ...theirs }] : []));
    if (state) this.drafts[id] = state;
    else delete this.drafts[id];
  }
  you() { if (!this.side("vera", "sam")) this.ties.push({ ...guest }); }
  keepAll() { this.you(); this.asked = true; for (const { id } of written) if (!this.drafts[id]) this.decide(id, "kept"); }
  /** Two sides are one line. What is covered shows only from the one who has it, and without a face. */
  linesFor(eye?: string) {
    const found = new Map<string, { a: string; b: string; bond: Bond; covered: boolean }>();
    for (const one of this.ties) {
      const covered = this.hidden(one);
      if (covered && one.from !== eye) continue;
      const to = covered ? "secret" : one.to;
      const key = [one.from, to].sort().join(" ");
      if (!found.has(key)) found.set(key, { a: one.from, b: to, bond: one.bond, covered });
    }
    return [...found.values()];
  }
}

export const suggested: Record<"people" | "place" | "thing", { what: string; back: string; bond: Bond }[]> = {
  people: [
    { what: "guest", back: "", bond: "friends" },    { what: "brother", back: "sister", bond: "family" }, { what: "sister", back: "sister", bond: "family" },
    { what: "mother", back: "daughter", bond: "family" }, { what: "best friend", back: "best friend", bond: "friends" },
    { what: "in love with him", back: "", bond: "love" }, { what: "rival", back: "rival", bond: "trouble" }, { what: "owes them money", back: "is owed money", bond: "trouble" },
  ],
  thing: [{ what: "in their past", back: "", bond: "thing" }, { what: "owns it", back: "", bond: "thing" }],
  place: [{ what: "lives here", back: "", bond: "place" }, { what: "works here", back: "", bond: "place" }, { what: "grew up here", back: "", bond: "place" }],
};
