<script lang="ts">
  import type { MapItem } from "../../engine/types/MapItem";
  import type { MapLooks } from "../../engine/types/MapLooks";
  import type { MapGround } from "../../protocol/MapGround";
  import type { MapPlace } from "../../protocol/MapPlace";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import type { MapTheme } from "../../ui/map-themes";
  import Select from "../../ui/Select.svelte";
  import Slider from "../../ui/Slider.svelte";
  import TextField from "../../ui/TextField.svelte";
  import Colours from "./Colours.svelte";
  import type { MapPage } from "./page.svelte";
  import { signOffers, things } from "./things";

  type Props = { page: MapPage; item: MapItem; theme: MapTheme; onclose: () => void };
  let { page, item, theme, onclose }: Props = $props();

  // Everything that is changed while this is open and in one field is one step of Undo.
  const opened = crypto.randomUUID();
  const look = (field: string, looks: MapLooks) => page.look(item, looks, `${opened}/${field}`);

  const { ground, maps } = $derived(page);
  const place = $derived("place" in item ? item.place : undefined);
  const shape = $derived(
    ground.shapes.find((one) =>
      "shape" in item
        ? one.id === item.shape
        : place && one.belongs === place && (one.ground === "room" || one.ground === "building"),
    ),
  );
  const thing = $derived(
    "thing" in item ? ground.things.find(({ id }) => id === item.thing) : undefined,
  );
  const marker = $derived(
    "marker" in item ? ground.markers.find(({ id }) => id === item.marker) : undefined,
  );
  const colour = $derived(shape?.colour ?? thing?.colour ?? marker?.colour);

  const kinds: { value: MapGround; label: string }[] = [
    { value: "ground", label: "Ground" },
    { value: "growth", label: "Green" },
    { value: "water", label: "Water" },
    { value: "paved", label: "Paved" },
    { value: "open", label: "Bare" },
    { value: "rise", label: "Hill" },
  ];
  const isGround = $derived(kinds.some(({ value }) => value === shape?.ground));

  const formOf = (one: { thing: string; form: string }) => `${one.thing}/${one.form}`;
  const forms = $derived(
    thing && things.some((one) => formOf(one) === formOf({ ...thing, thing: String(thing.thing) }))
      ? things.map((one) => ({ value: formOf(one), label: one.label }))
      : [],
  );
  function reform(value: string) {
    const one = things.find((offer) => formOf(offer) === value);
    if (one) look("form", { thing: one.thing, form: one.form });
  }

  // Where a place lies.
  const others = $derived(
    ground.spots.flatMap(({ place: other }) =>
      other === place ? [] : [{ value: other as string, label: page.nameOf(other) }],
    ),
  );
  const elsewhere = $derived(
    maps.atlas.maps.map((map) => ({ value: map.map, label: page.nameOfMap(map) })),
  );
  function putOn(map: string) {
    if (!place || map === ground.map) return;
    const floor = maps.ground(map).floors[0]!.id;
    if (page.take([{ place: { place, at: "anywhere", floor } }], undefined, map)) {
      page.visit(map);
      page.picked = { place };
    }
    onclose();
  }
  function putInside(inside: string) {
    if (!place) return;
    if (page.take([{ inside: { place, inside: inside as MapPlace } }])) page.picked = undefined;
    onclose();
  }

  const belongs = $derived(shape?.belongs ?? thing?.belongs ?? marker?.belongs ?? "");
  const setBelongs = (to: string) =>
    page.take([{ belongs: { item, place: to ? (to as MapPlace) : null } }]);
</script>

<Dialog
  title={place ? page.nameOf(place) : marker ? "Your sign" : "How it looks"}
  side
  open
  {onclose}
>
  <div class="all">
    {#if marker}
      <TextField
        label="Note"
        hint="Only for you. No AI is told of it."
        maxlength={1000}
        value={marker.note}
        oninput={(event) => look("note", { note: event.currentTarget.value })}
      />
      <Select
        label="Sign"
        options={[
          ...signOffers.map(({ sign, label }) => ({ value: sign, label })),
          ...(signOffers.some(({ sign }) => sign === marker.sign) ? [] : [{ value: marker.sign, label: "Pin" }]),
        ]}
        value={marker.sign}
        onchange={(event) => look("sign", { sign: event.currentTarget.value })}
      />
    {/if}
    {#if shape && !place}
      <TextField
        label="Name"
        hint="Shows to you when you change the map."
        maxlength={100}
        value={shape.name}
        onchange={(event) => look("name", { name: event.currentTarget.value.trim() })}
      />
    {/if}
    {#if shape && isGround}
      <Select
        label="What it is"
        options={kinds}
        value={shape.ground ?? "ground"}
        onchange={(event) => look("ground", { ground: event.currentTarget.value as MapGround })}
      />
    {/if}
    {#if thing}
      {#if forms.length}
        <Select
          label="What it is"
          options={forms}
          value={formOf({ ...thing, thing: String(thing.thing) })}
          onchange={(event) => reform(event.currentTarget.value)}
        />
      {/if}
      <Slider
        label="Size"
        min={25}
        max={400}
        step={5}
        format={(size) => `${size} %`}
        value={thing.size}
        oninput={(event) => look("size", { size: Number(event.currentTarget.value) })}
      />
    {/if}
    {#if colour !== undefined}
      <Colours label="Colour" {theme} value={colour} onchange={(to) => look("colour", { colour: to })} />
    {/if}
    {#if shape}
      <Slider
        label="Height"
        min={-4}
        max={8}
        format={(high) => (high === 0 ? "Level" : high > 0 ? `${high} up` : `${-high} down`)}
        value={shape.height}
        oninput={(event) => look("height", { height: Number(event.currentTarget.value) })}
      />
    {/if}

    {#if place}
      {#if elsewhere.length > 1}
        <Select
          label="On which map"
          options={elsewhere}
          value={ground.map}
          onchange={(event) => putOn(event.currentTarget.value)}
        />
      {/if}
      {#if others.length && !shape}
        <Select
          label="Lies inside"
          hint="Then it has no spot of its own. Whoever is in it stands at the outer place."
          options={[{ value: "", label: "Nothing" }, ...others]}
          value=""
          onchange={(event) => putInside(event.currentTarget.value)}
        />
      {/if}
    {:else}
      <Select
        label="Belongs to"
        hint="What belongs to a place shows only while your character knows that place."
        options={[{ value: "", label: "No place. It always shows" }, ...others]}
        value={belongs}
        onchange={(event) => setBelongs(event.currentTarget.value)}
      />
    {/if}
  </div>
  {#snippet actions()}<Button look="main" onclick={onclose}>Done</Button>{/snippet}
</Dialog>

<style>
  .all {
    display: grid;
    gap: 20px;
  }
</style>
