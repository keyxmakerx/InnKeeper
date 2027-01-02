import type { MapQuestion } from "../../engine/types/MapQuestion";
import type { Whereabouts } from "../../engine/types/Whereabouts";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { MapOthers } from "../map/page.svelte";
import { shareTurns } from "../chat/one-by-one";
import { isPerson } from "../chat/story.svelte";
import type { Data } from "../data";
import { together } from "../vault";
import type { HostBook } from "./book";
import { personaIn } from "./host";
import { seedOf } from "./maps";
import type { PlayerStore } from "./player";

/**
 * People walk to a place, stay for a while and go home. How long they stay is drawn from
 * the ids of the message and of the person. What the players are told of it is worked out
 * with the shared ids, so the host's own map takes those too.
 */
class SameWalk {
  private ids = $state.raw<Readonly<Record<string, string>>>({});
  private readonly asked = new Set<string>();

  constructor(private readonly nameFor: (what: "cast" | "message", id: string) => Promise<string>) {}

  /** Those that are known by now. The others follow in a moment, and then the map is
   * drawn again. */
  take(what: "cast" | "message", ids: Iterable<string>): Readonly<Record<string, string>> {
    const fresh = [...ids].filter((id) => !this.asked.has(id));
    if (fresh.length > 0) {
      for (const id of fresh) this.asked.add(id);
      void Promise.all(fresh.map(async (id) => [id, await this.nameFor(what, id)] as const)).then((named) => {
        this.ids = { ...this.ids, ...Object.fromEntries(named) };
      });
    }
    return this.ids;
  }
}

const isFrom = ({ from }: SavedMessage, personas: ReadonlySet<string>) => isPerson(from) && personas.has(from.persona);

/** For the host's own map. It needs no connection. */
export async function hostsMap(book: { now: HostBook }, me: together.Me): Promise<MapOthers> {
  const nameFor = async (seed: string) => (await together.ownId(me, seed)).id;
  const shared_seed = await seedOf(nameFor);
  const walk = new SameWalk((what, id) => nameFor(`${what}/${id}`));
  return {
    asked: (messages, people) => {
      const theirs = new Set(book.now.people.flatMap(({ persona }) => (persona ? [persona.id] : [])));
      const own = messages.filter((one) => !isFrom(one, theirs)).map(({ id }) => id);
      walk.take("cast", people);
      return { shared_ids: walk.take("message", own), shared_seed };
    },
  };
}

/** The host's own records with the personas of the others among them, which have none. */
export function withPlayers(data: Data, book: { now: HostBook }): Data {
  const its = new Proxy(data, {
    get(target, key) {
      if (key === "get") {
        return async (id: string) => personaIn(book.now, id) ?? (await target.get(id));
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? (value.bind(target) as unknown) : value;
    },
  });
  shareTurns(its, data);
  return its;
}

/** For the map of somebody who plays in it. Usual places stay with the host, so nothing
 * here is drawn by lot. */
export class PlayersMap implements MapOthers {
  readonly guest = true;
  private told = $state.raw<readonly Whereabouts[]>();
  private readonly stop: () => void;

  constructor(private readonly store: PlayerStore) {
    this.told = store.told;
    this.stop = store.subscribe(() => (this.told = store.told));
  }

  close(): void {
    this.stop();
  }

  asked(): Pick<MapQuestion, "told" | "players"> {
    return { told: this.told ? [...this.told] : null, players: [...this.store.players] };
  }
}
