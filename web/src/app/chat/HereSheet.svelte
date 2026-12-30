<script lang="ts">
  import { type Snippet, untrack } from "svelte";
  import type { MapPlace as Place } from "../../protocol/MapPlace";
  import Button from "../../ui/Button.svelte";
  import type { Speaker as Shown } from "../../ui/cast";
  import Dialog from "../../ui/Dialog.svelte";
  import GroundMap from "../../ui/GroundMap.svelte";
  import Here from "../../ui/Here.svelte";
  import type { MapPerson, MapPlace } from "../../ui/map";
  import TextField from "../../ui/TextField.svelte";
  import { address } from "../shell/address";
  import type { Playing } from "./playing.svelte";

  type Props = {
    playing: Playing;
    open: boolean;
    /** Someone as the shared parts show them. */
    face: (id: string) => Shown;
    ongo: (place: string) => void;
    /** Who is here, where that has no place beside the story. */
    people?: Snippet;
  };
  let { playing, open = $bindable(), face, ongo, people: who }: Props = $props();

  /** The most places to offer. The map has them all. */
  const MOST_NEAR = 8;

  // It stays the same as long as the story is open.
  const { story, places } = untrack(() => playing);
  const { map: known } = places;
  const ground = $derived(known.ground);
  const here = $derived(known.here);

  const people = $derived(
    known.crowd.people.map((one): MapPerson => {
      const { src } = face(one.id);
      return src ? { ...one, src } : one;
    }),
  );
  const shown = (place: Place): MapPlace => {
    const text = known.textOf(place);
    return { id: place, name: known.nameOf(place), icon: "place", ...(text ? { text } : {}) };
  };
  const drawn = $derived(ground.spots.map(({ place }) => shown(place)));

  /** The larger place that this map lies in. */
  const outside = $derived(ground.inside ?? undefined);
  /** Or the room, if the map is that of the house where one is. */
  const lies = $derived.by(() => {
    if (outside !== here) return outside && `In ${known.nameOf(outside)}`;
    return known.room && known.room !== here ? known.nameOf(known.room) : undefined;
  });
  const near = $derived.by(() => {
    if (!here) return [];
    const joined = known.waysFrom(here);
    // With no way anywhere yet, one can still go to what else is on the map.
    const others = ground.spots.map(({ place }) => place);
    const all = [...new Set([...joined, ...others])];
    return all.filter((one) => ![here, known.room, outside].includes(one)).slice(0, MOST_NEAR).map(shown);
  });

  const company = $derived(who ? [] : story.stage.map(face));
  const coming = $derived(people.filter((one) => one.heading?.to === here && !story.stage.includes(one.id)));

  let correcting = $state(false);
  let name = $state("");
  function wrong() {
    name = story.stamp?.place ?? "";
    correcting = true;
  }
  function correct(event: SubmitEvent) {
    event.preventDefault();
    const place = name.trim();
    if (place) void story.correctStamp({ time: story.stamp?.time ?? "", place });
    correcting = false;
  }
</script>

<Dialog title="Here" side={!who} bind:open onclose={() => (correcting = false)}>
  {#if open && who}<div class="who">{@render who()}</div>{/if}
  {#if open && here}
    <Here
      here={shown(here)}
      {lies}
      {company}
      {coming}
      {people}
      {near}
      out={outside && { id: outside, name: known.nameOf(outside) }}
      onmap={() => (location.hash = address.map(story.id))}
      ongo={({ name }) => {
        open = false;
        ongo(name);
      }}
      onwrong={correcting ? undefined : wrong}
    >
      {#snippet map()}
        <GroundMap {ground} places={drawn} {people} floor={known.floor} peek />
      {/snippet}
    </Here>
  {:else if open && story.stamp}
    <!-- Whom the user plays has heard nothing yet. The top of the page says as much. -->
    {#if story.stamp.place}<h3>{story.stamp.place}</h3>{/if}
    <p>The map begins with {story.persona?.name || "your persona"}’s first message.</p>
    {#if story.stampable && !correcting}
      <div class="do"><Button onclick={wrong}>We are somewhere else</Button></div>
    {/if}
  {/if}
  {#if open && correcting}
    <form onsubmit={correct}>
      <TextField label="Where the story is" placeholder="The common room" maxlength={200} bind:value={name} />
      <p>Every character’s AI is told this from here on.</p>
      <div><Button look="main" type="submit">Change</Button></div>
    </form>
  {/if}
</Dialog>

<style>
  h3 {
    font: 700 25px/1.2 var(--head);
  }
  .who:not(:last-child) {
    margin-bottom: 22px;
  }
  .do {
    margin-top: 18px;
  }
  form {
    display: grid;
    gap: 10px;
    margin-top: 18px;
  }
  p {
    color: var(--mut);
  }
</style>
