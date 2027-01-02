import { flushSync } from "svelte";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { OfferedModel } from "../../protocol/OfferedModel";
import type { Item } from "../data";
import { readerOf, stream } from "./index";
import { labelOf, Models, type MyService, type Records } from "./mine.svelte";

const service = (id: string, name: string, models = ["small"]): MyService => ({
  id,
  name,
  kind: "openai_compatible",
  base_url: "http://localhost:1/v1",
  key: null,
  no_retention: true,
  models: models.map((id) => ({ id, name: id, context_tokens: null })),
});

const S1 = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
const S2 = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a12";

const settings = (id: string, content: unknown): Item => ({
  id,
  collection: "settings",
  parent: null,
  synced: true,
  state: "open",
  content,
});

/** Records that take a moment, as the real ones do. */
function memory(...start: Item[]) {
  const all = new Map(start.map((item) => [item.id, item]));
  const listeners = new Set<Parameters<Records["subscribe"]>[0]>();
  const soon = () => new Promise((resolve) => setTimeout(resolve, 1));
  const records: { -readonly [Part in keyof Records]: Records[Part] } = {
    problem: null,
    list: async <T>(collection: Item["collection"]) => {
      const found = [...all.values()].filter((item) => item.collection === collection);
      await soon();
      return found as Item<T>[];
    },
    save: async ({ id = "new", collection, content }) => {
      await soon();
      const item: Item = { id, collection, parent: null, synced: false, state: "open", content };
      all.set(id, item);
      for (const listener of listeners) listener([item]);
      return id;
    },
    remove: async (id) => {
      all.delete(id);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const close = () => {
    records.problem = "closed";
    for (const listener of listeners) listener([]);
  };
  return { records, all, close };
}

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("[]"));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 60));

test("quick changes are all kept", async () => {
  const { records, all } = memory();
  const models = new Models(records);
  await settled();
  models.put(service(S1, "Attic", []));
  for (let count = 1; count <= 5; count += 1) {
    models.put(service(S1, "Attic", ["a", "b", "c", "d", "e"].slice(0, count)));
    await new Promise((resolve) => setTimeout(resolve, count % 3));
  }
  await settled();
  expect(models.services[0]?.models).toHaveLength(5);
  expect(all.get(S1)).toMatchObject({ content: { models: { length: 5 } } });
  models.close();
});

test("the default stays what it was, and is never replaced by itself", async () => {
  const { records } = memory();
  const models = new Models(records);
  await settled();
  expect(models.default).toBeNull();
  models.put(service(S1, "Yard"));
  models.put(service(S2, "Attic"));
  await settled();
  flushSync();
  expect(models.choices.map(({ service }) => service)).toEqual(["Attic", "Yard"]);
  expect(models.default).toEqual({ service: { own: S1 }, model: "small" });
  models.remove(S1);
  await settled();
  expect(models.default).toBeNull();
  models.close();
});

test("a move that cannot be saved keeps the old service", async () => {
  const { records, all } = memory();
  const models = new Models(records);
  await settled();
  models.put({ ...service(S1, "Attic"), key: "sk-old" });
  await settled();
  const { save } = records;
  records.save = async () => {
    throw new Error("full");
  };
  models.move(S1, { ...service(S2, "Attic"), base_url: "http://localhost:2/v1" });
  await settled();
  expect(models.unsaved).toBe(true);
  expect(all.get(S1)).toMatchObject({ content: { key: "sk-old" } });
  expect(all.has(S2)).toBe(false);
  records.save = save;
  models.close();
});

test("nothing is left once the store has closed", async () => {
  const { records, close } = memory();
  const models = new Models(records);
  await settled();
  models.put(service(S1, "Attic"));
  await settled();
  // One of these is still being read when the store closes.
  models.setDefault({ service: { own: S1 }, model: "small" });
  await new Promise((resolve) => setTimeout(resolve, 1));
  close();
  expect(models.closed).toBe(true);
  await settled();
  expect(models.services).toEqual([]);
  expect(models.default).toBeNull();
});

test("a model that only directs scenes is not offered for writing", async () => {
  const mine = service(S1, "Attic", ["tiny", "small"]);
  mine.models[0]!.purpose = "decisions";
  const models = new Models(memory().records);
  await settled();
  models.put(mine);
  expect(models.choices.map(({ ref }) => ref.model)).toEqual(["small"]);
  expect(models.default?.model).toBe("small");
  const [tiny] = models.deciders;
  expect(tiny && models.find(tiny.ref)?.name).toBe("tiny");
  // The model of all replies, until its purpose was changed.
  models.setDefault(models.choices[0]!.ref);
  models.put({ ...mine, models: mine.models.map((m) => ({ ...m, purpose: "decisions" })) });
  flushSync();
  expect(models.default).toBeNull();
  models.close();
});

test("two devices that each chose a default end up with the same one", async () => {
  const choice = (model: string) => ({ about: "ai", default_model: { service: { own: S1 }, model } });
  const { records, all } = memory(
    settings("b", choice("b")),
    settings("0", { about: "looks" }),
    settings("a", choice("a")),
  );
  const models = new Models(records);
  await settled();
  models.put(service(S1, "Attic", ["a", "b"]));
  await settled();
  expect(models.default?.model).toBe("a");
  models.setDefault({ service: { own: S1 }, model: "b" });
  await settled();
  expect([...all.keys()].sort()).toEqual(["0", S1, "a", "b"]);
  expect(all.get("a")).toMatchObject({ content: { default_model: { model: "b" } } });
  models.close();
});

test("a roleplay is asked again once a service has another address", async () => {
  const { records, all } = memory();
  const models = new Models(records);
  await settled();
  models.put(service(S1, "Attic"));
  const stored = { service: { own: S1 }, model: "small" };
  const agreed = [readerOf(models.find(stored)!.target)];
  models.put({ ...service(S1, "Loft"), key: "sk-new" });
  expect(agreed).toContainEqual(readerOf(models.find(stored)!.target));

  expect(() => models.put({ ...service(S1, "Loft"), base_url: "http://localhost:2/v1" })).toThrow();
  expect(models.find(stored)).toBeDefined();
  models.move(S1, { ...service(S2, "Loft"), base_url: "http://localhost:2/v1" });
  await settled();
  expect([...all.keys()]).not.toContain(S1);
  expect(models.find(stored)).toBeUndefined();
  // The default follows it, which allows nothing yet.
  const { target } = models.find(models.default!)!;
  const reply = stream(target, { messages: [], params: {} }, agreed);
  await expect(reply.next()).rejects.toMatchObject({ problem: "not_agreed" });
  models.close();
});

test("what is set for a model follows its service, and goes with it", async () => {
  const { records, all } = memory();
  const models = new Models(records);
  await settled();
  const ref = (own: string, model = "small") => ({ service: { own }, model });
  models.put(service(S1, "Attic", ["small", "large"]));
  models.tune(ref(S1), { temperature: 0.5 });
  models.tune(ref(S1), { temperature: 0.7, stop: ["\nSam:"] });
  models.tune(ref(S1, "large"), { top_k: 5 });
  models.tune(ref(S1, "large"), {});
  await settled();
  // As read again from what is saved.
  const again = new Models(records);
  await settled();
  expect(again.tuningOf(ref(S1))).toEqual({ temperature: 0.7, stop: ["\nSam:"] });
  expect(again.tuningOf(ref(S1, "large"))).toBeNull();
  expect(again.default).toEqual(ref(S1));
  again.close();

  models.move(S1, { ...service(S2, "Attic"), base_url: "http://localhost:2/v1" });
  await settled();
  expect(models.tuningOf(ref(S1))).toBeNull();
  expect(models.tuningOf(ref(S2))).toMatchObject({ temperature: 0.7 });
  models.remove(S2);
  await settled();
  const kept = [...all.values()].filter(({ collection }) => collection === "settings");
  expect(kept).toMatchObject([{ content: { about: "ai", tuned: [] } }]);
  models.close();
});

test("the assistant keeps its own model, and falls back to the default once that is gone", async () => {
  const { records } = memory();
  const models = new Models(records);
  await settled();
  const ref = (own: string, model: string) => ({ service: { own }, model });
  models.put(service(S1, "Attic", ["small", "large"]));
  expect(models.keeper).toBeNull();
  models.setKeeper(ref(S1, "large"));
  models.move(S1, { ...service(S2, "Attic", ["small", "large"]), base_url: "http://localhost:2/v1" });
  await settled();
  // As read again from what is saved.
  const again = new Models(records);
  await settled();
  expect(again.keeper).toEqual(ref(S2, "large"));
  expect(again.default).toEqual(ref(S2, "small"));
  // Setting something else leaves it alone.
  again.setDefault(ref(S2, "large"));
  await settled();
  expect(models.keeper).toEqual(ref(S2, "large"));
  again.put({ ...service(S2, "Attic"), base_url: "http://localhost:2/v1" });
  expect(again.keeper).toBeNull();
  again.setKeeper(null);
  await settled();
  expect(models.keeper).toBeNull();
  models.close();
  again.close();
});

test("a job goes to what the user picked, then to what the admin begins with", async () => {
  const { records, all } = memory();
  const models = new Models(records);
  await settled();
  const offer = (id: string, purpose: OfferedModel["purpose"], starts_as: OfferedModel["starts_as"]) => ({
    id,
    reader: S2,
    service_name: "Attic",
    local: false,
    name: id,
    purpose,
    context_tokens: null,
    explicit_allowed: true,
    accepts: { settings: [], tools: true, tools_note: null, low_saves: false, thinks_first: false, can_skip_thinking: false, low_for_replies: false },
    starts_as,
  });
  const theirs = (model: string) => ({ service: { global: S2 }, model });
  const mine = (model: string) => ({ service: { own: S1 }, model });
  const ticked = { ...offer("ticked", "chat", []), name: "Ticked" };
  const one = { target: { global: ticked }, name: "Ticked", service: "Attic" };
  expect(labelOf(one)).toBe("Ticked, Attic, explicit stories allowed");
  const without = { global: { ...ticked, explicit_allowed: false } };
  expect(labelOf({ ...one, target: without })).toBe("Ticked, Attic");
  const jobs = ["keeper", "director", "background", "pictures"] as const;
  for (const job of jobs) expect(models.forJob(job)).toBeUndefined();

  models.offered = [
    offer("first", "chat", []),
    offer("writer", "chat", ["story", "keeper"]),
    offer("tiny", "decisions", ["director"]),
    offer("quick", "chat", ["background"]),
    offer("brush", "pictures", ["pictures"]),
  ];
  expect(models.default).toEqual(theirs("writer"));
  expect(models.keeper).toEqual(theirs("writer"));
  expect(models.forJob("director")?.ref).toEqual(theirs("tiny"));
  expect(models.forJob("background")?.ref).toEqual(theirs("quick"));
  expect(models.forJob("pictures")?.ref).toEqual(theirs("brush"));

  // Somebody with a default model of their own is not moved to the admin's service.
  models.setDefault(theirs("first"));
  expect(models.beginning("keeper")).toBeUndefined();
  expect(models.keeper).toBeNull();
  models.setDefault(null);
  expect(models.keeper).toEqual(theirs("writer"));

  // Adding a service is no reason to keep the admin's choice as one's own.
  models.put(service(S1, "Home", ["small", "large"]));
  models.pick("director", mine("small"));
  models.pick("background", null);
  await settled();
  const [saved] = [...all.values()].filter(({ collection }) => collection === "settings");
  expect(saved).toMatchObject({ state: "open" });
  expect(saved && "content" in saved && saved.content).toEqual({
    about: "ai",
    default_model: null,
    director_model: mine("small"),
    background_model: null,
    tuned: [],
  });
  const again = new Models(records);
  await settled();
  again.offered = models.offered;
  // An ordinary model can direct too.
  expect(again.forJob("director")?.ref).toEqual(mine("small"));
  expect(again.pickedFor("background")).toBeNull();
  expect(again.forJob("background")).toBeUndefined();
  expect(again.pickedFor("pictures")).toBeUndefined();

  // One that was picked and is gone is not replaced by anybody's.
  again.remove(S1);
  expect(again.forJob("director")).toBeUndefined();
  again.pick("director", undefined);
  expect(again.forJob("director")?.ref).toEqual(theirs("tiny"));
  models.close();
  again.close();
});

/** One model of the admin's that writes. */
const offered = (starts_as: OfferedModel["starts_as"]): OfferedModel => ({
  id: "theirs",
  reader: S3,
  service_name: "Inn",
  local: false,
  name: "theirs",
  purpose: "chat",
  context_tokens: null,
  explicit_allowed: true,
  accepts: { settings: [], tools: true, tools_note: null, low_saves: false, thinks_first: false, can_skip_thinking: false, low_for_replies: false },
  starts_as,
});
const S3 = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a13";
const own = (model: string, id = S1) => ({ service: { own: id }, model });
const admins = { service: { global: S3 }, model: "theirs" };

/** A person with these models of the admin's, and what is saved of theirs. */
async function person(starts_as: OfferedModel["starts_as"], ...start: Item[]) {
  const { records } = memory(...start);
  const models = new Models(records);
  await settled();
  models.offered = [offered(starts_as)];
  /** The default as another tab reads it. */
  const saved = async () => {
    await settled();
    const again = new Models(records);
    await settled();
    again.offered = models.offered;
    again.close();
    return again.default;
  };
  return { models, saved };
}

test.each([[[]], [["story"]]] as OfferedModel["starts_as"][][])(
  "a service added for the stories writes them, where the admin's begins with %j",
  async (starts_as) => {
    const { models, saved } = await person(starts_as);
    expect(models.default).toEqual(admins);
    // Its models are picked after it was added.
    models.addForStories(service(S1, "Home", []));
    expect(models.default).toEqual(admins);
    models.put(service(S1, "Home", ["b"]));
    models.put(service(S1, "Home", ["b", "a"]));
    expect(models.default).toEqual(own("b"));
    expect(await saved()).toEqual(own("b"));
    // Not the one that turned out to only direct scenes.
    const next = service(S1, "Home", ["b", "a"]);
    next.models[0]!.purpose = "decisions";
    models.put(next);
    expect(models.default).toEqual(own("a"));
    // Nor one at an address that is not used any more.
    models.move(S1, { ...service(S2, "Home", ["a", "c"]), base_url: "http://localhost:2/v1" });
    expect(models.default).toEqual(own("a", S2));
    models.put({ ...service(S2, "Home", ["c"]), base_url: "http://localhost:2/v1" });
    expect(models.default).toEqual(own("c", S2));
    // Whoever takes it away at once has what they had before.
    models.remove(S2);
    expect(models.default).toEqual(admins);
    expect(await saved()).toEqual(admins);
    models.close();
  },
);

test.each([[[]], [["story"]]] as OfferedModel["starts_as"][][])(
  "a service that is not for the stories leaves the admin's, where it begins with %j",
  async (starts_as) => {
    const { models, saved } = await person(starts_as);
    models.put(service(S1, "Home", []));
    models.put(service(S1, "Home", ["a"]));
    expect(models.default).toEqual(admins);
    expect(await saved()).toEqual(admins);
    models.close();
  },
);

test("a default from before gives way only to a service that is for the stories", async () => {
  const { models, saved } = await person(
    ["story"],
    settings("0", { about: "ai", default_model: admins }),
  );
  expect(models.chosenDefault).toEqual(admins);
  models.put(service(S1, "Home", ["a"]));
  expect(await saved()).toEqual(admins);
  models.addForStories(service(S2, "Yard", ["c"]));
  expect(await saved()).toEqual(own("c", S2));
  // Picked by hand, so the service has no say in it any more.
  models.setDefault(own("a"));
  models.put(service(S2, "Yard", ["d", "c"]));
  expect(await saved()).toEqual(own("a"));
  models.close();
});

test("a service that makes pictures or only directs settles nothing about who writes", async () => {
  const { models, saved } = await person([]);
  for (const [id, purpose] of [[S1, "pictures"], [S2, "decisions"]] as const) {
    const one = service(id, purpose);
    one.models[0]!.purpose = purpose;
    models.put(one);
  }
  await settled();
  expect(models.chosenDefault).toBeUndefined();
  expect(await saved()).toEqual(admins);
  // Marked as for the stories before it was clear what it does.
  models.addForStories(service(S3, "Tiny", []));
  const tiny = service(S3, "Tiny");
  tiny.models[0]!.purpose = "decisions";
  models.put(tiny);
  expect(models.chosenDefault).toBeUndefined();
  models.close();
});
