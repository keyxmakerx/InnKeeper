<script lang="ts">
  import MapOnCard from "../map/MapOnCard.svelte";
  import Shown from "../characters/Shown.svelte";
  import type { MapCard } from "./mapcard.svelte";
  import { opener } from "./opener.svelte";

  let { card }: { card: MapCard } = $props();
  const uid = $props.id();
  let isTold = $state(false);

  async function keep() {
    isTold = card.waits;
    await card.keep();
  }
</script>

<section aria-labelledby="{uid}-title">
  <h3 id="{uid}-title">Map of <Shown text={card.name || "No name"} /></h3>
  <MapOnCard map={card.map} onkeep={() => void keep()} onchange={(asked) => (opener.words = asked)} />
  {#if card.waits && card.map.draft}
    <p class="note" role={isTold ? "alert" : undefined}>
      Keep the scene first. Its card is further up, and the map waits here.
    </p>
  {/if}
</section>

<style>
  section {
    display: grid;
    gap: 9px;
  }
  h3 {
    margin: 0;
    font: 700 19px / 1.2 var(--head);
  }
  .note {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
</style>
