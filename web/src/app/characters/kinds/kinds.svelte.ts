import { EngineError, openKind } from "../../../engine";
import type { Kind } from "../../../protocol/Kind";
import type { Data } from "../../data";
import { merge, same } from "../story/merge";

/** The kinds that the user made, by name, for as long as a page needs them. */
export class Kinds {
  all = $state.raw<readonly Kind[]>([]);
  private closed = false;
  private asked = 0;
  private readonly unsubscribe: () => void;

  constructor(private readonly data: Data) {
    this.unsubscribe = data.subscribe((changes) => {
      if (data.problem === "closed") this.close();
      else if (changes.some(({ collection }) => collection === "kind")) void this.load();
    });
  }

  /** Does nothing if the store has closed. */
  async load(): Promise<void> {
    const mine = ++this.asked;
    try {
      const found = await this.data.list("kind");
      // Another load may have begun since, and knows more.
      if (this.closed || mine !== this.asked) return;
      this.all = found
        .flatMap((item) => (item.state === "open" ? (opened(item.content) ?? []) : []))
        .sort((one, two) => one.name.localeCompare(two.name, undefined, { numeric: true }));
    } catch (error) {
      if (!this.closed && this.data.problem !== "closed") throw error;
    }
  }

  /** `before` is what the form began with, if the kind is not new. */
  async save(kind: Kind, before?: Kind): Promise<void> {
    const item = before && (await this.data.get(kind.id));
    const now = item?.state === "open" ? opened(item.content) : undefined;
    const content = before && now && !same(now, before) ? merge(before, kind, now) : kind;
    await this.data.save({ id: kind.id, collection: "kind", parent: null, content });
    await this.load();
  }

  async remove(id: string): Promise<void> {
    await this.data.remove(id);
    await this.load();
  }

  close(): void {
    this.closed = true;
    this.unsubscribe();
    this.all = [];
  }
}

/** Undefined if a newer version of the app wrote it. */
function opened(content: unknown): Kind | undefined {
  try {
    return openKind(content);
  } catch (error) {
    if (error instanceof EngineError) return undefined;
    throw error;
  }
}
