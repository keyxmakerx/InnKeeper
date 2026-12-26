<script lang="ts">
  import { stretches } from "./hidden";

  /** Text from someone else, as plain text. What nobody can see is named. */
  let { text }: { text: string } = $props();
</script>

<!-- On one line, because every space in here shows. -->
{#each stretches(text) as one}{#if one.hidden}<mark title="Characters that nobody can see">{one.text}</mark>{:else}{one.text}{/if}{/each}

<style>
  mark {
    border-radius: min(var(--r), 3px);
    background: var(--soft);
    color: var(--mut);
    font-size: 0.8em;
    overflow-wrap: anywhere;
  }
</style>
