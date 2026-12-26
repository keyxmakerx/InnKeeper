<script lang="ts">
  import { tick } from "svelte";
  import type { MapOwnThing } from "../../../protocol/MapOwnThing";
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import { kindOf } from "../../../ui/ground";
  import Icon from "../../../ui/Icon.svelte";
  import { type MapTheme, styleOf } from "../../../ui/map-themes";
  import SearchField from "../../../ui/SearchField.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import ThingPicture from "../../../ui/ThingPicture.svelte";
  import { found, inTheme, type ThingOffer, things } from "../things";
  import { added } from "./build";
  import Building from "./Building.svelte";
  import Drawing from "./Drawing.svelte";
  import { apart, freshName, formOf, isSomething, type Making, seen, starts, type Work } from "./making";
  import OnePicture from "./OnePicture.svelte";
  import Recolour from "./Recolour.svelte";

  type Props = {
    /** What somebody is making. It stays when the sheet closes, to go on with it. */
    making: Making | undefined;
    /** Goes on with it at once, without asking what to make. */
    direct: boolean;
    theme: MapTheme;
    /** Those that were kept, for their names. */
    own: readonly MapOwnThing[];
    /** Keeps it. Says why if that did not work. */
    onkeep: (making: Making) => Promise<string | undefined>;
    onforget: (id: string) => void;
    onclose: () => void;
  };
  let { making = $bindable(), direct, theme, own, onkeep, onforget, onclose }: Props = $props();

  type Step = "ways" | "base" | "work";
  // svelte-ignore state_referenced_locally
  let step = $state<Step>(direct && making ? "work" : "ways");
  let open = $state(true);
  let query = $state("");
  let isBusy = $state(false);
  let problem = $state<string>();
  let hold = $state<HTMLElement>();

  /** What was pressed is gone afterwards, so the next step begins at its top. */
  async function go(to: Step) {
    step = to;
    await tick();
    hold?.focus();
  }

  function begin(name: string, work: Work) {
    making = { id: crypto.randomUUID(), name: freshName(name, own), work, isKept: false, where: "new" };
    void go("work");
  }
  const change = (work: Work) => making && (making = { ...making, work });

  const sample = { points: [...starts[0]!.points], colour: "roof", upright: true, thick: 6 };
  const hut = [added("block"), added("roof", added("block"))];
  /** What it can be made from. Those that nobody can tell apart from a door are left out. */
  const bases = $derived(inTheme(found(things, query), theme).filter((one) => formOf(one, theme)));
  function from(offer: ThingOffer) {
    const form = { form: formOf(offer, theme), colours: [], size: 100, tall: 100 };
    begin(`My ${offer.label.toLowerCase()}`, { form });
  }

  async function keep() {
    if (!making || isBusy) return;
    isBusy = true;
    problem = await onkeep(making);
    isBusy = false;
    if (problem) return;
    open = false;
    making = undefined;
  }
  function forget() {
    if (!making) return;
    onforget(making.id);
    open = false;
    making = undefined;
  }
  const title = $derived(
    step === "ways"
      ? "Make your own"
      : step === "base"
        ? "Choose one to change"
        : making?.isKept
          ? "Change what you made"
          : making?.where === "sign"
            ? "Your own sign"
            : "Your own thing",
  );
</script>

{#snippet way(label: string, line: string, look: Partial<Parameters<typeof ThingPicture>[1]> | undefined, go: () => void)}
  <button type="button" class="way" onclick={go}>
    <span class="picture">
      {#if look}<ThingPicture {...look} {theme} />{:else}<span class="none"><Icon name="picture" size={34} /></span>{/if}
    </span>
    <span><b>{label}</b>{line}</span>
    <Icon name="next" />
  </button>
{/snippet}

<Dialog {title} wide bind:open {onclose}>
  <div class="own" bind:this={hold} tabindex="-1" style={styleOf(theme)}>
    {#if step === "ways"}
      {#if making && !making.isKept}
        {const { name, work } = $derived(making)}
        {@render way(`Go on with “${name}”`, "It is not on the map yet.", seen(work), () => {
          // What it was begun for may be gone by now.
          making = { ...making!, where: "new" };
          void go("work");
        })}
      {/if}
      {@render way(
        "Change one that is there",
        "Other colours, larger or smaller, taller or flatter.",
        seen({ form: { form: "house", colours: [{ part: "roof", word: "water" }], size: 100, tall: 100 } }),
        () => go("base"),
      )}
      {@render way("Build it from shapes", "Put blocks, roofs and pillars together.", seen({ solids: hut }), () =>
        begin("My building", { solids: hut }),
      )}
      {@render way("Draw it", "One line with your finger, and it is cut out.", seen({ outline: sample }), () =>
        begin("My drawing", { outline: { ...sample, points: [] } }),
      )}
      {@render way("Use a small picture", "It stands on the map like a sign.", undefined, () =>
        begin("My picture", { picture: {} }),
      )}
    {:else if step === "base"}
      <SearchField label="Search things" bind:value={query} />
      <div class="grid">
        {#each bases as offer (offer.label)}
          <button type="button" class="base" onclick={() => from(offer)}>
            <ThingPicture kind={kindOf(offer.thing, offer.form)} form={offer.form} {theme} />
            {offer.label}
          </button>
        {:else}
          <p>Nothing has that name.</p>
        {/each}
      </div>
    {:else if making}
      {const { work } = $derived(making)}
      {#if "form" in work}
        {const solids = $derived(apart(work))}
        <Recolour form={work.form} {theme} onchange={(form) => change({ form })} onapart={solids && (() => change({ solids }))} />
      {:else if "solids" in work}
        <Building solids={work.solids} {theme} onchange={(solids) => change({ solids })} />
      {:else if "outline" in work}
        <Drawing outline={work.outline} {theme} onchange={(outline) => change({ outline })} />
      {:else}
        <OnePicture picture={work.picture} {theme} onchange={(picture) => change({ picture })} />
      {/if}
      <TextField
        label="What is it called?"
        maxlength={100}
        hint={making.isKept ? "All of these on your maps change with it." : undefined}
        bind:value={() => making!.name, (name) => (making = { ...making!, name })}
      />
      <div role="alert">{#if problem}<p class="problem"><Icon name="warning" size={16} />{problem}</p>{/if}</div>
    {/if}
  </div>
  {#snippet actions()}
    {#if step === "base"}
      <Button onclick={() => go("ways")}>Back</Button>
    {:else if step === "work" && making}
      {#if making.isKept}<Button look="danger" icon="remove" onclick={forget}>Take it away</Button>
      {:else if !direct}<Button onclick={() => go("ways")}>Back</Button>{/if}
      <Button look="main" busy={isBusy} disabled={!isSomething(making.work) || !making.name.trim()} onclick={keep}>Keep it</Button>
    {:else}
      <Button onclick={() => (open = false)}>Close</Button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .own {
    display: grid;
    gap: 16px;
    outline: none;
  }
  .way {
    display: grid;
    grid-template-columns: 84px minmax(0, 1fr) auto;
    align-items: center;
    gap: 14px;
    padding: 8px 14px 8px 8px;
    border-radius: var(--r);
    background: var(--soft);
    color: var(--mut);
    font-size: 15px;
    line-height: 1.35;
    text-align: left;
  }
  .way:hover {
    background: color-mix(in srgb, var(--acc) 14%, var(--soft));
  }
  .way b {
    display: block;
    color: var(--ink);
    font: 700 19px/1.25 var(--head);
  }
  .none {
    display: grid;
    place-items: center;
    aspect-ratio: 1.12;
    border-radius: var(--r);
    background: var(--m-land);
    color: var(--m-trunk);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(82px, 1fr));
    gap: 8px;
  }
  .base {
    display: grid;
    align-content: start;
    justify-items: center;
    gap: 4px;
    padding: 4px 4px 7px;
    border-radius: var(--r);
    font-size: 14px;
    line-height: 1.2;
  }
  .base:hover {
    background: color-mix(in srgb, var(--acc) 14%, var(--soft));
  }
  p {
    color: var(--mut);
  }
  .problem {
    display: flex;
    gap: 6px;
    color: var(--bad);
    font-size: 14px;
    font-weight: 600;
  }
</style>
