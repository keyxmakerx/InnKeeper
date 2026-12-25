<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../ui/Icon.svelte";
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
  <a class="back" href={story ? address.play(story) : address.settings}>
    <Icon name="back" size={18} />{story ? "Back to the story" : "Settings"}
  </a>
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
  .back { display: inline-flex; align-items: center; justify-self: start; gap: 6px; min-height: 44px; margin-bottom: -14px; color: var(--ink); font-weight: 600; text-decoration: none; }
  .lead { max-width: 56ch; margin-top: 6px; color: var(--mut); }
</style>
