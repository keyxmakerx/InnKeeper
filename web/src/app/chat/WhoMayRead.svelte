<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import type { WhoMayRead } from "./whoreads.svelte";

  let { asks }: { asks: WhoMayRead } = $props();

  const all = $derived(asks.shown ?? []);
  const several = $derived(all.length > 1);
  const inWords = new Intl.ListFormat("en");
</script>

<!-- Before the story begins. Nothing has been sent, and closing it leads back to the page. -->
<Dialog
  title={several ? "May these AI services read the story?" : "May this AI service read the story?"}
  bind:open={() => asks.shown !== undefined, (open) => open || asks.close()}
>
  {#if asks.hasChanged}<p role="alert">Something about your AIs has just changed. This is how it is now.</p>{/if}
  <ul>
    {#each all as { ref, name, service, does } (JSON.stringify(ref))}
      <li><strong>{name}</strong> {inWords.format(does)}. It is run by <strong>{service}</strong>.</li>
    {/each}
  </ul>
  <p>
    If you allow {several ? "them, they" : "it, it"} may be sent anything in this story that an AI may read, also for
    other characters, the narrator and the Ledger. Each time {several ? "they get" : "it gets"} only what is needed. Whoever
    runs {several ? "them" : "it"} can read what {several ? "they are" : "it is"} sent.
  </p>
  {#snippet actions()}
    <Button onclick={() => asks.later()}>Not now</Button>
    <Button look="main" onclick={() => asks.allow()}>Allow for this story</Button>
  {/snippet}
</Dialog>

<style>
  ul {
    display: grid;
    gap: 6px;
    margin: 0 0 0.8em;
    padding: 0;
    list-style: none;
    overflow-wrap: anywhere;
  }
  p[role="alert"] {
    margin-bottom: 0.8em;
  }
</style>
