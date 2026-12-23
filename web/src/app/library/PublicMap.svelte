<script lang="ts">
  import { mapSecrets, showMaps } from "../../engine/map";
  import type { MapPlace as Place } from "../../protocol/MapPlace";
  import type { PublicStory } from "../../protocol/PublicStory";
  import GroundMap from "../../ui/GroundMap.svelte";
  import Icon from "../../ui/Icon.svelte";
  import type { MapPlace } from "../../ui/map";
  import Segments from "../../ui/Segments.svelte";
  import { piecesOf } from "./lines";
  import { readable } from "../characters/filled-in";

  type Props = {
    /** An item about maps. Drawn from nothing else, so whoever publishes it sees what everybody will. */
    story: PublicStory;
    spoilers?: boolean;
    /** Only the first map, for the small picture on a card. */
    still?: boolean;
    picture?: (number: number) => string | undefined;
    want?: (number: number) => void;
  };
  let { story, spoilers = false, still = false, picture = () => undefined, want = () => {} }: Props = $props();

  const shown = $derived(showMaps(story, spoilers));
  const atlas = $derived(shown?.atlas);
  let wanted = $state<string>();
  let open = $state<string>();
  let floor = $state<string>();
  let view = $state<"map" | "list">("map");
  const ground = $derived(atlas?.maps.find(({ map }) => map === wanted) ?? atlas?.maps[0]);

  const names = $derived(new Map(shown?.names.map(({ place, name }) => [place, name])));
  const nameOf = (place: Place) => names.get(place) ?? "";
  const numbers = $derived(new Map(shown?.pictures.map(({ id, number }) => [id, number])));

  /** The ids of the places are only good for this drawing, so its texts are found by their order. */
  const texts = $derived.by(() => {
    const pieces = new Map(piecesOf(story).map((piece) => [piece.number, piece]));
    const { body } = story;
    const all = body !== "lorebook" && "map" in body ? body.map.places : [];
    const secret = spoilers ? undefined : mapSecrets(story)?.places;
    const seen = all.flatMap((one, at) => (secret?.[at] ? [] : ["piece" in one ? pieces.get(one.piece) : undefined]));
    return new Map(
      shown?.names.map(({ place }, at) => {
        const open = seen[at]?.sections.find(({ reader, text }) => reader === "everyone" && text);
        return [place, readable(seen[at]?.summary || open?.text || "")];
      }),
    );
  });
  const places = $derived(
    ground?.spots.map(({ place }): MapPlace => {
      const holds = ground.within.flatMap((one) => (one.inside === place ? [nameOf(one.place)] : []));
      const text = texts.get(place);
      return {
        id: place,
        name: nameOf(place),
        icon: "place",
        been: "",
        ...(text && { text }),
        ...(holds.length && { holds }),
        ...(atlas?.maps.some(({ inside }) => inside === place) && { map: { inside: 0 } }),
      };
    }) ?? [],
  );
  const own = $derived(atlas?.own ?? []);
  const pictures = $derived(
    Object.fromEntries(
      own.flatMap(({ made }) => {
        const src = "picture" in made ? picture(numbers.get(made.picture) ?? -1) : undefined;
        return "picture" in made && src ? [[made.picture, src]] : [];
      }),
    ),
  );
  $effect(() => {
    for (const { made } of own) {
      const number = "picture" in made ? numbers.get(made.picture) : undefined;
      if (number !== undefined) want(number);
    }
  });

  const isOn = (map: NonNullable<typeof ground>, place: Place) =>
    map.spots.some((one) => one.place === place) || map.within.some((one) => one.place === place);
  const outer = $derived.by(() => {
    const inside = ground?.inside;
    return inside ? atlas?.maps.find((map) => isOn(map, inside)) : undefined;
  });
  function visit(map: string) {
    open = floor = undefined;
    wanted = map;
  }
  const titleOf = (map: NonNullable<typeof ground>) =>
    map.name || (map.inside && nameOf(map.inside)) || "The map";
  const floors = $derived(ground?.floors.map((one) => ({ ...one, name: one.name || "Ground floor" })) ?? []);
</script>

{#if ground}
  {#if !still}
    <div class="top">
      <p>
        {#if outer}
          {const map = $derived(outer)}
          <button type="button" onclick={() => visit(map.map)}><Icon name="back" size={16} />{titleOf(map)}</button>
          <b>{titleOf(ground)}</b>
        {/if}
      </p>
      <Segments
        label="How to look at it"
        options={[
          { value: "map", label: "Map" },
          { value: "list", label: "List" },
        ]}
        bind:value={view}
      />
    </div>
  {/if}
  {#if ground.cut && !still}
    <p>There is more on this map than can be drawn. Nothing of it is lost for whoever takes it.</p>
  {/if}
  <div class={["hold", { still, list: view === "list" }]}>
    {#key ground.map}
      <GroundMap
        ground={{ ...ground, floors }}
        {places}
        people={[]}
        unplayed
        {own}
        {pictures}
        list={view === "list"}
        bind:open
        bind:floor
        onopen={(place) => {
          const inner = atlas?.maps.find(({ inside }) => inside === place.id);
          if (inner) visit(inner.map);
        }}
      />
    {/key}
  </div>
{/if}

<style>
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
  }
  p {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin: 0;
    overflow-wrap: anywhere;
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 44px;
    color: inherit;
    font: inherit;
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .hold {
    height: clamp(340px, 58vh, 560px);
  }
  .hold.list {
    height: auto;
  }
  .hold.still {
    height: 100%;
  }
</style>
