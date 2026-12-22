<script lang="ts">
  import type { Ground } from "../../engine/types/Ground";
  import Dialog from "../../ui/Dialog.svelte";
  import { kindOf, signOf } from "../../ui/ground";
  import Icon from "../../ui/Icon.svelte";
  import { type MapTheme, styleOf } from "../../ui/map-themes";
  import MapThing from "../../ui/MapThing.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import Segments from "../../ui/Segments.svelte";
  import { found, groups, signOffers, type ThingOffer, things } from "./things";

  type Props = {
    open: boolean;
    ground: Ground;
    theme: MapTheme;
    onthing: (offer: ThingOffer) => void;
    onsign: (sign: string) => void;
  };
  let { open = $bindable(), ground, theme, onthing, onsign }: Props = $props();
  let hold = $state<"things" | "signs">("things");
  let query = $state("");

  const isUsed = ({ thing, form }: ThingOffer) =>
    ground.things.some((one) => one.thing === thing && one.form === form);
  /** The one that looks like this in the map's theme is there already, without a form. */
  const isUsual = ({ thing, form }: ThingOffer) =>
    (thing === "tall_plant" && form === theme.tree) || (thing === "dwelling" && form === theme.house);
  const shown = $derived.by(() => {
    const without = (offers: readonly ThingOffer[]) => offers.filter((one) => !isUsual(one));
    if (query.trim()) return [{ name: "Found", things: without(found(things, query)) }];
    const all = groups.map(({ name, things }) => ({ name, things: without(things) }));
    const used = things.filter(isUsed);
    return used.length ? [{ name: "Used on this map", things: used }, ...all] : all;
  });
  const marks = $derived(found(signOffers, query));

  function done(choose: () => void) {
    open = false;
    query = "";
    choose();
  }
</script>

<Dialog title="What do you want to put there?" bind:open>
  <div class="sheet" style={styleOf(theme)}>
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
      {#each shown as group (group.name)}
        <section>
          <h3>{group.name}</h3>
          <div class="grid">
            {#each group.things as offer (offer.label)}
              <button type="button" onclick={() => done(() => onthing(offer))}>
                <svg viewBox="-36 -30 72 56" aria-hidden="true">
                  <MapThing
                    kind={kindOf(offer.thing, offer.form)}
                    form={offer.form}
                    tree={theme.tree}
                    house={theme.house}
                  />
                </svg>
                {offer.label}
              </button>
            {:else}
              <p>Nothing has that name.</p>
            {/each}
          </div>
        </section>
      {/each}
    {:else}
      <p>Signs are for you. No AI is told of them.</p>
      <div class="grid">
        {#each marks as { sign, label } (sign)}
          <button type="button" onclick={() => done(() => onsign(sign))}>
            <Icon name={signOf(sign)} size={28} />
            {label}
          </button>
        {:else}
          <p>Nothing has that name.</p>
        {/each}
      </div>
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
    grid-template-columns: repeat(auto-fill, minmax(86px, 1fr));
    gap: 8px;
  }
  button {
    display: grid;
    align-content: start;
    justify-items: center;
    gap: 4px;
    min-height: 88px;
    padding: 10px 4px 8px;
    border-radius: 14px;
    background: var(--soft);
    font-size: 14px;
    line-height: 1.2;
  }
  button:hover {
    background: color-mix(in srgb, var(--acc) 14%, var(--soft));
  }
  svg {
    width: 58px;
    height: 45px;
  }
</style>
