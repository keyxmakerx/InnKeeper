<script lang="ts">
  import Button from "../../../src/ui/Button.svelte";
  import CharacterCard from "../../../src/ui/CharacterCard.svelte";
  import Choice from "../../../src/ui/Choice.svelte";
  import Dialog from "../../../src/ui/Dialog.svelte";
  import Icon from "../../../src/ui/Icon.svelte";
  import SceneCard from "../../../src/ui/SceneCard.svelte";
  import SearchField from "../../../src/ui/SearchField.svelte";
  import Segments from "../../../src/ui/Segments.svelte";
  import Switch from "../../../src/ui/Switch.svelte";
  import { voiceClass } from "../../../src/ui/theme";
  import WordsField from "../../../src/ui/WordsField.svelte";
  import { type Item, items, levelNames, pens } from "./data";

  type Props = { by?: string };
  let { by }: Props = $props();

  const kinds = [
    { value: "all", label: "All" },
    { value: "scene", label: "Scenes" },
    { value: "person", label: "People" },
    { value: "lore", label: "Lore" },
  ] as const;
  const orders = [
    { value: "new", label: "Newest first" },
    { value: "name", label: "By name" },
  ];
  let query = $state("");
  let kind = $state<(typeof kinds)[number]["value"]>("all");
  let order = $state("new");
  let choosing = $state(false);
  let nsfw = $state(false);
  let edge = $state(false);
  let hidden = $state<string[]>(["captivity"]);

  const wanted = (item: Item) =>
    (item.level === "sfw" || (item.level === "nsfw" ? nsfw : edge)) &&
    ![...(item.themes ?? []), ...item.tags].some((theme) => hidden.includes(theme.toLowerCase()));
  const here = $derived(items.filter((item) => !by || item.by === by));
  const seen = $derived(here.filter(wanted));
  const found = $derived(
    seen
      .filter((item) => kind === "all" || item.kind === kind)
      .filter((item) =>
        [item.title, item.line, item.by, ...item.tags].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
      )
      .toSorted((a, b) => (order === "name" ? a.title.localeCompare(b.title) : 0)),
  );
  const away = $derived(here.length - seen.length);
  const shows = $derived(["SFW", nsfw && "NSFW", edge && "Edge"].filter(Boolean).join(", "));
  const pen = $derived(by ? pens[by] : undefined);
</script>

{#if by && pen}
  <header class={["pen", voiceClass(pen.accent)]}>
    <span class="seal" aria-hidden="true">{by[0]}</span>
    <div>
      <h1>{by}</h1>
      <p class="mut">Publishing here since {pen.since}. {seen.length} things.</p>
      {#if pen.about}<p>{pen.about}</p>{/if}
    </div>
  </header>
{:else}
  <header class="top">
    <h1>Library</h1>
    <Button icon="share" href="#publish">Publish something</Button>
  </header>
{/if}

<div class="find">
  <SearchField label={by ? `Search ${by}` : "Search the library"} bind:value={query} />
  <Segments label="Kind" options={kinds} bind:value={kind} />
</div>
<div class="about">
  <button type="button" onclick={() => (choosing = true)}>
    <Icon name="show" size={17} /><span>You see <b>{shows}</b>{#if away}. {away} hidden{/if}</span>
  </button>
  <Choice aria-label="Order" quiet options={orders} bind:value={order} />
</div>

{#if found.length}
  <ul class="wall">
    {#each found as item (item.id)}
      <li class={item.kind}>
        {#if item.kind === "scene"}
          <SceneCard title={item.title} line="by {item.by}" src={item.src} cast={item.cast} href="#item-{item.id}" />
        {:else if item.kind === "person"}
          <CharacterCard name={item.title} line={item.line} src={item.src} accent={item.accent} href="#item-{item.id}" />
        {:else}
          <a href="#item-{item.id}" class={["tome", voiceClass(item.accent)]}>
            <Icon name="book" size={26} />
            <b>{item.title}</b>
            <span>{item.line}</span>
          </a>
        {/if}
        {#if item.mine || item.level !== "sfw"}
          <p class="flags">
            {#if item.mine === "old"}<b class="new">Newer version</b>
            {:else if item.mine}<b>You have this</b>{/if}
            {#if item.level !== "sfw"}<b>{levelNames[item.level]}</b>{/if}
          </p>
        {/if}
      </li>
    {/each}
  </ul>
{:else}
  <p class="none">Nothing matches. {#if away}{away} more are hidden by what you chose to see.{/if}</p>
{/if}

<Dialog bind:open={choosing} title="What you want to see">
  <p class="mut">Kept with your private things. The server is not told. It can see which items you open.</p>
  <div class="levels">
    <Switch label="SFW" hint="Always shown." checked disabled />
    <Switch label="NSFW" hint="Sexual content. Everyone in it is an adult." bind:checked={nsfw} />
    <Switch label="Edge" hint="What most NSFW readers would not want to come across. Its themes are always named first." bind:checked={edge} />
  </div>
  <WordsField label="Hide these themes everywhere" placeholder="Add a theme" bind:words={hidden} hint="Also hides anything with the word as a tag." />
  {#snippet actions()}<Button look="main" onclick={() => (choosing = false)}>Show {seen.length} things</Button>{/snippet}
</Dialog>

<style>
  .top,
  .pen {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 18px;
  }
  .pen {
    flex-wrap: nowrap;
    justify-content: start;
  }
  .seal {
    display: grid;
    flex: none;
    place-items: center;
    width: 76px;
    height: 88px;
    border: 3px solid var(--voice);
    border-radius: 60px 60px 4px 4px;
    color: var(--voice);
    font: 700 44px/1 var(--head);
  }
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  .find {
    display: grid;
    grid-template-columns: minmax(200px, 420px) auto;
    justify-content: start;
    gap: 12px;
    margin-top: 16px;
  }
  .about {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 6px 0 16px;
  }
  .about button {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    color: var(--mut);
    font-size: 14px;
    text-align: left;
  }
  .about button:hover span {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .about b {
    color: var(--ink);
  }
  /* Windows are twice as wide as doorways, and small things fill the gaps. */
  .wall {
    display: grid;
    grid-auto-flow: dense;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 28px 20px;
  }
  .scene {
    grid-column: span 2;
  }
  .tome {
    display: grid;
    align-content: end;
    gap: 6px;
    aspect-ratio: 1 / 1.34;
    padding: 14px;
    border-left: 7px solid var(--voice);
    border-radius: 3px 6px 6px 3px;
    background: color-mix(in srgb, var(--voice) 16%, var(--panel));
    color: inherit;
    text-decoration: none;
  }
  .tome :global(svg) {
    margin-bottom: auto;
    color: var(--voice);
  }
  .tome b {
    font: 700 20px/1.12 var(--head);
  }
  .tome:hover b {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .tome span {
    color: var(--mut);
    font-size: 14px;
    line-height: 1.3;
  }
  .flags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
  }
  .flags b {
    padding: 2px 8px;
    border-radius: 4px;
    background: var(--soft);
    font-size: 13px;
    font-weight: 600;
  }
  .flags .new {
    background: var(--mark);
    color: var(--onmark);
  }
  .none {
    padding: 50px 0;
    color: var(--mut);
    text-align: center;
  }
  .levels {
    display: grid;
    gap: 14px;
    margin: 18px 0;
  }
  @media (max-width: 640px) {
    .find {
      grid-template-columns: minmax(0, 1fr);
    }
    .wall {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 24px 14px;
    }
    .seal {
      width: 60px;
      height: 70px;
      font-size: 34px;
    }
  }
</style>
