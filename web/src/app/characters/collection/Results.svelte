<script lang="ts">
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import type { Result } from "./import";

  type Props = { open: boolean; results: readonly Result[]; waiting: number };
  let { open = $bindable(), results, waiting }: Props = $props();

  const good = $derived(results.filter(({ brought }) => brought));
  const bad = $derived(results.filter(({ problem }) => problem));

  function told({ brought, noPicture }: Result): string {
    const { what, lore, hidden } = brought!;
    const entries = lore === 1 ? "1 entry of lore" : `${lore} entries of lore`;
    return [
      what === "lorebook" ? `A lorebook with ${entries}.` : lore ? `A character with ${entries}.` : "A character.",
      noPicture ? "The picture could not be saved. It needs a connection." : "",
      hidden
        ? "Some of the text holds characters that nobody can see. An AI would read them. Open it here to see where they are."
        : "",
    ]
      .filter(Boolean)
      .join(" ");
  }
</script>

<Dialog bind:open title={waiting ? "Bringing in your files" : "What was brought in"} wide>
  <p role="status">
    {#if waiting}{waiting === 1 ? "1 file" : `${waiting} files`} to go.
    {:else}{good.length} of {results.length} {results.length === 1 ? "file" : "files"} brought in.{/if}
  </p>
  {#if bad.length}
    <h3>Not brought in</h3>
    <ul>
      {#each bad as { file, problem }}<li><strong>{file}</strong> <span>{problem}</span></li>{/each}
    </ul>
  {/if}
  {#if good.length}
    <h3>In your collection now</h3>
    <ul>
      {#each good as result}
        <li><strong>{result.brought!.name}</strong> <span>{told(result)}</span></li>
      {/each}
    </ul>
    <p class="note">
      Open one to read it and to see which AI may read each part. Nothing in a file can make
      InnKeeper ask an AI on its own.
    </p>
  {/if}
  {#snippet actions()}
    <Button look="main" onclick={() => (open = false)}>{waiting ? "Go on in the background" : "Done"}</Button>
  {/snippet}
</Dialog>

<style>
  h3 {
    margin: 18px 0 4px;
  }
  ul {
    display: grid;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    overflow-wrap: anywhere;
  }
  span {
    display: block;
  }
  span,
  .note {
    color: var(--mut);
    font-size: 14px;
  }
  .note {
    margin-top: 18px;
  }
</style>
