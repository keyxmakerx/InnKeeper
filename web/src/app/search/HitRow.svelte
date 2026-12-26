<script lang="ts">
  import type { Hit } from "./look";

  type Props = { hit: Hit; onclick: () => void };
  let { hit, onclick }: Props = $props();

  const WHERE = { here: "", version: "Another version", branch: "Another branch" };
  const notes = $derived([WHERE[hit.where], hit.hidden ? "Hidden from the AI" : ""].filter(Boolean));
</script>

<button type="button" {onclick}>
  <span class="top">
    <b><bdi>{hit.who}</bdi></b>
    {#if hit.when}<span><bdi>{hit.when}</bdi></span>{/if}
    {#each notes as note (note)}<span class="note">{note}</span>{/each}
  </span>
  <span class="words"
    ><bdi
      >{#each hit.parts as { text, found }, at (at)}{#if found}<mark>{text}</mark>{:else}{text}{/if}{/each}</bdi
    ></span
  >
</button>

<style>
  button {
    display: grid;
    gap: 3px;
    width: 100%;
    min-height: 44px;
    padding: 10px 12px;
    border-radius: var(--r);
    text-align: left;
  }
  button:hover {
    background: var(--soft);
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    gap: 0 10px;
    align-items: baseline;
    color: var(--mut);
    font-size: 14px;
  }
  b {
    color: var(--ink);
    font-size: 15px;
  }
  .note {
    font-style: italic;
  }
  .words {
    overflow-wrap: anywhere;
    line-height: 1.45;
  }
  mark {
    border-radius: min(var(--r), 3px);
    background: color-mix(in srgb, var(--acc) 26%, transparent);
    color: inherit;
    font-weight: 600;
  }
</style>
