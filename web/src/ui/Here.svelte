<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";
  import type { Speaker } from "./cast";
  import Icon from "./Icon.svelte";
  import type { MapPerson, MapPlace } from "./map";
  import Portrait from "./Portrait.svelte";

  type Props = {
    /** Where the persona is. */
    here: MapPlace;
    /** Where that lies, such as "In the Lantern Inn". */
    lies?: string;
    /** Who is in the scene with the persona. */
    company: readonly Speaker[];
    /** Who is on the way here, as far as the persona knows. */
    coming: readonly MapPerson[];
    /** Everybody on this map, for saying who is where one can go. */
    people: readonly MapPerson[];
    near: readonly MapPlace[];
    /** The way out of a map that lies in a place of another one. */
    out?: Pick<MapPlace, "id" | "name">;
    /** A small piece of the map, with nothing to press. */
    map: Snippet;
    onmap: () => void;
    ongo: (place: Pick<MapPlace, "id" | "name">) => void;
    /** Corrects where the story is. */
    onwrong?: () => void;
  };

  let { here, lies, company, coming, people, near, out, map, onmap, ongo, onwrong }: Props = $props();
  const at = (place: string) => people.filter((one) => one.place === place && !one.heading && !one.self);
</script>

<!-- Where the persona is, in a `Dialog` that a tap on the place opens. -->
<h3>{here.name}</h3>
{#if lies}<p class="lies">{lies}</p>{/if}
<div class="peek">{@render map()}</div>
{#if here.text}<p>{here.text}</p>{:else}<p class="lies">No description yet.</p>{/if}
{#if company.length || coming.length}
  <ul class="who" aria-label="Who is here">
    {#each company as one (one.id)}<li><Portrait name={one.name} src={one.src} accent={one.accent} size="small" /><span><b>{one.name}</b>Here</span></li>{/each}
    {#each coming as one (one.id)}<li><Portrait name={one.name} src={one.src} accent={one.accent} size="small" /><span><b>{one.name}</b>On the way here</span></li>{/each}
  </ul>
{/if}
{#if near.length || out}
  <h4>From here you can go to</h4>
  <ul class="near">
    {#each near as place (place.id)}
      <li>
        <button type="button" onclick={() => ongo(place)}>
          <span class="words"><b>{place.name}</b>
            {#each at(place.id) as one (one.id)}<span>{one.name} {one.said ? "is said to be there" : one.seen !== undefined ? `was there${one.seen ? `, ${one.seen}` : ""}` : "is there"}</span>{/each}
          </span>
          <Icon name="next" size={18} />
        </button>
      </li>
    {/each}
    {#if out}
      <li>
        <button type="button" onclick={() => ongo(out)}>
          <span class="words"><b>Out to {out.name}</b></span>
          <Icon name="door" size={18} />
        </button>
      </li>
    {/if}
  </ul>
{/if}
<div class="do">
  <Button icon="map" onclick={onmap}>Whole map</Button>
  {#if onwrong}<Button onclick={onwrong}>We are somewhere else</Button>{/if}
</div>

<style>
  h3 {
    font: 700 25px/1.2 var(--head);
  }
  h4 {
    margin: 18px 0 4px;
    font: 600 15px/1.3 var(--ui);
  }
  .lies {
    color: var(--mut);
    font-size: 15px;
  }
  .peek {
    height: 210px;
    margin: 4px -8px 6px;
  }
  .who {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 22px;
    margin-top: 12px;
  }
  .who li {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .who span,
  .words {
    color: var(--mut);
    font-size: 14px;
    line-height: 1.35;
  }
  b {
    display: block;
    color: var(--ink);
    font-size: 16px;
  }
  .words span {
    display: block;
  }
  .near button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: calc(100% + 20px);
    min-height: 48px;
    margin: 0 -10px;
    padding: 7px 10px;
    border-radius: var(--r);
    text-align: left;
    transition: background 0.2s ease;
  }
  .near button:hover {
    background: var(--soft);
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 18px;
  }
</style>
