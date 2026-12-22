<script lang="ts">
  import LibraryWall from "../../../src/ui/LibraryWall.svelte";
  import SeenPicker from "../../../src/ui/SeenPicker.svelte";
  import { isSeen, type Seen } from "../../../src/ui/library";
  import { items, pens } from "./data";
  import Button from "../../../src/ui/Button.svelte";
  import Choice from "../../../src/ui/Choice.svelte";
  import SearchField from "../../../src/ui/SearchField.svelte";
  import Segments from "../../../src/ui/Segments.svelte";
  import { voiceClass } from "../../../src/ui/theme";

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
  let seen = $state<Seen>({ nsfw: false, edge: false, hidden: ["captivity"] });

  const here = $derived(items.filter((item) => !by || item.by === by));
  const left = $derived(here.filter((item) => isSeen(item, seen)));
  const found = $derived(
    left
      .filter((item) => kind === "all" || item.kind === kind)
      .filter((item) =>
        [item.title, item.line, item.by, ...item.tags].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
      )
      .toSorted((a, b) => (order === "name" ? a.title.localeCompare(b.title) : 0)),
  );
  const away = $derived(here.length - left.length);
  const pen = $derived(by ? pens[by] : undefined);
</script>

{#if by && pen}
  <header class={["pen", voiceClass(pen.accent)]}>
    <span class="seal" aria-hidden="true">{by[0]}</span>
    <div>
      <h1>{by}</h1>
      <p class="mut">Publishing here since {pen.since}. {left.length} things.</p>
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
  <SeenPicker {seen} left={left.length} {away} onchange={(next) => (seen = next)} />
  <Choice aria-label="Order" quiet options={orders} bind:value={order} />
</div>

{#if found.length}
  <LibraryWall items={found.map((item) => ({ ...item, href: `#item-${item.id}` }))} />
{:else}
  <p class="none">Nothing matches. {#if away}{away} more are hidden by what you chose to see.{/if}</p>
{/if}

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
  .none {
    padding: 50px 0;
    color: var(--mut);
    text-align: center;
  }
  @media (max-width: 640px) {
    .find {
      grid-template-columns: minmax(0, 1fr);
    }
    .seal {
      width: 60px;
      height: 70px;
      font-size: 34px;
    }
  }
</style>
