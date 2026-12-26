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
  let held = $state<HTMLElement>();
  $effect(() => {
    void floor;
    held?.querySelector("[aria-pressed='true']")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
</script>

<!-- By their names, the lowest first. A few fit beside each other, and more of them scroll. -->
{#if floors.length > 1 || onadd}
  <div class="lift" role="group" aria-label="Floor">
    {#if onadd}<IconButton icon="add" label="Add a floor below" onclick={() => onadd("below")} />{/if}
    <div class="floors" bind:this={held}>
      {#each floors as one (one.id)}
        <button type="button" aria-pressed={one.id === floor} class={{ self: one.id === self }} onclick={() => (floor = one.id)}
          >{one.name}<span class="unseen">{one.id === self ? ", where you are" : ""}{people[one.id] ? `, ${people[one.id]} ${people[one.id] === 1 ? "person" : "people"}` : ""}</span></button
        >
      {/each}
    </div>
    {#if onadd}<IconButton icon="add" label="Add a floor above" onclick={() => onadd("above")} />{/if}
  </div>
{/if}

<style>
  .lift {
    display: flex;
    max-width: 100%;
    border-radius: var(--r);
    background: var(--panel);
    box-shadow: 0 2px 14px #0003;
  }
  .floors {
    display: flex;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
    border-radius: var(--r);
  }
  button {
    flex: none;
    min-height: 44px;
    padding: 0 13px;
    border-radius: var(--r);
    font: 600 16px/1 var(--head);
    white-space: nowrap;
    transition: background-color 0.25s ease;
  }
  button:hover {
    background: var(--soft);
  }
  button[aria-pressed="true"] {
    background: var(--fill);
    color: var(--onfill);
  }
  /* A lamp burns on the floor where you are, dark on the one that is lit already. */
  .self::before {
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-right: 7px;
    border-radius: var(--r-round);
    background: currentColor;
    content: "";
  }
  [aria-pressed="true"].self::before {
    background: currentColor;
  }
  @media (max-width: 640px) {
    button {
      padding: 0 10px;
      font-size: 14px;
    }
  }
  button:focus-visible {
    outline-offset: -3px;
  }
</style>
