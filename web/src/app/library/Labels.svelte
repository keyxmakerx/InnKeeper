<script lang="ts">
  /** Words to tap, such as themes that others used. */
  type Props = { label: string; words: readonly string[]; onpick: (word: string) => void };
  let { label, words, onpick }: Props = $props();
</script>

{#if words.length}
  <div class="labels">
    <span>{label}</span>
    <ul aria-label={label}>
      {#each words as word (word)}
        <li><button type="button" onclick={() => onpick(word)}>{word}</button></li>
      {/each}
    </ul>
  </div>
{/if}

<style>
  .labels {
    color: var(--mut);
    font-size: 14px;
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
  }
  button {
    min-height: 32px;
    padding: 3px 12px;
    border: 1px solid transparent;
    border-radius: var(--r);
    background: var(--knob);
    box-shadow: var(--low);
    color: var(--onknob);
  }
  button:hover {
    background: var(--knob-over);
  }
</style>
