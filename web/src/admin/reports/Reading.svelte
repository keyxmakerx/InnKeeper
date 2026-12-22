<script lang="ts" module>
  /** Something that was reported, ready to be shown as plain text. */
  export type Reading = {
    title: string;
    /** Of an item in the library. Its creator can publish a newer one. */
    revision?: number;
    lines: Line[];
    /** In the order of their numbers. Each gives an address for `<img>`. */
    pictures: (() => Promise<string>)[];
  };
</script>

<script lang="ts">
  import { SvelteMap } from "svelte/reactivity";
  import Button from "../../ui/Button.svelte";
  import { type Line, nextStep } from "./everything";

  let { reading }: { reading: Reading } = $props();

  /** A share can hold far too much to draw at once, on purpose or not. */
  const PICTURES = 24;
  // The page is made anew for each thing that is read.
  // svelte-ignore state_referenced_locally
  let shown = $state(nextStep(reading.lines, 0));
  let offered = $state(PICTURES);
  const left = $derived(reading.lines.length - shown);
  /** The address of each picture that was asked for, or null if it is none. */
  const opened = new SvelteMap<number, string | null>();

  const addresses = $derived(
    reading.pictures.slice(0, offered).map((_, number) => opened.get(number)),
  );

  async function open(number: number) {
    const address = await reading.pictures[number]?.().catch(() => null);
    opened.set(number, address ?? null);
  }
</script>

<!-- Whoever wrote this may want to harm the person reading it. So it is text and
     nothing else, and a picture only comes after a press. -->
<ul class="lines" aria-label="Everything in it">
  {#each reading.lines.slice(0, shown) as { depth, label, text }, at (at)}
    <li class={{ name: text === undefined }} style:--depth={Math.min(depth, 6)}>
      <span class="label">{label}</span>
      {#if text !== undefined}<span class="text" dir="auto">{text}</span>{/if}
    </li>
  {/each}
</ul>
{#if left > 0}
  <div class="more">
    <Button onclick={() => (shown = nextStep(reading.lines, shown))}>Show more</Button>
    <span>{left.toLocaleString("en")} more lines</span>
  </div>
{/if}

{#if reading.pictures.length}
  <h2>Pictures ({reading.pictures.length})</h2>
  <p class="more">They stay closed until you open them. The numbers are the ones in the text.</p>
  <ul class="pictures">
    {#each addresses as address, number (number)}
      <li>
        {#if address}
          <img src={address} alt="Number {number}" />
          <Button small onclick={() => opened.delete(number)}>Close picture {number}</Button>
        {:else if address === null}
          <p>Picture {number} is not one that can be shown safely.</p>
        {:else}
          <Button small icon="eye" onclick={() => open(number)}>Open picture {number}</Button>
        {/if}
      </li>
    {/each}
  </ul>
  {#if reading.pictures.length > offered}
    <div class="more">
      <Button onclick={() => (offered += PICTURES)}>More pictures</Button>
      <span>{(reading.pictures.length - offered).toLocaleString("en")} more</span>
    </div>
  {/if}
{/if}

<style>
  .lines li {
    display: grid;
    gap: 2px;
    padding: 8px 0 8px calc(var(--depth) * 12px);
    border-top: 1px solid var(--line);
  }
  .label {
    color: var(--mut);
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }
  .name .label {
    color: inherit;
    font-weight: 600;
  }
  .text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
    color: var(--mut);
  }
  .pictures {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    gap: 14px;
  }
  .pictures li {
    display: grid;
    justify-items: start;
    gap: 8px;
  }
  img {
    max-width: min(100%, 420px);
    max-height: 420px;
  }
</style>
