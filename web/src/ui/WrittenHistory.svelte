<script lang="ts">
  import { tick } from "svelte";
  import Button from "./Button.svelte";
  import Segments from "./Segments.svelte";
  import WrittenDown from "./WrittenDown.svelte";
  import { byDay, type Written, type WrittenThen } from "./written";

  type Props = {
    /** All of them, in any order. */
    items: readonly WrittenThen[];
    onundo: (id: string, undone: boolean) => void;
    /** Leave out for the clock of this device. */
    now?: number;
  };

  let { items, onundo, now = Date.now() }: Props = $props();

  const STEP = 50;
  const names = { lore: "Lore", memory: "Memories", ledger: "Ledger" } as const;
  type About = Written["about"] | "all";
  let about = $state<About>("all");
  let most = $state(STEP);
  let end = $state<HTMLElement>();

  const kinds = $derived((Object.keys(names) as Written["about"][]).filter((kind) => items.some((one) => one.about === kind)));
  const chosen = $derived(items.filter((one) => about === "all" || one.about === about));
  const days = $derived(byDay(chosen.toSorted((a, b) => b.at - a.at).slice(0, most), now));

  async function more() {
    most += STEP;
    await tick();
    // The button is gone with the last ones, and the keyboard needs a place to stand.
    if (most >= chosen.length) end?.focus();
  }
</script>

<!-- Everything the Scribe changed in this story, by date. Stands in a `Fold` with `level={2}`. -->
{#if kinds.length > 1}
  <div class="which">
    <Segments label="Which changes" bind:value={() => about, (kind) => { about = kind; most = STEP; }} options={[{ value: "all", label: "All" }, ...kinds.map((kind) => ({ value: kind, label: names[kind] }))]} />
  </div>
{/if}
{#each days as { day, items: some } (day)}
  <section aria-label={day}>
    <h3>{day}</h3>
    <WrittenDown items={some} {onundo} />
  </section>
{:else}
  <p>Nothing was changed yet.</p>
{/each}
{#if chosen.length > most}
  <Button onclick={more}>Show more</Button>
{:else if chosen.length > STEP}
  <p bind:this={end} tabindex="-1">That is all of them.</p>
{/if}

<style>
  .which {
    margin: 4px 0 14px;
  }
  h3 {
    margin: 14px 0 0;
    color: var(--mut);
    font: 600 15px/1.4 var(--text);
  }
  p {
    padding: 10px 0;
    color: var(--mut);
  }
</style>
