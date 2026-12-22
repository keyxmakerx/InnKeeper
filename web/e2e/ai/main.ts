// Gives the browser tests the real AI module and its page. Built only for those
// tests and never part of the app.
import { mount } from "svelte";
import type { Item } from "../../src/app/data";
import * as ai from "../../src/app/ai";
import { Models, type Records } from "../../src/app/ai/mine.svelte";
import { keepCount, Uses } from "../../src/app/ai/uses.svelte";
import Page from "./Page.svelte";

declare global {
  interface Window {
    ai: typeof ai;
  }
}

window.ai = ai;

/** Records without encryption, which last as long as the tab. */
function records(): Records {
  const all = new Map<string, Item>(JSON.parse(sessionStorage.getItem("records") ?? "[]"));
  const listeners = new Set<Parameters<Records["subscribe"]>[0]>();
  const changed = (item: Item) => {
    sessionStorage.setItem("records", JSON.stringify([...all]));
    for (const listener of listeners) listener([item]);
  };
  return {
    list: async <T>(collection: Item["collection"]) =>
      [...all.values()].filter((item) => item.collection === collection) as Item<T>[],
    save: async ({ id = crypto.randomUUID(), collection, content }) => {
      const item: Item = { id, collection, parent: null, synced: true, state: "open", content };
      all.set(id, item);
      changed(item);
      return id;
    },
    remove: async (id) => {
      const item = all.get(id);
      all.delete(id);
      if (item) changed(item);
    },
    problem: null,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

if (location.hash === "#page") {
  const all = records();
  keepCount(all, 0);
  mount(Page, { target: document.body, props: { models: new Models(all), uses: new Uses(all) } });
}
