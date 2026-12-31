import { RoleplayMemory } from "../../engine/memory";
import type { MemoryMessage } from "../../engine/types/MemoryMessage";
import type { MemoryPiece } from "../../engine/types/MemoryPiece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { Story } from "../chat/story.svelte";
import { playInn } from "../chat/testing";
import type { Keeping } from "./keeping";

const forMemory = (message: SavedMessage): MemoryMessage => ({
  id: message.id,
  revision: message.revision,
  text: message.text,
  hidden: message.hidden,
  stamp: message.stamp?.stamp ?? null,
  present: message.present === "unknown" ? [] : message.present.known,
});

/** The real memory of a story, with an AI that answers what it is told to. */
export class PretendKeeping implements Keeping {
  answers: object[] = [];
  asking: Keeping["asking"] = $state.raw();
  waits: string | undefined = $state();
  problem: string | undefined = $state();
  unreadable: Keeping["unreadable"] = $state.raw({ damaged: 0, others: 0 });
  reading = $state(false);
  get asksAfter() {
    return this.story.saved!.memory.asks_after ?? true;
  }
  old: ReturnType<Keeping["oldPart"]> = $state.raw();
  /** Whether saving works. */
  saves = true;
  private version = $state(0);
  readonly core = new RoleplayMemory();

  constructor(
    private readonly story: Story,
    private readonly pieces: MemoryPiece[],
  ) {}

  private current() {
    void this.version;
    this.core.setChat(0, this.story.branch.map(forMemory), []);
    return this.core;
  }
  shown = () => this.current().shown();
  skipped = () => this.current().skipped();
  /** What the button says that it takes. */
  costs = $state(0);
  lookCosts = () => this.costs;
  oldPart = () => (this.story.saved!.memory.skips_imported ? this.old : undefined);
  act: Keeping["act"] = async (action) => {
    if (!this.saves) return false;
    this.current().act(action);
    this.version += 1;
    return true;
  };
  dropDamaged = async () => {
    this.unreadable = { ...this.unreadable, damaged: 0 };
    return true;
  };
  remember = async () => {
    // Everything at once, however little it is.
    for (let every = this.story.branch.length; every > 0; every -= 1) {
      const due = this.current().due({ on: true, every, leave: 0, begin: 0 }, this.story.branch.length);
      if (!due) continue;
      const run = crypto.randomUUID();
      this.core.ask(run, due, this.pieces, 8000, 0);
      const answer = this.answers.shift() ?? { scenes: [{ text: "They talked." }] };
      this.core.answer(run, JSON.stringify(answer), this.pieces);
      this.version += 1;
    }
    for (const { run: old } of this.current().worthAnotherLook(null)) {
      const run = crypto.randomUUID();
      this.core.askAgain(run, old, this.pieces, 8000);
      this.core.answer(run, JSON.stringify(this.answers.shift() ?? { scenes: [{ text: "They talked." }] }), this.pieces);
      this.core.act({ type: "read_again", run: old });
      this.version += 1;
    }
  };
  allow = async () => void (this.asking = undefined);
}

/** The inn story after a few messages, two of them without Osric. */
export async function innRemembered() {
  const inn = await playInn();
  const { story, who } = inn;
  const [marta, osric] = [who.Marta.character, who.Osric.character];
  const sam = story.saved!.playing;
  const lines: [string, string[]][] = [
    ["Marta pours the tea and counts the cups.", [marta, osric, sam]],
    ["Osric goes up to bed.", [marta, osric, sam]],
    ["“The brass key opens the cellar,” Marta whispers.", [marta, sam]],
    ["She hangs it behind the clock.", [marta, sam]],
  ];
  for (const [text, known] of lines) {
    const from = "narrator" as const;
    await story.save([story.message({ from, name: "", text, present: { known } })], (now) => ({
      ...now,
      newest: story.branch.at(-1)!.id,
    }));
    const last = [...inn.store.items.values()].at(-1)!.id;
    await story.goTo(last);
  }
  const pieces = [...inn.pieces.values()].map(({ id, name }) => ({ id, name, by_player: false }));
  const memory = new PretendKeeping(story, [...pieces, { id: sam, name: "Sam", by_player: false }]);
  const people = pieces.map(({ id, name }) => ({ id, name }));
  return { ...inn, memory, people, marta, osric, sam };
}
