import type { Talk } from "./talk.svelte";
import type { OutfitWish, Worn } from "./worn";

/** An outfit that the person looks at before it is saved. */
export class OutfitForm {
  readonly id = crypto.randomUUID();
  name = $state("");
  clothes = $state("");
  where = $state<"here" | "everywhere">("here");
  saved = $state.raw<OutfitWish>();
  problem = $state("");
  busy = $state(false);

  constructor(
    private readonly talk: Pick<Talk, "saveOutfit" | "undoOutfit">,
    readonly worn: Worn,
  ) {
    this.name = worn.outfit;
    this.clothes = worn.clothes;
  }

  async save(): Promise<void> {
    const wish = { id: this.id, name: this.name.trim(), clothes: this.clothes, everywhere: this.where === "everywhere" };
    await this.run(() => this.talk.saveOutfit(this.worn, wish), wish);
  }
  async undo(): Promise<void> {
    const { saved } = this;
    if (saved) await this.run(() => this.talk.undoOutfit(this.worn, saved), undefined);
  }
  private async run(act: () => Promise<string>, after: OutfitWish | undefined): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.problem = await act();
    this.busy = false;
    if (!this.problem) this.saved = after;
  }
}
