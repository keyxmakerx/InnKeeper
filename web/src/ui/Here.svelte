<script lang="ts">
  import Button from "./Button.svelte";
  import Icon from "./Icon.svelte";
  import type { MapTheme } from "./map-themes";
  import type { MapPerson, MapPlace, Scenery, Spot, Way } from "./map";
  import Portrait from "./Portrait.svelte";
  import StoryMap from "./StoryMap.svelte";

  type Props = {
    places: readonly MapPlace[];
    ways: readonly Way[];
    people: readonly MapPerson[];
    scenery?: readonly Scenery[];
    moved?: Readonly<Record<string, Spot>>;
    look?: "drawn" | "solid" | "picture";
    src?: string;
    theme?: MapTheme;
    onmap: () => void;
    ongo: (place: MapPlace) => void;
    /** Corrects where the story is. */
    onwrong?: () => void;
  };

  let { places, ways, people, scenery, moved, look, src, theme, onmap, ongo, onwrong }: Props = $props();
  const self = $derived(people.find((one) => one.self));
  const here = $derived(places.find((one) => one.id === self?.place));
  const near = $derived(places.filter((one) => ways.some(([a, b]) => (a === here?.id && b === one.id) || (b === here?.id && a === one.id))));
  const around = $derived(people.filter((one) => !one.self && one.place === here?.id && !one.heading && !one.seen && !one.said));
  const coming = $derived(people.filter((one) => one.heading?.to === here?.id));
  const at = (place: string) => people.filter((one) => one.place === place && !one.heading);
</script>

<!-- Where the persona is, in a `Dialog` that a tap on the place opens. -->
{#if here}
  <h3>{here.name}</h3>
  <div class="peek"><StoryMap {places} {ways} {people} {scenery} {moved} {look} {src} {theme} peek /></div>
  {#if here.text}<p>{here.text}</p>{/if}
  {#if around.length || coming.length}
    <ul class="who" aria-label="Who is here">
      {#each around as one (one.id)}<li><Portrait name={one.name} src={one.src} accent={one.accent} size="small" /><span><b>{one.name}</b>Here</span></li>{/each}
      {#each coming as one (one.id)}<li><Portrait name={one.name} src={one.src} accent={one.accent} size="small" /><span><b>{one.name}</b>On the way here</span></li>{/each}
    </ul>
  {/if}
  {#if near.length}
    <h4>From here you can go to</h4>
    <ul class="near">
      {#each near as place (place.id)}
        <li>
          <button type="button" onclick={() => ongo(place)}>
            <span class="words"><b>{place.name}</b>
              {#each at(place.id) as one (one.id)}<span>{one.name} {one.said ? "is said to be there" : one.seen ? `was there, ${one.seen}` : "is there"}</span>{/each}
            </span>
            <Icon name="next" size={18} />
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  <div class="do">
    <Button icon="map" onclick={onmap}>Whole map</Button>
    {#if onwrong}<Button onclick={onwrong}>We are somewhere else</Button>{/if}
  </div>
{/if}

<style>
  h3 {
    font: 700 25px/1.2 var(--head);
  }
  h4 {
    margin: 18px 0 4px;
    font: 600 15px/1.3 var(--ui);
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
    border-radius: 10px;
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
