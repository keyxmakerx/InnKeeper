<script lang="ts">
  import { onDestroy } from "svelte";
  import WayBack from "../../ui/WayBack.svelte";
  import { Models } from "../ai/mine.svelte";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import IsThisYou from "../taste/IsThisYou.svelte";
  import { Taste } from "../taste/taste.svelte";
  import ScribeAsks from "./ScribeAsks.svelte";
  import { seen } from "./seen.svelte";

  let { data, story }: Inside & { story?: string } = $props();

  // svelte-ignore state_referenced_locally
  const taste = new Taste(data);
  // svelte-ignore state_referenced_locally
  const models = new Models(data);
  onDestroy(() => {
    // Also what came while it was open.
    seen.now();
    taste.close();
    models.close();
  });
  seen.now();

  let asks = $state<boolean>();
  /** Known once the story is open. */
  let isShared = $state<boolean>();
  // With others in the story, the page is about that story alone.
  const isTaste = $derived(story === undefined || isShared === false);
  const isEmpty = $derived(
    story === undefined
      ? taste.ready && !taste.waiting
      : asks === false && taste.ready && !(isTaste && taste.waiting),
  );
</script>

<div class="page">
  <WayBack label={story ? "Back to the story" : "Settings"} href={story ? address.play(story) : address.settings} />
  <header>
    <h1>Worth a look</h1>
    <p class="lead">Small things that wait for a yes or no from you.</p>
  </header>
  {#if isEmpty}<p role="status">Nothing waits for you here.</p>{/if}
  {#if isTaste}<IsThisYou {taste} {models} />{/if}
  {#if story}<ScribeAsks {data} {story} {models} bind:has={asks} bind:isShared />{/if}
  {#if isTaste}<p><a href={address.taste}>Your taste</a></p>{/if}
</div>

<style>
  .page { display: grid; gap: 22px; max-width: 760px; }
  .lead { max-width: 56ch; margin-top: 6px; color: var(--mut); }
</style>
