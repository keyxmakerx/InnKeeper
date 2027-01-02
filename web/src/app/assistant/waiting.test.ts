// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Choice } from "../ai/mine.svelte";
import { loadVault } from "../data/testing";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { modelsOf, Store, WHOLE } from "./testing";
import { wordsFor } from "./waiting";

loadVault();

const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
let ai: PretendAi;
let talk: Talk;

beforeEach(async () => {
  ai = await PretendAi.start();
});
afterEach(() => {
  talk?.close();
  ai.stop();
  vi.unstubAllGlobals();
});

function begin(choice: Choice = ai.choice(HOME)): Talk {
  talk = new Talk({
    data: new Store().data,
    models: modelsOf([choice]),
    has: () => true,
    screen: () => ({ name: "start" }),
    onsignedout: () => {},
  });
  return talk;
}

/** A model at a service on the internet, which our pretend AI answers for. */
function hosted(model: string): Choice {
  const choice = ai.choice(HOME, "RedPill");
  const real = fetch;
  const base_url = "https://api.redpill.ai/v1";
  vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) => real(String(url).replace(base_url, ai.address), init));
  if (!("own" in choice.target)) throw new Error("not ours");
  return { ...choice, target: { own: { ...choice.target.own, base_url, model } } };
}

test("a model that can skip its thoughts is told to", async () => {
  await begin(hosted("phala/deepseek-v4.1-flash")).send("Hello");
  expect(ai.asked[0]).toMatchObject({ reasoning_effort: "none", max_tokens: 6_000 });
});

test("one that always thinks is asked to think little, and has room for it", async () => {
  await begin(hosted("phala/glm-5.3")).send("Hello");
  expect(ai.asked[0]).toMatchObject({ reasoning_effort: "low", max_tokens: 10_000 });
});

test("nothing about thinking is sent where we do not know the model", async () => {
  await begin().send("Hello");
  expect(ai.asked[0]).toMatchObject({ max_tokens: 6_000 });
  expect(ai.asked[0]).not.toHaveProperty("reasoning_effort");
});

test("knows whether the AI thinks or is silent, and when something was last seen", async () => {
  begin();
  let goOn = () => {};
  const hold = () => new Promise<void>((resolve) => (goOn = resolve));
  ai.meanwhile = hold;
  ai.thoughts = "Hm.";
  ai.afterThoughts = hold;
  const sent = talk.send("Hello");
  expect(talk.waiting?.thinks).toBe(false);
  const { since } = talk.waiting!;
  await vi.waitFor(() => expect(ai.asked).toHaveLength(1));
  goOn();
  await vi.waitFor(() => expect(talk.waiting?.thinks).toBe(true));
  // Thoughts are nothing to see.
  expect(talk.waiting!.since).toBe(since);
  goOn();
  await sent;
  expect(talk.said.at(-1)!.text).toBe("Done.");
  expect(talk.waiting).toBeNull();
});

test("says that thoughts took all the room, and can be asked again", async () => {
  begin();
  ai.thoughts = "Hm.";
  ai.ends = "length";
  ai.moves = [""];
  await talk.send("Hello");
  expect(talk.problem).toContain("thought for so long");
  expect([talk.busy, talk.waiting]).toEqual([false, null]);
});

test("a wait of twenty seconds is told, and then each minute", () => {
  const at = (seconds: number, thinks = false, cards = 0) => wordsFor({ since: 0, thinks, cards }, seconds * 1000, "The Attic");
  expect(at(19)).toBeUndefined();
  expect(at(20)).toContain("Keeper has been waiting for The Attic for over 20 seconds.");
  expect(at(59)).toBe(at(20));
  expect(at(60)).toContain("over a minute");
  expect(at(185)).toContain("over 3 minutes");
  expect(at(20, true)).toContain("The AI has been thinking for over 20 seconds.");
  expect(at(20, false, 1)).toContain("Keeper has finished one card and is still writing.");
  expect(at(20, false, 3)).toContain("3 cards");
  // What can be read is there at once, and the buttons on it wait.
  expect(wordsFor({ since: 0, thinks: false, cards: 3, isRead: true }, 0, "The Attic")).toContain("keep it when the answer ends");
});

test("a draft without an end is asked for once more, and alone", async () => {
  begin();
  ai.thoughts = "Hm.";
  ai.halves = 1;
  const vera = { kind: "character", name: "Vera", age: 40, line: "Mends nets.", ...WHOLE };
  ai.moves = ["", { draft: vera }];
  await talk.send("Make me somebody who mends nets");
  expect(ai.asked).toHaveLength(2);
  expect(ai.asked[1]!.messages.at(-1)!.content).toContain("one draft in each answer from now on");
  expect(talk.problem).toBe("");
  expect(talk.drafts.all.map(({ title }) => title)).toEqual(["Vera"]);

  // What came whole before it stays, and it is never asked for a third time.
  ai.halves = 2;
  ai.moves = [{ draft: { ...vera, name: "Nora" } }, "", { draft: { ...vera, name: "Ilse" } }];
  await talk.send("Now make me two other characters, Nora and Ilse");
  expect(ai.asked).toHaveLength(4);
  expect(talk.drafts.all.map(({ title }) => title)).toEqual(["Vera", "Nora"]);
  expect(talk.problem).toContain("did not come to its end");
  expect([talk.busy, talk.waiting]).toEqual([false, null]);

  ai.halves = 2;
  ai.moves = ["", ""];
  await talk.send("Now make me another character");
  expect(ai.asked).toHaveLength(6);
  expect(talk.problem).toContain("did not come to its end");
});
