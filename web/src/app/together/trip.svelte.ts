import { untrack } from "svelte";
import type { Going } from "../../protocol/Going";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { isCovered, isPlayers, peopleIn } from "../chat/groups";
import { isSaidCloser, withoutWay, withWay } from "../chat/places.svelte";
import { speakerId, type Story } from "../chat/story.svelte";

/** Somebody who was here and is somewhere else, or the other way round. */
export interface Passed {
  who: string;
  what: "left" | "came";
}

const PIECE = "piece:";
const LOOSE = "loose:";

/**
 * Where a player's persona goes with their next message, and who is with them. It says
 * what this browser can see. The host's browser decides, and never says why not.
 */
export class Trip {
  going = $state.raw<{ place: string; to: Going["to"]; words: string; stays: readonly string[] }>();
  /** Until the player writes on. */
  news = $state.raw<readonly Passed[]>([]);
  private here: readonly string[] | undefined;
  /** The message that this player has just said they did not go along with. */
  private refused = $state<string>();

  constructor(private readonly story: Story) {
    $effect(() => {
      const { saved, branch } = this.story;
      if (saved) untrack(() => this.look(saved, branch));
    });
  }

  /** Those with them, whom they can take along or leave. */
  get company(): { id: string; comes: boolean }[] {
    const { story, going } = this;
    return story.stage.map((id) => ({ id, comes: !going?.stays.includes(id) }));
  }

  /** Whether the host lets the group be in several places. */
  get maySplit(): boolean {
    return this.story.saved?.may_split ?? false;
  }

  /** A tap on a place of the map. Gives the message box with the way there in it. */
  goTo(name: string, place: string, draft: string): string {
    const typed = this.stay(draft);
    const { words, text } = withWay(name, typed);
    const to = place.startsWith(PIECE)
      ? { place: place.slice(PIECE.length) }
      : { named: place.startsWith(LOOSE) ? place.slice(LOOSE.length) : name };
    const { saved, stage } = this.story;
    // Whoever another person plays comes along only if somebody ticks them.
    const stays = saved?.may_split ? stage.filter((id) => isPlayers(saved, id)) : [];
    this.going = { place: name, to, words, stays };
    return text;
  }

  take(who: string, comes: boolean): void {
    const { going } = this;
    if (!going || !this.maySplit) return;
    const others = going.stays.filter((one) => one !== who);
    this.going = { ...going, stays: comes ? others : [...others, who] };
  }

  /** Stays after all. What they have written themselves is theirs. */
  stay(draft: string): string {
    const { going } = this;
    this.going = undefined;
    return going ? withoutWay(draft, going.words) : draft;
  }

  /** What goes with their message. */
  get way(): Going | null {
    const { going } = this;
    if (!going) return null;
    return { to: going.to, with: this.company.filter(({ comes }) => comes).map(({ id }) => id) };
  }

  sent(): void {
    this.going = undefined;
    this.news = [];
  }

  /** The message by which somebody else took them along to another place, until they
   * write there themselves, and where they were before. */
  readonly taken: { message: string; place: string; before: string } | undefined = $derived.by(() => {
    const { saved, branch } = this.story;
    if (!saved?.may_split) return undefined;
    const covered = isCovered(saved);
    let before: string | undefined;
    let found: { message: string; place: string; before: string } | undefined;
    /** Whether they were together with somebody the last time that one was anywhere. */
    const together = new Map<string, boolean>();
    for (const line of branch) {
      if (line.hidden) continue;
      const isHeard = !covered(line) && wasThere(line, saved.playing);
      const others = line.present === "unknown" ? [] : line.present.known.filter((id) => id !== saved.playing);
      // Whoever comes back to the others hears where they are, and was not taken there.
      const comesBack = isHeard && others.length > 0 && others.every((id) => together.get(id) === false);
      for (const id of others) together.set(id, isHeard);
      if (covered(line)) continue;
      const place = line.stamp?.stamp.place;
      const isMine = speakerId(line.from) === saved.playing;
      if (isMine || comesBack) found = undefined;
      else if (place && before && !isSaidCloser(place, before) && isHeard) {
        found = { message: line.id, place, before };
      }
      if (place) before = place;
    }
    return found?.message === this.refused ? undefined : found;
  });

  /** They did not go along with it. The host's browser puts it right in a moment. */
  refuse(message: string): void {
    this.refused = message;
  }

  /** Who has come or gone since the story was looked at before. */
  private look(saved: SavedRoleplay, branch: readonly SavedMessage[]): void {
    const now = peopleIn(saved, null).slice(1);
    const before = this.here;
    this.here = now;
    if (!before) return;
    // Somebody can have left the story since they came.
    if (this.news.some(({ who, what }) => what === "came" && !now.includes(who))) {
      this.news = this.news.filter(({ who, what }) => what !== "came" || now.includes(who));
    }
    const last = branch.findLast((line) => !line.hidden && !isCovered(saved)(line));
    // Whoever goes off alone knows whom they have left behind.
    const isOwnTrip = last?.stamp?.by_hand && speakerId(last.from) === saved.playing;
    const isApart = (id: string) => saved.elsewhere.some(({ people }) => people.includes(id));
    const isWithPlayer = (ids: readonly string[]) => ids.some((id) => isPlayers(saved, id));
    let left = before.filter((id) => !now.includes(id) && isApart(id));
    if (left.length > 0 && (isOwnTrip || this.refused)) {
      left = [];
      this.refused = undefined;
    }
    const came = now.filter((id) => !before.includes(id));
    const fresh = [
      ...left.map((who) => ({ who, what: "left" as const })),
      // Characters come and go with every scene. This is about the others who play.
      ...(isWithPlayer(came) ? came.map((who) => ({ who, what: "came" as const })) : []),
    ];
    if (fresh.length > 0) this.news = [...this.news.filter(({ who }) => !fresh.some((one) => one.who === who)), ...fresh];
  }
}

const wasThere = ({ present }: SavedMessage, who: string) => present !== "unknown" && present.known.includes(who);
