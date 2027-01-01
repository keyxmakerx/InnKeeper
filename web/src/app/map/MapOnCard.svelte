<script lang="ts">
  import { onDestroy } from "svelte";
  import type { MapPlace as Place } from "../../protocol/MapPlace";
  import Button from "../../ui/Button.svelte";
  import GroundMap from "../../ui/GroundMap.svelte";
  import type { MapPlace } from "../../ui/map";
  import MapDraft from "../../ui/MapDraft.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { Pictures } from "../characters/pictures.svelte";
  import { address } from "../shell/address";
  import { drawnAs } from "./detail.svelte";
  import type { OffPageMap } from "./off-page.svelte";

  type Props = {
    map: OffPageMap;
    /** Instead of `keep`, for a scene that is saved together with its map. */
    onkeep?: (() => void) | undefined;
    /** Goes back to the words, to say it differently. */
    onchange: (asked: string) => void;
    ondrop?: (() => void) | undefined;
  };
  let { map, onkeep, onchange, ondrop }: Props = $props();

  const { drafting, page } = $derived(map);
  const ground = $derived(drafting.ground);
  const around = $derived(page.trail.at(-2));
  const outer = $derived(drafting.outer ?? (around && { id: around.id, name: around.name }));
  // svelte-ignore state_referenced_locally
  const pictures = new Pictures(page.data);
  onDestroy(() => pictures.close());
  $effect(() => page.loadPictures());
  const under = $derived(page.drawnAs === "painted" && !map.draft ? page.under : null);
  $effect(() => pictures.want(under));

  /** Until somebody asks for more it lies still, so that a finger scrolls the talk. */
  let isStill = $state(true);
  let open = $state<string>();
  let busy = $state(false);

  const places = $derived(
    ground.spots.map(({ place }): MapPlace => {
      const text = page.textOf(place);
      const holds = ground.within.flatMap((one) => (one.inside === place ? [drafting.nameOf(one.place)] : []));
      return {
        id: place,
        name: drafting.nameOf(place),
        icon: "place",
        been: "",
        ...(text && { text }),
        ...(holds.length && { holds }),
        ...(drafting.mapIn(place) && { map: { inside: 0 }, building: "house" as const }),
      };
    }),
  );
  const floors = $derived(ground.floors.map((one) => ({ ...one, name: one.name || "Ground floor" })));
  const listed = (names: readonly string[]) => new Intl.ListFormat("en").format(names);
  const href = $derived("scene" in map.to ? address.sceneMap(map.to.scene) : address.map(map.to.story));

  async function keep() {
    if (onkeep) return onkeep();
    busy = true;
    await map.keep().finally(() => (busy = false));
  }
</script>

<!-- A map that somebody drafts while its page is not open. Nothing is saved before "Keep". -->
<div class="card">
  <div class={["hold", { closer: !isStill }]} inert={isStill} aria-hidden={isStill || undefined}>
    <!-- Put into view anew, for the room that it has now. -->
    {#key `${ground.map} ${isStill}`}
      <GroundMap
        ground={{ ...ground, floors }}
        {...drawnAs(page, map.draft ? undefined : pictures.get(under))}
        {places}
        people={[]}
        unplayed
        own={page.maps.atlas.own}
        pictures={page.addresses}
        proposed={drafting.proposed}
        bind:open
        bind:floor={() => drafting.floor, (floor) => (drafting.floor = floor)}
        onopen={(place) => {
          const inner = drafting.mapIn(place.id as Place);
          if (inner) page.visit(inner.map);
        }}
      />
    {/key}
  </div>
  <div class="row">
    <Button small icon={isStill ? "show" : "hide"} aria-expanded={!isStill} onclick={() => (isStill = !isStill)}>
      {isStill ? "Look closer" : "Make it small"}
    </Button>
    {#if outer}<Button small icon="back" onclick={() => page.visit(outer.id)}>{outer.name}</Button>{/if}
    {#if map.isKept}<Button small icon="map" {href}>Open the map</Button>{/if}
  </div>
  {#if map.draft && drafting.others.length}
    <p class="note">It also changes the inside of {listed(drafting.others)}.{isStill ? "" : " Tap a place to look inside."}</p>
  {/if}
  {#if map.problem}<Notice look="warning">{map.problem}</Notice>{/if}
  {#if drafting.leftOut.length}
    <div class="note" role="status">
      {#each drafting.leftOut.slice(0, 4) as line, index (index)}<p>{line}</p>{/each}
    </div>
  {/if}
  {#if map.draft}
    <div inert={busy}>
      <MapDraft
        asked={map.draft.asked}
        bind:steps={() => drafting.lines, (lines) => (drafting.lines = lines as typeof drafting.lines)}
        onkeep={() => void keep()}
        onundo={() => {
          map.drop();
          ondrop?.();
        }}
        onchange={() => onchange(map.drop())}
      />
    </div>
  {:else if map.isKept}
    <p class="note" role="status">The map is kept.</p>
  {/if}
</div>

<style>
  .card {
    display: grid;
    gap: 9px;
  }
  .hold {
    height: 320px;
    overflow: hidden;
    border-radius: var(--r);
  }
  .hold.closer {
    height: min(70vh, 560px);
  }
  /* Nobody can press it there. */
  .hold:not(.closer) :global(.zoom) {
    display: none;
  }
  /* On the page of a map it stands at the edge of the screen, and here it does not. */
  .card :global(section) {
    border-radius: var(--r-big);
    box-shadow: none;
    background: var(--soft);
  }
  .card :global(section ul) {
    max-height: 246px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .note {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
    overflow-wrap: anywhere;
  }
</style>
