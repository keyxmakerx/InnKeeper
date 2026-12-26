<script lang="ts">
  import Icon from "./Icon.svelte";
  import Portrait from "./Portrait.svelte";
  import { type Accent, voiceClass } from "./theme";

  type Props = {
    people: readonly { id: string; name: string; src?: string; accent?: Accent }[];
    knows: readonly string[];
    /** Makes it something to change. Without it, only small faces are shown. */
    onchange?: (knows: string[]) => void;
  };

  let { people, knows, onchange }: Props = $props();
  const here = $derived(people.filter(({ id }) => knows.includes(id)));
</script>

<!-- Who knows something. -->
{#if onchange}
  <fieldset>
    <legend>Who knows it</legend>
    {#each people as { id, ...who } (id)}
      <button type="button" class={voiceClass(who.accent ?? "gray")} aria-pressed={knows.includes(id)} onclick={() => onchange(knows.includes(id) ? knows.filter((one) => one !== id) : [...knows, id])}>
        <Portrait {...who} size="small" />{who.name}{#if knows.includes(id)}<Icon name="done" size={15} />{/if}
      </button>
    {/each}
  </fieldset>
{:else if here.length === people.length}<small>Everyone</small>
{:else if !here.length}<small>Nobody</small>
{:else}
  <span class="heads" title={here.map(({ name }) => name).join(", ")}>
    <span class="unseen">Known by {here.map(({ name }) => name).join(", ")}</span>
    {#each here.slice(0, 4) as { id, ...who } (id)}<Portrait {...who} size="tiny" />{/each}
    {#if here.length > 4}<small>+{here.length - 4}</small>{/if}
  </span>
{/if}

<style>
  fieldset {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  legend {
    margin-bottom: 8px;
    font-weight: 600;
  }
  button {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 52px;
    padding: 3px 12px 3px 5px;
    border: 1.5px solid transparent;
    border-radius: var(--r);
    background: color-mix(in srgb, var(--knob) 70%, #0000);
    box-shadow: var(--low);
    font-weight: 600;
  }
  button:hover {
    background: var(--soft);
  }
  [aria-pressed="true"] {
    border-color: var(--voice);
    background: var(--panel);
  }
  [aria-pressed="false"] {
    color: var(--mut);
  }
  [aria-pressed="false"] > :global(.arch) {
    filter: grayscale(1) brightness(0.7);
  }
  .heads {
    position: relative;
    display: flex;
    align-items: center;
  }
  small {
    margin-left: 4px;
    color: var(--mut);
    font-size: 14px;
  }
</style>
