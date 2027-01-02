<script lang="ts">
  import type { MapOffer } from "../../engine/types/MapOffer";
  import type { MapPick } from "../../engine/types/MapPick";
  import type { NamedPart } from "../../engine/types/NamedPart";
  import type { OfferedPlace } from "../../engine/types/OfferedPlace";
  import type { MapPlace } from "../../protocol/MapPlace";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Row from "../../ui/Row.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { nameKey, openMaps, wayKey, withOuter } from "./own-map.svelte";

  type Props = {
    offer: MapOffer;
    pick: MapPick;
    /** Places whose text an AI wrote on, out of the story. */
    written?: ReadonlySet<string>;
    /** Places that only somebody who is a spoiler brings along. */
    secret?: ReadonlySet<string>;
    /** What it comes along with, whose lorebooks say which texts go. */
    along?: "scene" | "story" | undefined;
    /** Pictures under the map can go along, because it stays the user's own. */
    under?: boolean;
  };
  let { offer, pick = $bindable(), written = new Set(), secret = new Set(), along, under = false }: Props = $props();
  const scene = $derived(!!along);

  const picked = $derived(new Set(pick.places));
  const texts = $derived(new Set(pick.texts));
  const ways = $derived(new Set(pick.ways.map(wayKey)));
  const nameOf = $derived(new Map(offer.places.map(({ place, name }) => [place, name || "Untitled"])));
  /** Those on the map itself, and on the smaller maps that go along. */
  const shown = $derived.by(() => {
    const maps = scene ? openMaps(offer, pick) : new Set([pick.map, ...pick.inner]);
    return offer.places.filter(({ map }) => maps.has(map));
  });
  const groups = $derived(
    (
      [
        ["own", "Places you wrote or drew", "place"],
        ["story", `Places that only the ${along ?? "story"} or an AI named`, "scroll"],
        ["spoiler", "Places marked as spoilers", "eye"],
      ] as const
    )
      .map(([source, title, icon]) => ({ source, title, icon, places: shown.filter((one) => one.source === source) }))
      .filter(({ places }) => places.length),
  );
  const offeredWays = $derived(
    offer.ways.filter(({ between: [from, to] }) => picked.has(from) && picked.has(to)),
  );
  const inner = $derived(offer.maps.filter(({ map, inside }) => map !== pick.map && inside && picked.has(inside)));
  /** One tick for all of a map that have the same name. Each goes only with its place. */
  const names = $derived(
    [pick.map, ...pick.inner].flatMap((map) => {
      const all = new Map<string, { name: string; on: NamedPart; ids: [string, string][] }>();
      for (const one of offer.names) {
        if (one.map !== map || (one.belongs && !picked.has(one.belongs))) continue;
        const key = `${one.on} ${one.name}`;
        const known = all.get(key) ?? { name: one.name, on: one.on, ids: [] };
        known.ids.push(nameKey(one));
        all.set(key, known);
      }
      const itself = offer.maps.find((one) => one.map === map);
      const called = itself?.name || (itself?.inside && nameOf.get(itself.inside)) || "";
      return all.size ? [{ map, called, all: [...all.values()] }] : [];
    }),
  );
  const named = $derived(new Set(pick.names.map((one) => one.join())));
  const isNamed = (ids: readonly [string, string][]) => ids.every((one) => named.has(one.join()));
  function putNames(ids: readonly [string, string][], on: boolean) {
    const which = new Set(ids.map((one) => one.join()));
    pick = { ...pick, names: [...pick.names.filter((one) => !which.has(one.join())), ...(on ? ids : [])] };
  }
  const pictures = $derived(
    (under ? offer.maps : [])
      .filter(({ map }) => map === pick.map || pick.inner.includes(map))
      .flatMap(({ name, pictures }) => pictures.map((floor) => ({ id: floor.id, name: floor.name || name || "The map" }))),
  );

  function put(places: readonly OfferedPlace[], on: boolean) {
    const which = new Set(places.map(({ place }) => place));
    const others = pick.places.filter((one) => !which.has(one));
    // A room of a scene brings its house.
    const brings = on && scene ? withOuter(offer, pick.map, which) : { places: which, inner: [] };
    const next = on ? [...new Set([...others, ...brings.places])] : others;
    const has = new Set(next);
    // Ways that the user drew come back with their places.
    const back = offer.ways.filter(
      ({ drawn, between: [from, to] }) =>
        on && drawn && has.has(from) && has.has(to) && (brings.places.has(from) || brings.places.has(to)),
    );
    const kept = pick.ways.filter(([from, to]) => has.has(from) && has.has(to));
    const keys = new Set(kept.map(wayKey));
    pick = {
      ...pick,
      places: next,
      texts: pick.texts.filter((one) => has.has(one)),
      ways: [...kept, ...back.map(({ between }) => between).filter((one) => !keys.has(wayKey(one)))],
      inner: [...new Set([...pick.inner, ...brings.inner])].filter((one) => {
        const inside = offer.maps.find(({ map }) => map === one)?.inside;
        return inside && has.has(inside);
      }),
    };
  }
  const flip = <T,>(all: readonly T[], one: T, on: boolean) => [...all.filter((other) => other !== one), ...(on ? [one] : [])];
  function flipWay(between: [MapPlace, MapPlace], on: boolean) {
    const others = pick.ways.filter((one) => wayKey(one) !== wayKey(between));
    pick = { ...pick, ways: on ? [...others, between] : others };
  }
</script>

<div class="all">
  {#each groups as { source, title, icon, places } (source)}
    {const count = $derived(places.filter(({ place }) => picked.has(place)).length)}
    <Row {title} {icon} line="{count} of {places.length} go along" open={source === "own" || (source === "story" && scene)}>
      {#if source === "story" && along === "scene"}
        <p class="quiet">Keeper can have thought these up, or they stand in how the scene begins. Look at each name before it goes along.</p>
      {:else if source === "story"}
        <Notice look="warning">
          These names come out of what was written while playing, also by others, or were thought up by
          an AI that had read it. Look at each one.
        </Notice>
      {:else if source === "spoiler" && along === "story"}
        <p class="quiet">Whoever gets the copy can read these. On their map they stay covered until the story shows them.</p>
      {:else if source === "spoiler"}
        <p class="quiet">
          Whoever takes the {scene ? "scene" : "map"} sees these only once they ask for the spoilers.
        </p>
      {/if}
      {#if places.length > 3}
        <div class="row">
          <Button small disabled={count === places.length} onclick={() => put(places, true)}>All of them</Button>
          <Button small disabled={!count} onclick={() => put(places, false)}>None</Button>
        </div>
      {/if}
      <ul>
        {#each places as one (one.place)}
          <li>
            <Switch
              look="box"
              label={one.name || "Untitled"}
              {...secret.has(one.place) && { hint: "Stands in the lorebook of somebody who is a spoiler. On the map everybody sees its name at once. Mark the place as a spoiler to hide it." }}
              {...one.in_spoiler && { hint: "Lies in a place marked as a spoiler, so it shows only with that." }}
              bind:checked={() => picked.has(one.place), (on) => put([one], on)}
            />
            {#if one.has_text && picked.has(one.place) && !scene}
              <div class="text">
                <Switch
                  look="box"
                  label="With its text"
                  aria-label="With its text: {one.name}"
                  {...written.has(one.place) && { hint: "An AI added to it what happened in this story. Read it first." }}
                  bind:checked={
                    () => texts.has(one.place),
                    (on) => (pick = { ...pick, texts: flip(pick.texts, one.place, on) })
                  }
                />
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    </Row>
  {/each}
  {#if offeredWays.length}
    <Row
      title="Ways between them"
      icon="way"
      line="{offeredWays.filter(({ between }) => ways.has(wayKey(between))).length} of {offeredWays.length} go along"
    >
      <ul>
        {#each offeredWays as { between, drawn } (wayKey(between))}
          <li>
            <Switch
              look="box"
              label="{nameOf.get(between[0])} to {nameOf.get(between[1])}"
              {...!drawn && along !== "scene" && { hint: "Only the story shows this one: somebody went there." }}
              bind:checked={() => ways.has(wayKey(between)), (on) => flipWay(between, on)}
            />
          </li>
        {/each}
      </ul>
    </Row>
  {/if}
  {#if inner.length}
    <Row title="Maps inside its places" icon="map" line="{inner.filter(({ map }) => pick.inner.includes(map)).length} of {inner.length} go along">
      <ul>
        {#each inner as { map, name, inside } (map)}
          <li>
            <Switch
              look="box"
              label={name || nameOf.get(inside!) || "Untitled"}
              hint="Its own places come into the lists above."
              bind:checked={
                () => pick.inner.includes(map),
                (on) => {
                  const there = new Set(offer.places.filter((one) => one.map === map).map(({ place }) => place));
                  pick = {
                    ...pick,
                    inner: flip(pick.inner, map, on),
                    places: pick.places.filter((one) => !there.has(one)),
                  };
                  put(offer.places.filter((one) => on && one.map === map && one.source === "own" && !secret.has(one.place)), on);
                }
              }
            />
          </li>
        {/each}
      </ul>
    </Row>
  {/if}
  {#each names as { map, called, all } (map)}
    {const count = $derived(all.filter(({ ids }) => isNamed(ids)).length)}
    <Row
      title={map === pick.map || !called ? "Names written on the map" : `Names written on “${called}”`}
      icon="edit"
      line="{count} of {all.length} go along"
      open={!under}
    >
      {#if along === "scene"}
        <p class="quiet">Keeper can have given these. Without its tick, a wood or a river goes along and its name stays with you.</p>
      {:else if !under}
        <Notice look="warning">
          An AI can have given these while you played. Without its tick, a wood or a river goes along and
          its name stays with you.
        </Notice>
      {/if}
      <ul>
        {#each all as { name, on, ids } (`${on} ${name}`)}
          <li>
            <Switch
              look="box"
              label={name}
              {...on !== "ground" && { hint: on === "floor" ? "A floor." : "What this map is called." }}
              bind:checked={() => isNamed(ids), (on) => putNames(ids, on)}
            />
          </li>
        {/each}
      </ul>
    </Row>
  {/each}
  {#if pictures.length}
    <Row title="Pictures under the map" icon="picture" line="{pictures.filter(({ id }) => pick.pictures.includes(id)).length} of {pictures.length} go along">
      <Notice look="warning">A picture can show what you hid on the map.</Notice>
      <ul>
        {#each pictures as { id, name } (id)}
          <li>
            <Switch
              look="box"
              label={name}
              bind:checked={
                () => pick.pictures.includes(id),
                (on) => (pick = { ...pick, pictures: flip(pick.pictures, id, on) })
              }
            />
          </li>
        {/each}
      </ul>
    </Row>
  {/if}
</div>

<style>
  .all,
  ul {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .text {
    padding-left: 34px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .quiet {
    margin: 0;
    color: var(--mut);
  }
</style>
