import type { Change, Data, Draft, Item } from "../../data";

/**
 * What people call their devices and passkeys. The server knows no names, so
 * they are kept encrypted, one record for each.
 */
interface Named {
  about: "name";
  /** The id of the session or passkey. */
  of: string;
  name: string;
  /** The browser's id of a passkey, to ask for exactly that one. */
  credential?: string;
  /** Tried, and it does not open the vault. */
  only_signs_in?: boolean;
}

export type About = Omit<Named, "about" | "of">;

export interface Store {
  list<T>(collection: "settings"): Promise<Item<T>[]>;
  save(draft: Draft): Promise<string>;
  remove(id: string): Promise<void>;
  subscribe(listener: (changes: Change[]) => void): () => void;
}

export class Names {
  #known = $state.raw<{ id: string; content: Named }[]>([]);
  readonly #store: Store;

  constructor(store: Store | Data) {
    this.#store = store as Store;
  }

  /** Looks now and after every change. Returns how to stop. */
  watch(): () => void {
    void this.read();
    return this.#store.subscribe((changes) => {
      if (changes.some(({ collection }) => collection === "settings")) void this.read();
    });
  }

  async read(): Promise<void> {
    // Without names the page still works, so a store that has closed is no problem.
    const items = await this.#store.list<Partial<Named>>("settings").catch(() => []);
    this.#known = items
      .flatMap((item) =>
        item.state === "open" && item.content.about === "name"
          ? [{ id: item.id, content: item.content as Named }]
          : [],
      )
      // Two devices can each have made one. Both then use the same of the two.
      .sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  of(id: string): About | undefined {
    return this.#known.find(({ content }) => content.of === id)?.content;
  }

  /** The passkey that the browser calls so. */
  byCredential(credential: string): string | undefined {
    return this.#known.find(({ content }) => content.credential === credential)?.content.of;
  }

  async set(of: string, change: Partial<About>): Promise<void> {
    const before = this.#known.find(({ content }) => content.of === of);
    const content = { name: "", ...before?.content, ...change, about: "name", of };
    await this.#store.save({ ...(before && { id: before.id }), collection: "settings", content });
    await this.read();
  }

  /**
   * Forgets the names of everything that `look` no longer finds, such as devices
   * that were signed out. Something named after `look` began is not in its
   * answer, so only names from before count.
   */
  async keepOnly(look: () => Promise<readonly string[]>): Promise<void> {
    await this.read();
    const before = this.#known;
    const there = await look();
    const gone = before.filter(({ content }) => !there.includes(content.of));
    // One that stays is only an entry that nobody sees.
    for (const { id } of gone) await this.#store.remove(id).catch(() => {});
  }
}

/** Such as "Firefox on Linux". Only a guess, from what the browser says of itself. */
export function deviceName(agent = navigator.userAgent, touch = navigator.maxTouchPoints): string {
  const first = (names: [string, RegExp][]) => names.find(([, sign]) => sign.test(agent))?.[0];
  const browser = first([
    ["Edge", /Edg/],
    ["Opera", /OPR\//],
    ["Samsung Internet", /SamsungBrowser/],
    ["Firefox", /Firefox|FxiOS/],
    ["Chrome", /Chrome|CriOS/],
    ["Safari", /Safari/],
  ]);
  const system = first([
    ["an iPhone", /iPhone/],
    // An iPad calls itself a Mac, but no Mac has a touch screen.
    ["an iPad", touch > 1 ? /iPad|Macintosh/ : /iPad/],
    ["Android", /Android/],
    ["Windows", /Windows/],
    ["a Mac", /Macintosh/],
    ["ChromeOS", /CrOS/],
    ["Linux", /Linux/],
  ]);
  if (!browser) return system ? `A browser on ${system}` : "A browser";
  return system ? `${browser} on ${system}` : browser;
}
