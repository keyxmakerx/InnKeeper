import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { StoryColours } from "../../protocol/StoryColours";
import { countingLevel, hasMinors, isPlayedWithOthers } from "../characters/level";
import type { Data } from "../data";
import { inShelfOrder, NOWHERE, type Place, readPlaces } from "../chat/shelf";
import { isStampHere } from "../chat/stamps";

/** One story of the person's own, as a list needs it. */
export interface Row {
  id: string;
  name: string;
  picture: string | null;
  /** The picture, or else a face from it, so that no story is a blank field. */
  cover: string | null;
  /** The colours that somebody picked for it by hand. */
  colours: StoryColours | null;
  /** How openly it is told, where that was chosen and counts. */
  level: LibraryLevel | null;
  /** Milliseconds since 1970, or 0 if it was never played. */
  played: number;
  place: Place;
  /** Who is in it, by id. */
  cast: readonly string[];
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
  /** The screen is gone, perhaps while something was still being read for it. */
  private over = false;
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
    this.over = true;
    this.forget();
    this.empty();
  }

  private get closed(): boolean {
    return this.over || this.data.problem === "closed";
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
    const chat = open.find(({ id }) => id === last?.id);
    const line = chat ? await this.whereIs(chat) : "";
    if (this.closed) return this.empty();
    this.now = last && { story: last.id, line };
  }

  private async rowOf(chat: SavedRoleplay, place: Place): Promise<Row> {
    const { id, name, picture, cast, newest } = chat;
    const last = newest ? await this.data.get<SavedMessage>(newest) : undefined;
    return {
      id,
      name,
      picture: picture ?? null,
      cover: picture ?? (await this.faceIn(cast.map(({ piece }) => piece))),
      colours: chat.colours,
      level: await this.levelOf(chat),
      played: last?.state === "open" ? last.content.written : 0,
      place,
      cast: cast.map(({ piece }) => piece),
    };
  }

  private async levelOf(chat: SavedRoleplay): Promise<LibraryLevel | null> {
    const { id, level, cast, personas } = chat;
    if (!level || isPlayedWithOthers(chat)) return null;
    if (level === "sfw") return level;
    const people = [...cast.map(({ piece }) => piece), ...personas.map((one) => one.id)];
    const pieces = await Promise.all(people.map((one) => this.data.get<Piece>(one)));
    // Somebody can be younger in this story than elsewhere.
    const own = await this.data.list<OwnPiece>("own", id);
    const ages = [
      ...pieces.flatMap((item) => (item?.state === "open" ? [item.content] : [])),
      ...own.flatMap((item) => (item.state === "open" && "piece" in item.content.now ? [item.content.now.piece] : [])),
    ];
    return countingLevel(level, hasMinors(ages));
  }

  private async faceIn(cast: readonly string[]): Promise<string | null> {
    for (const id of cast) {
      const item = await this.data.get<Piece>(id);
      if (item?.state === "open" && item.content.picture) return item.content.picture;
    }
    return null;
  }

  /** Nothing if it is not shown while the story is played, or if the group has split up
   * and nobody can say here which part of it a message is about. What is covered there,
   * because nobody of the person's own was with them, is not told here either. */
  private async whereIs(chat: SavedRoleplay): Promise<string> {
    if (chat.stamps !== "shown" || chat.elsewhere.length > 0) return "";
    const isHere = isStampHere(chat);
    let id = chat.newest;
    for (let step = 0; id && step < STEPS_BACK; step++) {
      const item = await this.data.get<SavedMessage>(id);
      if (item?.state !== "open") return "";
      const { stamp, after } = item.content;
      if (stamp && isHere(item.content)) return [stamp.stamp.place, stamp.stamp.time].filter(Boolean).join(" · ");
      id = after;
    }
    return "";
  }
}
