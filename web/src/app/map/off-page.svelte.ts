import type { OpenMap } from "../assistant/onmap.svelte";
import type { MapPlace } from "../../protocol/MapPlace";
import type { Data, Draft, Item } from "../data";
import { MapDrafting } from "./drafting.svelte";
import { MapPage, sceneMap } from "./page.svelte";
import { SceneAsStory } from "./scene.svelte";

/** Whose map it is. */
export type MapOf =
  | { story: string }
  /** `unsaved` is what the scene is made of as long as nobody has kept it: itself, its people, its
   * lorebooks and their lore, as they would be saved. It goes before what is stored. */
  | { scene: string; unsaved?: () => readonly Draft[] };

/** How long a change from another device is waited for before something is kept. */
const NEWS_MS = 2000;

/**
 * The map of a story or a scene while its page is not open, for a draft that shows
 * somewhere else. Nothing is saved before `keep`. Close it when nobody shows it any more.
 */
export class OffPageMap implements OpenMap {
  readonly page: MapPage;
  readonly drafting: MapDrafting;
  /** Why not all of it could be kept, for the person. */
  problem = $state<string>();
  /** The person has kept a draft, and nothing was drafted since. */
  isKept = $state(false);

  private constructor(
    private readonly data: Data,
    readonly to: MapOf,
    private readonly scene?: SceneAsStory,
  ) {
    this.page = scene ? sceneMap(data, scene) : new MapPage(data, "story" in to ? to.story : to.scene);
    this.drafting = new MapDrafting(this.page);
  }

  /** Undefined if there is no such story or scene, or if it does not open. */
  static async open(data: Data, to: MapOf): Promise<OffPageMap | undefined> {
    const scene =
      "scene" in to ? new SceneAsStory(data, to.scene, to.unsaved && withUnsaved(data, to.unsaved)) : undefined;
    const map = new OffPageMap(data, to, scene);
    try {
      await map.page.open();
    } catch (error) {
      map.close();
      throw error;
    }
    if (map.page.story.state === "open") return map;
    map.close();
    return undefined;
  }

  close(): void {
    this.page.close();
  }

  /** Reads the scene again, after something that is not saved yet was changed. */
  async renew(): Promise<void> {
    await this.scene?.open();
  }

  // For the assistant

  get of(): string {
    return this.drafting.of;
  }
  get canChange(): boolean {
    return this.drafting.canChange;
  }
  get isDrafted(): boolean {
    return this.drafting.isDrafted;
  }
  get unsure(): boolean {
    return this.drafting.unsure;
  }
  /** Something is on it already. */
  get isBegun(): boolean {
    return this.page.maps.all.length > 0;
  }
  tell(): string {
    return this.drafting.tell();
  }
  tellPlaces(): string {
    return this.drafting.tellPlaces();
  }
  written(): ReturnType<OpenMap["written"]> {
    return this.drafting.written();
  }
  propose: OpenMap["propose"] = (...all) => {
    const done = this.drafting.propose(...all);
    if (done.shown) this.isKept = false;
    return done;
  };

  undescribed(): ReturnType<OpenMap["undescribed"]> {
    return this.drafting.undescribed();
  }
  leavePlain(places: MapPlace[], isPlain: boolean): Promise<boolean> {
    return this.drafting.leavePlain(places, isPlain);
  }

  // For the person

  /** A place that was only a name has a page now, and stays where it lies. Open the map before
   * that page is saved. */
  async hasPage(place: MapPlace, piece: string): Promise<void> {
    await this.page.becomes(place, piece);
  }

  get draft(): MapDrafting["draft"] {
    return this.drafting.draft;
  }

  /** The person's own press, and nothing else, may call this. What was changed elsewhere
   * meanwhile stays, and the draft goes on top of it. A scene has to be saved before
   * its map, or together with it: see `toSave`. */
  async keep(): Promise<boolean> {
    const { data, page, drafting } = this;
    const wait = new Promise((resolve) => setTimeout(resolve, NEWS_MS));
    await Promise.race([data.sync().catch(() => undefined), wait]);
    await page.maps.flush();
    if (!drafting.draft || !(await data.get(this.of))) return false;
    page.problem = undefined;
    drafting.keep();
    await page.maps.flush();
    this.problem = page.maps.failed ? "The map could not be saved on this device." : page.problem;
    this.isKept = !page.maps.failed;
    page.finish();
    return this.isKept;
  }

  get byOthers(): boolean {
    return this.drafting.byOthers;
  }

  /** The same as records, for whoever saves a new scene, so that all of it is one save.
   * Say `kept` once it is. If `byOthers`, the scene needs `drafted_from_outside` in it. */
  toSave(): Draft[] {
    return this.drafting.toSave();
  }
  kept(): void {
    this.drafting.drop();
    this.page.finish();
    this.isKept = true;
  }

  /** Gives back the words that asked for the draft. */
  drop(): string {
    const asked = this.drafting.drop();
    this.page.finish();
    return asked;
  }
}

/** The store as if these were in it already. */
function withUnsaved(data: Data, unsaved: () => readonly Draft[]): Pick<Data, "get" | "list"> {
  const itemOf = <T>({ id, collection, parent, content }: Draft): Item<T> => ({
    id: id!,
    collection,
    parent: parent ?? null,
    synced: false,
    state: "open",
    content: content as T,
  });
  return {
    async get<T>(id: string) {
      const draft = unsaved().find((one) => one.id === id);
      return draft ? itemOf<T>(draft) : data.get<T>(id);
    },
    async list<T>(collection: Draft["collection"], parent: string | null = null) {
      const stored = await data.list<T>(collection, parent);
      const drafts = unsaved().filter((one) => one.id);
      const ids = new Set(drafts.map(({ id }) => id));
      const here = drafts.filter((one) => one.collection === collection && (one.parent ?? null) === parent);
      return [...stored.filter(({ id }) => !ids.has(id)), ...here.map((one) => itemOf<T>(one))];
    },
  };
}
