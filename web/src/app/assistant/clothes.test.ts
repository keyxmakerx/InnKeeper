// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { LedgerChange } from "../../protocol/LedgerChange";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { playInn } from "../chat/testing";
import { loadVault } from "../data/testing";
import { saidOf } from "./missing";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, modelsOf } from "./testing";

loadVault();

let ai: PretendAi;
let talk: Talk;
beforeEach(async () => {
  ai = await PretendAi.start();
});
afterEach(() => {
  talk.close();
  ai.stop();
});

const wears = (whose: string, more: Partial<LedgerChange> = {}): LedgerChange => ({ whose, line: { piece: "Apron" }, now: "worn", secret: false, by_hand: true, ...more });

/** The inn story, in which everybody is at the newest message. */
async function inn() {
  const played = await playInn();
  const { story, data, who } = played;
  const [marta, osric] = [who.Marta.character, who.Osric.character];
  const sam = story.saved!.playing;
  const tell = async (text: string, known: string[], changes: LedgerChange[] = []) => {
    const message = { ...story.message({ from: "narrator", name: "", text, present: { known } }), ledger: { read: 0, changes } };
    await story.save([message], (now) => ({ ...now, newest: message.id }));
  };
  const say = (known: string[], ...changes: LedgerChange[]) => tell("Snow falls.", known, changes);
  await story.save([], (now) => ({ ...now, ledger: { ...now.ledger, runs: "by_itself" } }));
  const [service] = story.saved!.readers;
  if (!service || !("own" in service)) throw new Error("no service");
  talk = new Talk({ data, models: modelsOf([ai.choice(service.own)]), has: () => true, screen: () => ({ name: "play", story: story.id }), onsignedout: () => {} });
  const all = [marta, osric, sam];
  /** Who has no clothes there. */
  const bare = async () => (await talk.lacking()).flatMap(({ id, gaps }) => (gaps.some(({ part }) => part === "clothes") ? [id] : []));
  return { ...played, marta, osric, sam, all, say, tell, bare };
}
const fill = async () => {
  const those = (await talk.lacking()).flatMap((one) => (one.gaps.some(({ part }) => part === "clothes") ? [{ ...one, gaps: one.gaps.filter(({ part }) => part === "clothes") }] : []));
  let isOver = false;
  const filling = talk.fillIn(those).finally(() => (isOver = true));
  while (!isOver) {
    if (talk.question) talk.reply(true);
    await new Promise((done) => setTimeout(done, 5));
  }
  await filling;
  return those;
};

test("clothes are missing only if somebody else's are noted, and only of whoever is there", async () => {
  const { marta, osric, sam, all, say, bare } = await inn();
  await say(all);
  expect(await bare()).toEqual([]);
  await say(all, wears(marta));
  expect((await bare()).sort()).toEqual([osric, sam].sort());
  expect((await talk.lacking()).map(saidOf).join()).toContain("no clothes in the Ledger");
  await say([marta, sam]);
  expect(await bare()).toEqual([sam]);
  expect(ai.asked).toHaveLength(0);
});

test("what somebody notes in the Ledger by hand is seen at once", async () => {
  const { story, marta, osric, sam, all, say, bare } = await inn();
  await say(all, wears(marta));
  expect((await bare()).sort()).toEqual([osric, sam].sort());
  const before = talk.tellings;
  const newest = story.branch.at(-1)!;
  await story.save([{ ...newest, ledger: { ...newest.ledger, changes: [...newest.ledger.changes, wears(osric)] } }], (now) => now);
  // Whoever shows the line looks again at this.
  await vi.waitFor(() => expect(talk.tellings).toBeGreaterThan(before));
  expect(await bare()).toEqual([sam]);
});

test("whoever took off all they wore, or whose line the person fixed, lacks nothing", async () => {
  const { story, marta, osric, sam, all, say, bare } = await inn();
  await say(all, wears(marta), wears(osric));
  await say(all, wears(osric, { now: null }));
  expect(await bare()).toEqual([sam]);
  await story.save([], (now) => ({ ...now, ledger: { ...now.ledger, kept: [{ whose: sam, line: "clothing", how: "removed" }] } }));
  expect(await bare()).toEqual([]);
});

test("what happened without the person changes nothing, whether it is there or not", async () => {
  const { marta, osric, sam, all, say, bare } = await inn();
  await say(all, wears(marta));
  // Behind the back of whom the person plays.
  await say([osric]);
  await say(all);
  const before = await bare();
  expect(before.sort()).toEqual([osric, sam].sort());
  await say([osric], wears(osric, { line: { piece: "Stolen crown" } }));
  await say(all);
  expect((await bare()).sort()).toEqual(before);
  // Nor does a secret that they could not know of.
  await say(all, wears(osric, { line: { piece: "Hidden knife" }, secret: true }));
  expect((await bare()).sort()).toEqual(before);
});

test("a press drafts lines for the Ledger, and only clothes of those people", async () => {
  const { story, marta, osric, sam, all, say, bare } = await inn();
  await say(all, wears(marta));
  const note = (who: string, line: string, now = "worn") => ({ who, line, now });
  ai.moves = [{ correct: { ledger: [note("Osric", "wears grey coat"), note("Osric", "wears boots", "muddy"), note("Osric", "doing", "sleeping"), note("Marta", "wears hat"), note("you", "wears scarf")] } }, "Too much."];
  await fill();
  expect(ai.asked).toHaveLength(1);
  expect(ai.sent).toContain("Missing in the Ledger: what they wear now");
  expect(ai.sent).toContain("Snow falls.");
  const [draft] = answerOf(talk).drafts;
  expect(draft!.fields.map(({ kept }) => (kept && "line" in kept ? [kept.whose, kept.line] : []))).toEqual([
    [osric, { piece: "grey coat" }],
    [osric, { piece: "boots" }],
    [sam, { piece: "scarf" }],
  ]);
  // They wait on the card.
  expect(await bare()).toEqual([]);
  for (const { id } of draft!.fields) await talk.drafts.keep(draft!, id);
  await vi.waitFor(() => expect(story.branch.at(-1)!.ledger.changes).toHaveLength(4));
  expect(await bare()).toEqual([]);
});

test("a press takes along the newest messages, without what is covered", async () => {
  const { marta, osric, all, say, tell } = await inn();
  await say(all, wears(marta));
  await tell("Osric BURIES THE LANTERN in his grey coat.", [osric]);
  await tell("Osric comes back in.", all);
  ai.moves = ["Done."];
  await fill();
  expect(ai.sent).toContain("Osric comes back in.");
  expect(ai.sent).not.toContain("BURIES");
});

test("whoever got clothes once gets no second coat", async () => {
  const { marta, all, say } = await inn();
  await say(all, wears(marta));
  const one = (who: string, coat: string) => ({ correct: { ledger: [{ who, line: `wears ${coat}`, now: "worn" }] } });
  ai.moves = [one("Osric", "grey coat"), { correct: { ledger: [one("Osric", "coat"), one("you", "scarf")].map(({ correct }) => correct.ledger[0]!) } }, "Too much."];
  await fill();
  expect(answerOf(talk).drafts[0]!.fields.map(({ title }) => title.replace(/.*wears /, ""))).toEqual(["grey coat", "scarf"]);
  expect(ai.asked).toHaveLength(2);
});

test("“Leave empty” stands in the story and not on the character, and can be taken back", async () => {
  const { story, store, marta, osric, sam, all, say, bare } = await inn();
  await say(all, wears(marta));
  const those = (await talk.lacking()).map((one) => ({ ...one, gaps: one.gaps.filter(({ part }) => part === "clothes") })).filter(({ gaps }) => gaps.length);
  await talk.leaveEmpty(those);
  await vi.waitFor(() => expect(story.saved!.clothes_left?.toSorted()).toEqual([osric, sam].sort()));
  const item = store.items.get(osric);
  expect(item?.state === "open" && (item.content as Piece)).not.toHaveProperty("left_empty");
  expect(await bare()).toEqual([]);
  await talk.undoEmpty();
  await vi.waitFor(() => expect(story.saved).not.toHaveProperty("clothes_left"));
  expect((await bare()).sort()).toEqual([osric, sam].sort());
});

test("“Leave empty” waits for a message that is being saved, and loses nothing of the story", async () => {
  const { story, data, marta, all, say } = await inn();
  await say(all, wears(marta));
  const those = (await talk.lacking()).map((one) => ({ ...one, gaps: one.gaps.filter(({ part }) => part === "clothes") })).filter(({ gaps }) => gaps.length);
  // Sealing takes a moment.
  const { saveAll } = data;
  data.saveAll = async (drafts) => {
    await new Promise((done) => setTimeout(done, 5));
    return saveAll.call(data, drafts);
  };
  for (const isFirst of [true, false]) {
    const [one, two] = [() => talk.leaveEmpty(those), () => say(all)];
    await Promise.all(isFirst ? [one(), two()] : [two(), one()]);
    const item = await data.get<SavedRoleplay>(story.id);
    const now = item?.state === "open" ? item.content : undefined;
    expect(now?.clothes_left).toHaveLength(2);
    // The newest message is still the newest.
    const after = (await data.list<SavedMessage>("message", story.id)).filter((one) => one.state === "open" && one.content.after === now!.newest);
    expect(after).toEqual([]);
    await talk.undoEmpty();
  }
});

test("a story without the Ledger lacks no clothes", async () => {
  const { story, marta, all, say, bare } = await inn();
  await say(all, wears(marta));
  await story.save([], (now) => ({ ...now, ledger: { ...now.ledger, runs: "off" } }));
  expect(await bare()).toEqual([]);
});

test("a story that changed while the question was open is told as it is now", async () => {
  const { story, marta, osric, all, say, tell } = await inn();
  await say(all, wears(marta));
  const before = story.saved!.newest;
  await tell("Osric DROPS THE LANTERN.", all);
  await story.save([], (now) => ({ ...now, readers: [] }));
  const those = (await talk.lacking()).filter(({ id }) => id === osric).map((one) => ({ ...one, gaps: [{ part: "clothes" as const, title: "" }] }));
  expect(those).toHaveLength(1);
  ai.moves = ["Done."];
  const filling = talk.fillIn(those);
  await vi.waitFor(() => expect(talk.question).toBeTruthy());
  // The person takes the last message back, and then says yes.
  await story.save([], (now) => ({ ...now, newest: before }));
  await new Promise((done) => setTimeout(done, 50));
  talk.reply(true);
  await filling;
  expect(ai.asked.length).toBeGreaterThan(0);
  expect(ai.sent).toContain("Snow falls.");
  expect(ai.sent).not.toContain("DROPS");
});
