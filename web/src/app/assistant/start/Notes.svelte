<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import Shown from "../../characters/Shown.svelte";
  import type { Note } from "./story";

  let { notes, onagree, onact }: { notes: readonly Note[]; onagree: (note: string) => void; onact: (note: string) => void } = $props();
</script>

<!-- What there is to know about somebody. What needs a press of its own stands out until then. -->
{#if notes.length}
  <ul>
    {#each notes as { id, text, press, isDone, act } (id)}
      <li class={{ waits: press && !isDone }}>
        <Icon name={isDone ? "done" : "info"} size={17} />
        <p><Shown {text} /></p>
        {#if press && !isDone}<Button small onclick={() => onagree(id)}>{press}</Button>{/if}
        {#if act}<Button small onclick={() => onact(id)}>{act}</Button>{/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  ul {
    display: grid;
    gap: 6px;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 9px;
    font-size: 14px;
    line-height: 1.35;
  }
  li > :global(svg) {
    flex: none;
    align-self: start;
    margin-top: 1px;
    color: var(--acc);
  }
  p {
    flex: 1 1 170px;
    overflow-wrap: anywhere;
  }
  .waits {
    --knob: var(--knob-raised);
    padding: 9px 11px;
    border-radius: var(--r);
    background: var(--mark);
    color: var(--onmark);
  }
  .waits > :global(svg) {
    color: inherit;
  }
</style>
