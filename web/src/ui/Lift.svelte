<script lang="ts">
  import IconButton from "./IconButton.svelte";
  import type { Floor } from "./map";

  type Props = {
    /** From the lowest to the highest, and only those that the persona knows of. */
    floors: readonly Floor[];
    floor: string;
    /** Where the persona is. */
    self?: string;
    /** How many people the persona knows about on each floor. */
    people?: Readonly<Record<string, number>>;
    /** While the map is being changed. */
    onadd?: (where: "above" | "below") => void;
  };
  let { floors, floor = $bindable(), self, people = {}, onadd }: Props = $props();
  /** What fits on a button of a lift. The whole name stands beside it. */
  const short = (name: string) => name.match(/\d+/)?.[0] ?? [...name.trim()][0]?.toUpperCase() ?? "·";
  let held = $state<HTMLElement>();
  $effect(() => {
    void floor;
    held?.querySelector("[aria-pressed='true']")?.scrollIntoView({ block: "nearest" });
  });
</script>

<!-- One floor above the other, as in a lift. -->
{#if floors.length > 1 || onadd}
  <div class="lift" role="group" aria-label="Floor">
    {#if onadd}<IconButton icon="add" label="Add a floor above" onclick={() => onadd("above")} />{/if}
    <div class="floors" bind:this={held}>
      {#each [...floors].reverse() as one (one.id)}
        <button
          type="button"
          aria-pressed={one.id === floor}
          class={{ self: one.id === self }}
          onclick={() => (floor = one.id)}
        >
          <span class="unseen">{one.name}{one.id === self ? ", where you are" : ""}{people[one.id] ? `, ${people[one.id]} ${people[one.id] === 1 ? "person" : "people"}` : ""}</span>
          <b aria-hidden="true">{short(one.name)}</b>
          {#if people[one.id]}<span class="count" aria-hidden="true">{people[one.id]}</span>{/if}
        </button>
      {/each}
    </div>
    {#if onadd}<IconButton icon="add" label="Add a floor below" onclick={() => onadd("below")} />{/if}
  </div>
  <p>{floors.find((one) => one.id === floor)?.name}</p>
{/if}

<style>
  .lift {
    display: grid;
    border-radius: 12px;
    background: var(--panel);
    box-shadow: 0 2px 14px #0003;
  }
  /* Five of them, and the rest scrolls. */
  .floors {
    display: grid;
    max-height: 220px;
    overflow-y: auto;
    scrollbar-width: none;
    border-radius: 12px;
  }
  button {
    position: relative;
    width: 44px;
    height: 44px;
    border-radius: 12px;
    font: 600 18px/1 var(--head);
    transition: background-color 0.25s ease;
  }
  button:hover {
    background: var(--soft);
  }
  button[aria-pressed="true"] {
    background: var(--wine);
    color: var(--onwine);
  }
  b {
    font-weight: inherit;
  }
  .self::before {
    position: absolute;
    top: 14px;
    bottom: 14px;
    left: 3px;
    width: 4px;
    border-radius: 2px;
    background: var(--brass);
    content: "";
  }
  button:focus-visible {
    outline-offset: -3px;
  }
  .count {
    position: absolute;
    top: 3px;
    right: 3px;
    min-width: 16px;
    padding: 1px 3px;
    border-radius: 8px;
    background: var(--brass);
    color: #2a1410;
    font: 700 12px/1.2 var(--ui);
  }
  p {
    align-self: start;
    padding: 3px 11px;
    border-radius: 12px;
    background: var(--panel);
    box-shadow: 0 2px 14px #0003;
    font: 600 16px/1.3 var(--head);
  }
</style>
