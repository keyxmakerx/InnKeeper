<script lang="ts">
  import type { Ground } from "../../engine/types/Ground";
  import type { MapItem } from "../../engine/types/MapItem";
  import type { MapLooks } from "../../engine/types/MapLooks";
  import type { MapGround } from "../../protocol/MapGround";
  import type { MapPlace } from "../../protocol/MapPlace";
  import type { MapThingKind } from "../../protocol/MapThingKind";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import type { MapTheme } from "../../ui/map-themes";
  import Select from "../../ui/Select.svelte";
  import Slider from "../../ui/Slider.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import Colours from "./Colours.svelte";
  import { again, freshName, type Making, madeFrom } from "./own/making";
  import type { MapPage } from "./page.svelte";
  import { isOn } from "./people";
  import { signOffers, things } from "./things";

  type Props = {
    page: MapPage;
    item: MapItem;
    theme: MapTheme;
    /** The picture of a place, where it has one. */
    src?: string;
    /** Where the place is written, and its picture chosen. */
    written?: string;
    /** Makes a place of the story out of one that only the map knows. */
    onkeep: () => void;
    /** Opens the sheet for something of one's own. */
    onmake: (making: Making) => void;
    onclose: () => void;
  };
  let { page, item, theme, src, written, onkeep, onmake, onclose }: Props = $props();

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
  /** What the user made, which this is one of. */
  const mine = $derived.by(() => {
    const id = marker?.own ?? (thing && typeof thing.thing !== "string" ? thing.thing.own : undefined);
    return page.made.find((one) => one.id === id);
  });
  // Something of one's own has all its colours already.
  const colour = $derived(mine ? undefined : (shape?.colour ?? thing?.colour ?? marker?.colour));

  const kinds: { value: MapGround; label: string }[] = [
    { value: "ground", label: "Ground" },
    { value: "growth", label: "Green" },
    { value: "water", label: "Water" },
    { value: "paved", label: "Paved" },
    { value: "open", label: "Bare" },
    { value: "rise", label: "Hill" },
  ];
  const isGround = $derived(kinds.some(({ value }) => value === shape?.ground));

  const formOf = ({ thing, form }: { thing: MapThingKind; form: string }) =>
    typeof thing === "string" ? `${thing}/${form}` : `own/${thing.own}`;
  const offers = $derived([
    ...page.made.map(({ id, name }) => ({ thing: { own: id }, form: "", label: name })),
    ...things,
  ]);
  const forms = $derived(
    thing && offers.some((one) => formOf(one) === formOf(thing))
      ? offers.map((one) => ({ value: formOf(one), label: one.label }))
      : [],
  );
  function reform(value: string) {
    const one = offers.find((offer) => formOf(offer) === value);
    if (one) look("form", { thing: one.thing, form: one.form });
  }

  // Something of one's own.
  const base = $derived(thing && madeFrom(thing, theme));
  function make(name: string, work: Making["work"]) {
    onclose();
    onmake({ id: crypto.randomUUID(), name: freshName(name, page.made), work, isKept: false, where: item });
  }
  function change() {
    if (!mine) return;
    onclose();
    const { made } = mine;
    onmake(again(mine, "picture" in made ? page.addresses[made.picture] : undefined));
  }
  const pictures = $derived(page.made.filter(({ made }) => "picture" in made));

  // Where a place lies.
  const others = $derived(
    ground.spots.flatMap(({ place: other }) =>
      other === place ? [] : [{ value: other as string, label: page.nameOf(other) }],
    ),
  );
  /** The maps that it can lie on, and the places that would get one with it. */
  const wheres = $derived.by(() => {
    if (!place) return [];
    const { atlas } = maps;
    const isWithin = (map: Ground | undefined, deep = 0): boolean =>
      !!map?.inside && deep < 9 && (map.inside === place || isWithin(atlas.maps.find((one) => isOn(one, map.inside!)), deep + 1));
    const on = atlas.maps.filter((map) => !isWithin(map));
    const without = ground.spots.filter((one) => one.place !== place && !page.mapIn(one.place));
    return [
      ...on.map((map) => ({ value: map.map, label: map.inside ? `Inside ${page.nameOf(map.inside)}` : page.nameOfMap(map) })),
      ...without.map((one) => ({ value: one.place as string, label: `Inside ${page.nameOf(one.place)}` })),
    ];
  });
  function put(where: string) {
    if (!place || where === ground.map) return;
    const from = ground.map;
    const hasMore = page.mapIn(place) || page.crowd.inside.get(place);
    const isMap = maps.atlas.maps.some(({ map }) => map === where);
    onclose();
    if (!page.carry(place, isMap ? { map: where } : { inside: where as MapPlace })) return;
    const label = page.ground.inside ? `inside ${page.nameOf(page.ground.inside)}` : `on “${page.nameOfMap(page.ground)}”`;
    toast(`${page.nameOf(place)} is ${label} now${hasMore ? ", with all that is in it" : ""}.`, () => {
      page.undo();
      page.visit(maps.idOf(from));
      page.picked = { place };
    });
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
          ...pictures.map(({ id, name }) => ({ value: `own/${id}`, label: name })),
          ...signOffers.map(({ sign, label }) => ({ value: sign, label })),
          ...(signOffers.some(({ sign }) => sign === marker.sign) ? [] : [{ value: marker.sign, label: "Pin" }]),
        ]}
        value={mine ? `own/${mine.id}` : marker.sign}
        onchange={({ currentTarget: { value } }) =>
          look("sign", value.startsWith("own/") ? { own: value.slice("own/".length) } : { sign: value })}
      />
      {#if !mine}
        <div><Button icon="picture" onclick={() => make("My picture", { picture: {} })}>Use a picture of yours</Button></div>
      {/if}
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
          value={formOf(thing)}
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
      {#if base}
        <div>
          <Button icon="edit" onclick={() => make(base.name, base.work)}>Make it one of your own</Button>
        </div>
      {/if}
    {/if}
    {#if mine}
      <div><Button icon="edit" onclick={change}>Change “{mine.name}”</Button></div>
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
      {#if !shape}
        <div class="sign">
          {#if src}<img {src} alt="" />{/if}
          {#if written}
            <p>{src ? "The drawn map shows this picture." : "The drawn map shows a picture of it, if it has one."}</p>
            <Button icon="picture" href={written}>{src ? "Change the picture" : "Give it a picture"}</Button>
          {:else}
            <p>As a place of this {page.story.isScene ? "scene" : "story"} it can have a picture and a text.</p>
            <Button icon="add" onclick={onkeep}>Make it a place of this {page.story.isScene ? "scene" : "story"}</Button>
          {/if}
        </div>
      {/if}
      {#if wheres.length > 1}
        <Select
          label="Where it is"
          hint="Its rooms and whoever is there go with it."
          options={wheres}
          value={ground.map}
          onchange={(event) => put(event.currentTarget.value)}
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
  .sign {
    display: grid;
    justify-items: start;
    gap: 10px;
  }
  .sign img {
    width: 100%;
    max-height: 200px;
    border-radius: var(--r);
    object-fit: cover;
  }
</style>
