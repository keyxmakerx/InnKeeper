<script lang="ts">
  import Button from "./Button.svelte";
  import Differing from "./Differing.svelte";

  type Item = { id: string; text: string; /** What it said until now, if it was changed. */ before?: string };
  type Props = {
    items: readonly Item[];
    onundo: (id: string) => void;
    /** They have seen it all. */
    ondone: () => void;
  };

  let { items, onundo, ondone }: Props = $props();
</script>

<!-- What the AI wrote down or changed since the person last looked. -->
<section>
  <header><h2>New since last time</h2><button type="button" onclick={ondone}>All fine</button></header>
  <ul>
    {#each items as { id, text, before } (id)}
      <li>
        <b>{before === undefined ? "Added" : "Changed"}</b>
        <span>{#if before === undefined}{text}{:else}<Differing {before} now={text} />{/if}</span>
        <Button small icon="undo" aria-label="Undo: {text}" onclick={() => onundo(id)}>Undo</Button>
      </li>
    {/each}
  </ul>
</section>

<style>
  section {
    padding: 14px 18px;
    border-radius: var(--r-big);
    box-shadow: var(--low);
    background: var(--panel);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
  }
  header button {
    flex: none;
    min-height: 44px;
    color: var(--acc);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  li {
    display: grid;
    grid-template-columns: 74px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 8px 0;
    border-top: 1px solid var(--line);
    border-image: var(--rule) 1;
  }
  li > b {
    color: var(--mut);
    font-size: 14px;
  }
  span {
    overflow-wrap: anywhere;
  }
  @media (max-width: 640px) {
    li {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    li > b {
      grid-column: 1 / -1;
      margin-bottom: -10px;
    }
  }
</style>
