import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Data } from "../data";
import { inShelfOrder, NOWHERE, type Place, readPlaces } from "../chat/shelf";

/** One story of the person's own, as a list needs it. */
export interface Row {
  id: string;
  name: string;
  picture: string | null;
  /** The picture, or else a face from it, so that no story is a blank field. */
  cover: string | null;
  /** Milliseconds since 1970, or 0 if it was never played. */
  played: number;
  place: Place;
  /** Who is in it, by id. */
  cast: readonly string[];
  newest: string | null;
  /** Its place and time are not shown while it is played, or the group has split up and
   * nobody can say here which part of it a message is about. */
  quiet: boolean;
}

/** So far back somebody looks for where the story is. It is said only when it changes. */
const STEPS_BACK = 40;

/** The person's own stories, while a screen shows them. */
export class OwnStories {
  /** The first look is over. */
  ready = $state(false);
  /** Pinned ones first, then the ones played last. */
  rows = $state.raw<readonly Row[]>([]);
  /** How many do not open. */
  unreadable = $state(0);
  /** Where and when the story that was played last is. */
  now = $state.raw<{ story: string; line: string }>();
  private reading = false;
  private again = false;
  private readonly forget: () => void;

  constructor(private readonly data: Data) {
    this.forget = data.subscribe((changes) => {
      const ours = changes.some(({ collection }) => collection === "chat" || collection === "settings");
      if (ours || this.closed) void this.refresh();
    });
    void this.refresh();
  }

  /** The one played last. One in the archive is not gone back to. */
  readonly last = $derived.by(() =>
    this.rows
      .filter(({ place, played }) => !place.archived && played > 0)
      .reduce<Row | undefined>((a, b) => (a && a.played >= b.played ? a : b), undefined),
  );

  close(): void {
    this.forget();
    this.empty();
  }

  private get closed(): boolean {
    return this.data.problem === "closed";
  }

  private empty(): void {
    this.rows = [];
    this.now = undefined;
  }

  /** One reading at a time, and once more if something changed in the meantime. */
  private async refresh(): Promise<void> {
    this.again = true;
    if (this.reading) return;
    this.reading = true;
    try {
      while (this.again) {
        this.again = false;
        await this.read();
      }
    } catch (error) {
      if (!this.closed) throw error;
      this.empty();
    } finally {
      this.reading = false;
    }
  }

  private async read(): Promise<void> {
    if (this.closed) return this.empty();
    const chats = await this.data.list<SavedRoleplay>("chat");
    const open = chats.flatMap((item) => {
      const content = item.state === "open" ? item.content : item.last;
      return content ? [{ ...content, id: item.id }] : [];
    });
    const places = await readPlaces(this.data);
    const rows = await Promise.all(open.map((one) => this.rowOf(one, places.get(one.id) ?? NOWHERE)));
    if (this.closed) return this.empty();
    this.unreadable = chats.length - open.length;
    this.rows = rows.sort(inShelfOrder);
    this.ready = true;
    const { last } = this;
    const line = last && !last.quiet ? await this.whereIs(last) : "";
    if (this.closed) return this.empty();
    this.now = last && { story: last.id, line };
  }

  private async rowOf(chat: SavedRoleplay, place: Place): Promise<Row> {
    const { id, name, picture, cast, newest, stamps, elsewhere } = chat;
    const last = newest ? await this.data.get<SavedMessage>(newest) : undefined;
    return {
      id,
      name,
      picture: picture ?? null,
      cover: picture ?? (await this.faceIn(cast.map(({ piece }) => piece))),
      played: last?.state === "open" ? last.content.written : 0,
      place,
      cast: cast.map(({ piece }) => piece),
      newest,
      quiet: stamps !== "shown" || elsewhere.length > 0,
    };
  }

  private async faceIn(cast: readonly string[]): Promise<string | null> {
    for (const id of cast) {
      const item = await this.data.get<Piece>(id);
      if (item?.state === "open" && item.content.picture) return item.content.picture;
    }
    return null;
  }

  private async whereIs({ newest }: Row): Promise<string> {
    let id = newest;
    for (let step = 0; id && step < STEPS_BACK; step++) {
      const item = await this.data.get<SavedMessage>(id);
      if (item?.state !== "open") return "";
      const { stamp, after } = item.content;
      if (stamp) return [stamp.stamp.place, stamp.stamp.time].filter(Boolean).join(" · ");
      id = after;
    }
    return "";
  }
}
