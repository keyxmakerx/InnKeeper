<script lang="ts">
  import type { Ground } from "../../engine/types/Ground";
  import type { MapOwnThing } from "../../protocol/MapOwnThing";
  import type { MapThingKind } from "../../protocol/MapThingKind";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import { kindOf, lookOf, signOf } from "../../ui/ground";
  import Icon from "../../ui/Icon.svelte";
  import type { MapTheme } from "../../ui/map-themes";
  import SearchField from "../../ui/SearchField.svelte";
  import Segments from "../../ui/Segments.svelte";
  import ThingPicture from "../../ui/ThingPicture.svelte";
  import Elsewhere from "./own/Elsewhere.svelte";
  import type { Theirs } from "./own/others";
  import { found, groupsFor, inTheme, signOffers, type ThingOffer, things } from "./things";

  type Props = {
    open: boolean;
    ground: { things: readonly Pick<Ground["things"][number], "thing" | "form">[] };
    theme: MapTheme;
    /** The map shows rooms. */
    inside: boolean;
    /** What the person made for this story, and where the pictures among it are. */
    made: readonly MapOwnThing[];
    pictures: Readonly<Record<string, string>>;
    onthing: (offer: Pick<ThingOffer, "form"> & { thing: MapThingKind }) => void;
    /** Lays many of them with a brush. Leave out where there is no ground for it. */
    onbrush?: (() => void) | undefined;
    onsign: (sign: string) => void;
    onownsign: (own: string) => void;
    /** Makes a new one, for the map or as a sign. */
    onmake: (as: "new" | "sign") => void;
    onchange: (own: MapOwnThing) => void;
    /** What the person made for other stories, to have it here too. */
    elsewhere: readonly Theirs[];
    /** These show now, so their pictures are wanted. */
    onshow: (theirs: readonly Theirs[]) => void;
    oncopy: (theirs: Theirs, as: "new" | "sign") => void;
  };
  let {
    open = $bindable(),
    ground,
    theme,
    inside,
    made,
    pictures,
    onthing,
    onbrush,
    onsign,
    onownsign,
    onmake,
    onchange,
    elsewhere,
    onshow,
    oncopy,
  }: Props = $props();
  let hold = $state<"things" | "signs">("things");
  let query = $state("");

  const isUsed = ({ thing, form }: ThingOffer) =>
    ground.things.some((one) => one.thing === thing && one.form === form);
  const shown = $derived.by(() => {
    if (query.trim()) return [{ name: "Found", things: inTheme(found(things, query), theme) }];
    const all = groupsFor(inside).map(({ name, things }) => ({ name, things: inTheme(things, theme) }));
    const used = all.flatMap(({ things }) => things).filter(isUsed);
    return used.length ? [{ name: "Used on this map", things: used }, ...all] : all;
  });
  const marks = $derived(found(signOffers, query));
  const own = $derived(found(made.map((one) => ({ one, label: one.name, words: "" })), query).map(({ one }) => one));
  const signed = $derived(own.filter(({ made }) => "picture" in made));
  const theirs = $derived(
    found(elsewhere.map((one) => ({ one, label: one.own.name, words: one.story })), query)
      .map(({ one }) => one)
      .filter(({ own }) => hold === "things" || "picture" in own.made),
  );
  /** The next one that is chosen gets changed, and not put on the map. */
  let isChanging = $state(false);

  function done(choose: () => void) {
    open = false;
    query = "";
    isChanging = false;
    choose();
  }
</script>

{#snippet others(as: "new" | "sign")}
  {#if theirs.length}
    <Elsewhere {theirs} isFound={!!query.trim()} {theme} {pictures} {onshow} onchoose={(one) => done(() => oncopy(one, as))} />
  {/if}
{/snippet}

<Dialog title="What do you want to put there?" bind:open>
  <div class="sheet">
    <Segments
      label="What to choose from"
      options={[
        { value: "things", label: "Things" },
        { value: "signs", label: "Your own signs" },
      ]}
      bind:value={hold}
    />
    <SearchField label={hold === "things" ? "Search things" : "Search signs"} bind:value={query} />
    {#if hold === "things"}
      {#if onbrush && !query.trim() && !isChanging}
        <div><Button icon="leaf" onclick={() => done(onbrush)}>Many at once, with a brush</Button></div>
      {/if}
      {#if own.length || !query.trim()}
        <section>
          <div class="head">
            <h3>Your own</h3>
            {#if made.length}
              <Button small icon="edit" aria-pressed={isChanging} onclick={() => (isChanging = !isChanging)}>
                {isChanging ? "Tap the one to change" : "Change one"}
              </Button>
            {/if}
          </div>
          <div class="grid">
            {#if !query.trim() && !isChanging}
              <button type="button" class="new" onclick={() => done(() => onmake("new"))}>
                <Icon name="add" size={28} />
                Make your own
              </button>
            {/if}
            {#each own as one (one.id)}
              <button
                type="button"
                class={["thing", { changing: isChanging }]}
                onclick={() => done(isChanging ? () => onchange(one) : () => onthing({ thing: { own: one.id }, form: "" }))}
              >
                <ThingPicture {...lookOf(one.made, pictures)} {theme} />
                {one.name}
              </button>
            {/each}
          </div>
        </section>
      {/if}
      {#if !isChanging}{@render others("new")}{/if}
      {#each shown as group (group.name)}
        <section>
          <h3>{group.name}</h3>
          <div class="grid">
            {#each group.things as offer (offer.label)}
              <button type="button" class="thing" onclick={() => done(() => onthing(offer))}>
                <ThingPicture kind={kindOf(offer.thing, offer.form)} form={offer.form} {theme} />
                {offer.label}
              </button>
            {:else}
              {#if !own.length && !theirs.length}<p>Nothing has that name.</p>{/if}
            {/each}
          </div>
        </section>
      {/each}
    {:else}
      <p>Signs are for you. No AI is told of them.</p>
      <div class="grid">
        {#if !query.trim()}
          <button type="button" onclick={() => done(() => onmake("sign"))}>
            <Icon name="add" size={28} />
            A picture of yours
          </button>
        {/if}
        {#each signed as { id, name, made } (id)}
          {const { made: look } = $derived(lookOf(made, pictures))}
          <button type="button" onclick={() => done(() => onownsign(id))}>
            {#if look && "src" in look}<img src={look.src} alt="" />{:else}<Icon name="picture" size={28} />{/if}
            {name}
          </button>
        {/each}
        {#each marks as { sign, label } (sign)}
          <button type="button" onclick={() => done(() => onsign(sign))}>
            <Icon name={signOf(sign)} size={28} />
            {label}
          </button>
        {:else}
          {#if !signed.length && !theirs.length}<p>Nothing has that name.</p>{/if}
        {/each}
      </div>
      {@render others("sign")}
    {/if}
  </div>
</Dialog>

<style>
  .sheet {
    display: grid;
    gap: 16px;
  }
  h3 {
    margin-bottom: 8px;
    font-size: 19px;
  }
  p {
    color: var(--mut);
    font-size: 15px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(82px, 1fr));
    gap: 8px;
  }
  .grid button {
    display: grid;
    align-content: start;
    justify-items: center;
    gap: 4px;
    min-height: 88px;
    padding: 10px 4px 8px;
    border-radius: var(--r);
    background: var(--soft);
    font-size: 14px;
    line-height: 1.2;
  }
  .grid button:hover {
    background: color-mix(in srgb, var(--ink) 9%, var(--soft));
  }
  .grid .thing {
    padding: 4px 4px 7px;
    background: none;
  }
  .grid .new {
    align-content: center;
    font-weight: 600;
  }
  .changing {
    outline: 2px dashed var(--ink);
    outline-offset: -2px;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  img {
    width: 40px;
    height: 34px;
    object-fit: contain;
  }
</style>
