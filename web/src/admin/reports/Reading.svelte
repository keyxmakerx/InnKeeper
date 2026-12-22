<script lang="ts" module>
  /** Something that was reported, ready to be shown as plain text. */
  export type Reading = {
    title: string;
    /** Of an item in the library. Its creator can publish a newer one. */
    revision?: number;
    /** What there is to judge, if `lines` also has much that is not. */
    texts?: Line[];
    /** Everything. */
    lines: Line[];
    /** In the order of their numbers. Each gives an address for `<img>`. */
    pictures: (() => Promise<string>)[];
  };
</script>

<script lang="ts">
  import { SvelteMap } from "svelte/reactivity";
  import Button from "../../ui/Button.svelte";
  import type { Line } from "./everything";
  import Lines from "./Lines.svelte";

  let { reading }: { reading: Reading } = $props();

  /** A share can hold far too much to draw at once, on purpose or not. */
  const PICTURES = 24;
  let offered = $state(PICTURES);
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
{#if reading.texts}
  <Lines label="What it says" lines={reading.texts} />
{:else}
  <Lines label="Everything in it" lines={reading.lines} />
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

{#if reading.texts}
  <details>
    <summary>Every field, with the settings ({reading.lines.length.toLocaleString("en")})</summary>
    <Lines label="Everything in it" lines={reading.lines} />
  </details>
{/if}

<style>
  .more {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
    color: var(--mut);
  }
  summary {
    padding: 12px 0;
    font-weight: 600;
    cursor: pointer;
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
