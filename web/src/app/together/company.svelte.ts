import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Player } from "../../ui/Players.svelte";
import { Pictures } from "../chat/pictures.svelte";
import type { Data } from "../data";
import type { Room } from "./room.svelte";
import type { Seated } from "./table.svelte";

/** Everybody in an open shared story, with the faces of whom they play. */
export class Company {
  private own = $state.raw<Piece>();
  private pieces = $state.raw<ReadonlyMap<string, Piece>>(new Map());
  private readonly pictures: Pictures;
  private readonly stop: () => void;
  private closed = false;

  constructor(readonly room: Room) {
    // It takes only `loadPicture`.
    this.pictures = new Pictures(room.store as unknown as Data);
    this.stop = room.store.subscribe(() => void this.look());
    void this.look();
    $effect(() => {
      // Somebody's persona arrives after they do.
      if (room.table.people.some(({ persona }) => persona && !this.pieces.has(persona))) void this.look();
    });
  }

  close(): void {
    this.closed = true;
    this.stop();
    this.pictures.close();
  }

  private async look(): Promise<void> {
    const { room } = this;
    const chat = room.role === "host" ? room.book.now.chat : room.store.id;
    const item = await room.store.get<SavedRoleplay>(chat);
    if (item?.state !== "open") return;
    const { personas, playing } = item.content;
    const here = room.role === "host" ? (await room.store.people())?.pieces : undefined;
    const found = await Promise.all(personas.map(async ({ id }) => {
      if (here) return here.get(id);
      const one = await room.store.get<Piece>(id);
      return one?.state === "open" ? one.content : undefined;
    }));
    if (this.closed) return;
    this.pieces = new Map(found.flatMap((one) => (one ? [[one.id, one] as const] : [])));
    this.own = this.pieces.get(playing);
    this.pictures.want([...this.pieces.values()].map(({ picture }) => picture));
  }

  private faceOf(piece: Piece | undefined) {
    return { name: piece?.name || "somebody new", src: this.pictures.src(piece?.picture), accent: piece?.accent ?? undefined };
  }

  /** Whom this person plays. */
  get self() {
    return this.faceOf(this.own);
  }

  /** The faces of whom these play. */
  faces(people: readonly Seated[]) {
    return people.map(({ persona }) => this.faceOf(this.pieces.get(persona ?? "")));
  }

  readonly players: Player[] = $derived.by(() => {
    const { room } = this;
    const me: Player = {
      id: room.shared.player,
      name: room.book.now.called,
      persona: this.self,
      host: room.role === "host",
      self: true,
      now: "here",
    };
    const others = room.table.people.map((one, at): Player => ({
      id: one.player,
      name: one.called,
      persona: this.faces(room.table.people)[at]!,
      host: one.host,
      now: one.writing ? "writing" : one.here ? "here" : "away",
    }));
    const host = others.filter((one) => one.host);
    return [...host, me, ...others.filter((one) => !one.host)];
  });

  get host(): string {
    const { room } = this;
    return room.role === "host" ? room.book.now.called : room.book.now.by;
  }
}
