<script lang="ts" module>
  /** What was chosen, for looking at it again. */
  export interface Settled {
    conflict: Conflict;
    title: string;
    compared: Compared;
    picks: Record<string, Picked | undefined>;
    /** What was saved. */
    content: unknown;
  }
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import type { Lorebooks } from "./lookup";
  import Button from "../../../ui/Button.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Select from "../../../ui/Select.svelte";
  import Settle from "../../../ui/Settle.svelte";
  import type { Conflict, Data } from "../../data";
  import { type Clash, type Compared, type Picked, same, settle } from "./compare";
  import { together, type Whole } from "./conflicts.svelte";
  import { canKeepBoth, nameOf, nameOnMap, type Names, isWish, valueText } from "./words";

  type Props = {
    data: Data;
    conflict: Conflict;
    title: string;
    names: Names;
    books: Lorebooks;
    /** Chosen before, and looked at again. */
    before?: Settled | undefined;
    ondone: (settled?: Settled) => void;
  };

  let { data, conflict, title, names, books, before, ondone }: Props = $props();

  const { mine, theirs, orphaned } = $derived(conflict);
  const compared = $derived(before?.compared ?? together(conflict));
  const isMap = $derived((mine ?? theirs)?.collection === "map");
  /** What is chosen together: on a map everything of one kind, and all wishes. */
  const groups = $derived.by(() => {
    const all = new Map<string, Clash[]>();
    for (const clash of compared?.clashes ?? []) {
      const key = isMap ? nameOnMap(clash) : isWish(clash) ? "wishes" : clash.id;
      all.set(key, [...(all.get(key) ?? []), clash]);
    }
    return [...all.values()];
  });
  // A change that arrives while someone chooses may ask about other words. What
  // was chosen counts only for the words it was chosen from.
  type Chosen = { pick: Picked; clash: Clash };
  let chosen = $state.raw<Record<string, Chosen | undefined>>(untrack(() => pickedOf(before?.picks)));
  const picks = $derived.by(() => {
    const left: Record<string, Picked | undefined> = {};
    for (const { id, here, there } of compared?.clashes ?? []) {
      const one = chosen[id];
      if (one && same(one.clash.here, here) && same(one.clash.there, there)) left[id] = one.pick;
    }
    return left;
  });
  function pickedOf(next: Settled["picks"] = {}): Record<string, Chosen | undefined> {
    const all: Record<string, Chosen | undefined> = {};
    for (const group of groups) {
      const pick = next[group[0]!.id];
      if (pick) for (const clash of group) all[clash.id] = { pick, clash };
    }
    return all;
  }
  let busy = $state(false);
  let problem = $state<string>();
  let book = $state("");

  const matters = $derived(
    groups.map((group) => {
      const clash = group[0]!;
      const { id, path } = clash;
      if (isMap || isWish(clash)) {
        const name = isMap ? nameOnMap(clash) : "Secret wishes";
        return { id, name, here: "As it is here", there: "As it is there", both: false };
      }
      return {
        id,
        name: nameOf(clash, compared?.joined, names),
        here: valueText(clash.here, names, path.at(-1)),
        there: valueText(clash.there, names, path.at(-1)),
        both: canKeepBoth(clash),
      };
    }),
  );
  const left = $derived(groups.filter((group) => group.some(({ id }) => !picks[id])).length);
  const newer = $derived(mine?.state === "newer" || theirs?.state === "newer");
  const sides = {
    here: { title: "On this device", when: "waiting to be sent" },
    there: { title: "On another device", when: "already saved" },
  };

  async function run(work: () => Promise<Settled | undefined | string>) {
    busy = true;
    problem = undefined;
    try {
      const said = await work();
      if (typeof said === "string") problem = said;
      else ondone(said);
    } catch {
      problem = "That did not work. Nothing has changed. Try again in a moment.";
    }
    busy = false;
  }

  const AGAIN = "It was changed once more in the meantime. Look at it again.";

  const keep = () =>
    run(async () => {
      if (!compared) return AGAIN;
      const { content, parent } = settle(compared, picks) as Whole;
      if (before) {
        const now = await data.get(conflict.id);
        if (now?.state !== "open" || !same(now.content, before.content)) return AGAIN;
        await data.save({ id: conflict.id, collection: now.collection, parent, content });
      } else if (!(await data.join(conflict, content, parent))) return AGAIN;
      return { conflict, title, compared, picks, content };
    });

  const take = (side: "mine" | "theirs", parent?: string) =>
    run(async () => {
      await data.pick(conflict.id, side, parent, false);
      return undefined;
    });
</script>

{#if problem}<div class="gap"><Notice look="warning">{problem}</Notice></div>{/if}
{#if newer}
  <p>A newer version of InnKeeper wrote one of the two. Load this page again, and then you can choose.</p>
  <div class="row"><Button look="main" onclick={() => location.reload()}>Load the page again</Button></div>
{:else if orphaned && conflict.mine?.collection === "lore"}
  <p>
    You changed this here, but its lorebook was deleted on another device. It can move to another
    lorebook, or go too.
  </p>
  {#if books.length > 0}
    <div class="field">
      <Select label="Lorebook" options={[{ value: "", label: "Choose one" }, ...books]} bind:value={book} />
    </div>
  {:else}
    <p class="mut">You have no other lorebook. Make one first if you want to keep this.</p>
  {/if}
  <div class="row">
    <Button look="main" disabled={!book} {busy} onclick={() => take("mine", book)}>Move it there</Button>
    <Button look="danger" {busy} onclick={() => take("theirs")}>Delete it</Button>
  </div>
{:else if !mine || !theirs}
  <p>
    {#if mine}
      You changed this here, but it was deleted on another device.
    {:else}
      You deleted this here, but it was changed on another device.
    {/if}
  </p>
  <div class="row">
    <Button look="main" {busy} onclick={() => take(mine ? "mine" : "theirs")}>Keep it</Button>
    <Button look="danger" {busy} onclick={() => take(mine ? "theirs" : "mine")}>Delete it</Button>
  </div>
{:else if !compared}
  <p>
    {#if mine.state === "open"}
      The version from the other device does not open. It may have been damaged on the way.
    {:else}
      The version on this device does not open any more.
    {/if}
  </p>
  <div class="row">
    <Button look="main" {busy} onclick={() => take(mine.state === "open" ? "mine" : "theirs")}>
      {mine.state === "open" ? "Keep the one from here" : "Use the other one"}
    </Button>
  </div>
{:else}
  <p class="mut gap">
    {#if compared.fitted > 0}
      {compared.fitted === 1 ? "One other change" : `${compared.fitted} other changes`} fitted together
      by {compared.fitted === 1 ? "itself" : "themselves"}.
      {matters.length === 1 ? "This one did not" : `These ${matters.length} did not`}: choose what
      stays.
    {:else}
      Choose what stays.
    {/if}
  </p>
  <Settle {matters} {picks} onpick={(next) => (chosen = pickedOf(next))} {sides} />
  <div class="foot">
    <Button look="main" disabled={left > 0} {busy} onclick={keep}>Keep these</Button>
    <p class="mut" role="status">{left ? `${left} still to choose` : "All chosen"}</p>
    {#if !before}
      <p class="mut wait">
        <Icon name="info" size={16} />You can go on playing. Nothing is lost until you choose.
      </p>
    {/if}
  </div>
{/if}

<style>
  .gap {
    margin-bottom: 14px;
  }
  .mut {
    color: var(--mut);
  }
  .field {
    max-width: 420px;
    margin-top: 14px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 16px;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 16px;
    padding-top: 20px;
  }
  .wait {
    display: flex;
    gap: 8px;
    flex-basis: 100%;
    font-size: 15px;
  }
  .wait :global(svg) {
    flex: none;
    margin-top: 4px;
  }
</style>
