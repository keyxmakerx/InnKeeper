<script lang="ts">
  import Button from "./Button.svelte";
  import { cleanWords, type Garment, longestName, type Outfit, wears } from "./ledger";
  import TextField from "./TextField.svelte";

  type Props = {
    named: string;
    outfits: readonly Outfit[];
    /** What they have on now. */
    worn: readonly Garment[];
    onwear: (pieces: Garment[]) => void;
    /** A new one, or one with the same id that is replaced. */
    onsave: (outfit: Outfit) => void;
  };

  let { named, outfits, worn, onwear, onsave }: Props = $props();
  let name = $state("");
  /** What was put on last, and what they had on before that. */
  let took = $state<{ name: string; before: readonly Garment[] }>();
  let saved = $state("");
  const typed = $derived(cleanWords(name, longestName));
  const same = $derived(outfits.find((one) => one.name.toLowerCase() === typed.toLowerCase()));

  function wear(outfit: Outfit) {
    took = { name: outfit.name, before: worn };
    saved = "";
    onwear(outfit.pieces.map(({ name, state, secret }) => ({ id: crypto.randomUUID(), name, state, ...(secret ? { secret } : {}) })));
  }
  function save(event: SubmitEvent) {
    event.preventDefault();
    if (!typed || !worn.length) return;
    onsave({ id: same?.id ?? crypto.randomUUID(), name: same?.name ?? typed, pieces: worn.map((one) => ({ ...one, fresh: undefined })) });
    [saved, name, took] = [same?.name ?? typed, "", undefined];
  }
</script>

<!-- Clothes under a name: put on with one press, or saved from what is worn now. -->
<div class="outfits">
  {#if outfits.length}
    <ul>
      {#each outfits as outfit (outfit.id)}
        <li>
          <span><b>{outfit.name}</b><small>{wears(outfit.pieces)}</small></span>
          <Button small aria-label="Put on {outfit.name}" onclick={() => wear(outfit)}>Put on</Button>
        </li>
      {/each}
    </ul>
  {:else}<p>No outfits yet. Save what {named} wears now, and it can be put on again with one press.</p>{/if}
  <p role="status" class={{ unseen: !took && !saved }}>
    {#if took}“{took.name}” is on.{:else if saved}Saved as “{saved}”.{/if}
  </p>
  {#if took}
    <div><Button small icon="undo" onclick={() => { onwear([...took!.before]); took = undefined; }}>Back to what was worn before</Button></div>
  {/if}
  <form onsubmit={save}>
    <TextField label="Save what {named} wears now as" bind:value={name} placeholder="such as Travelling" maxlength={longestName} error={same ? "This replaces the outfit of that name." : undefined} />
    <Button type="submit" disabled={!typed || !worn.length}>{same ? "Replace" : "Save"}</Button>
  </form>
</div>

<style>
  .outfits {
    display: grid;
    gap: 12px;
    padding: 12px 10px 16px;
    background: var(--panel);
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 0;
    border-bottom: 1px solid var(--line);
  }
  li > :global(:last-child) {
    flex: none;
  }
  span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  b,
  small {
    display: block;
  }
  small,
  p {
    color: var(--mut);
    font-size: 14px;
    line-height: 1.4;
  }
  form {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 8px;
  }
  form > :global(:first-child) {
    flex: 1 1 200px;
  }
  form > :global(button) {
    margin-top: 28px;
  }
</style>
