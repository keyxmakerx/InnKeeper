<script lang="ts">
  import { untrack } from "svelte";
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
  };
  let { playing, open = $bindable(), face, ongo }: Props = $props();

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
  const near = $derived.by(() => {
    if (!here) return [];
    const joined = known.waysFrom(here);
    // With no way anywhere yet, one can still go to what else is on the map.
    const others = ground.spots.map(({ place }) => place);
    const all = [...new Set([...joined, ...others])];
    return all.filter((one) => one !== here && one !== outside).slice(0, MOST_NEAR).map(shown);
  });

  const company = $derived(story.stage.map(face));
  const coming = $derived(people.filter((one) => one.heading?.to === here && !story.stage.includes(one.id)));

  let correcting = $state(false);
  let name = $state("");
  function correct(event: SubmitEvent) {
    event.preventDefault();
    const place = name.trim();
    if (place) void story.correctStamp({ time: story.stamp?.time ?? "", place });
    correcting = false;
  }
</script>

<Dialog title="Here" side bind:open onclose={() => (correcting = false)}>
  {#if open && here}
    <Here
      here={shown(here)}
      lies={outside && `In ${known.nameOf(outside)}`}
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
      onwrong={correcting
        ? undefined
        : () => {
            name = story.stamp?.place ?? "";
            correcting = true;
          }}
    >
      {#snippet map()}
        <GroundMap {ground} places={drawn} {people} floor={known.floor} peek />
      {/snippet}
    </Here>
    {#if correcting}
      <form onsubmit={correct}>
        <TextField label="Where the story is" placeholder="The common room" maxlength={200} bind:value={name} />
        <p>Every character’s AI is told this from here on.</p>
        <div><Button look="main" type="submit">Change</Button></div>
      </form>
    {/if}
  {/if}
</Dialog>

<style>
  form {
    display: grid;
    gap: 10px;
    margin-top: 18px;
  }
  p {
    color: var(--mut);
  }
</style>
