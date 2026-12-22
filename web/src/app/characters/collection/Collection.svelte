<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { Kind } from "../../../protocol/Kind";
  import type { Piece } from "../../../protocol/Piece";
  import Button from "../../../ui/Button.svelte";
  import CharacterCard from "../../../ui/CharacterCard.svelte";
  import KindBadge from "../../../ui/KindBadge.svelte";
  import LongList from "../../../ui/LongList.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import SceneCard from "../../../ui/SceneCard.svelte";
  import SearchField from "../../../ui/SearchField.svelte";
  import Segments from "../../../ui/Segments.svelte";
  import Select from "../../../ui/Select.svelte";
  import type { Subject } from "../../share/gather";
  import Links from "../../share/Links.svelte";
  import Receive from "../../share/Receive.svelte";
  import Send from "../../share/Send.svelte";
  import { address } from "../../shell/address";
  import { type Inside, screens } from "../../shell/screens";
  import KindForm from "../kinds/KindForm.svelte";
  import { Kinds } from "../kinds/kinds.svelte";
  import { Pictures } from "../pictures.svelte";
  import { lookOf } from "../story/values";
  import { bringIn, type Result } from "./import";
  import Look from "./Look.svelte";
  import Results from "./Results.svelte";
  import { Shelf } from "./shelf.svelte";

  let { data }: Inside = $props();

  // The shell makes a new screen for another store.
  // svelte-ignore state_referenced_locally
  const shelf = new Shelf(data);
  // svelte-ignore state_referenced_locally
  const pictures = new Pictures(data);
  // svelte-ignore state_referenced_locally
  const own = new Kinds(data);
  const kinds = $derived(own.all);

  onMount(() => {
    void shelf.open();
    void own.load();
  });
  onDestroy(() => {
    shelf.close();
    pictures.close();
    own.close();
  });

  let part = $state<"characters" | "lore" | "scenes" | "kinds">("characters");
  let query = $state("");
  let tag = $state("");
  let book = $state("");
  let opened = $state<string>();

  // Finding

  const words = $derived(query.toLocaleLowerCase().split(/\s+/).filter(Boolean));
  const has = (...texts: string[]) => {
    const all = texts.join("\n").toLocaleLowerCase();
    return words.every((word) => all.includes(word));
  };
  const textsOf = (piece: Piece) => [piece.name, piece.summary, ...piece.tags, ...piece.usage.words.any];

  const tags = $derived(
    [...new Set(shelf.characters.flatMap((one) => one.tags))].sort((a, b) => a.localeCompare(b)),
  );
  // What was chosen may be gone since.
  const tagged = $derived(tags.includes(tag) ? tag : "");
  const inBook = $derived(shelf.books.some(({ id }) => id === book) ? book : "");
  const characters = $derived(
    shelf.characters.filter((one) => (!tagged || one.tags.includes(tagged)) && has(...textsOf(one))),
  );
  const lore = $derived(
    shelf.lore.filter((one) => {
      const its = shelf.bookOf(one.id);
      return (!inBook || its?.id === inBook) && has(...textsOf(one), its?.name ?? "");
    }),
  );
  const scenes = $derived(shelf.scenes.filter((one) => has(one.name, one.summary, ...one.tags)));

  const ownKinds = $derived(kinds.filter((one) => has(one.name)));
  const ofKind = (id: string) =>
    [...shelf.characters, ...shelf.lore].filter(({ kind }) => "own" in kind && kind.own === id).length;
  /** The one that is open, or a new one. */
  let shaping = $state.raw<Kind | "new">();

  const found = $derived({ characters, lore, scenes, kinds: ownKinds }[part].length);
  const total = $derived(
    { characters: shelf.characters, lore: shelf.lore, scenes: shelf.scenes, kinds }[part].length,
  );
  const names = { characters: "characters", lore: "lore", scenes: "scenes", kinds: "your kinds" };

  // As tall as a card gets at this width: its arch, then two lines each for the
  // name and what sums them up.
  const NARROWEST = 112;
  let width = $state(0);
  const rowHeight = $derived.by(() => {
    const column = width / Math.max(1, Math.floor(width / NARROWEST));
    return Math.round((column - 14) * 1.09) + 98;
  });

  // One thing

  const looked = $derived.by(() => {
    if (!opened) return undefined;
    const whole = shelf.whole(opened);
    if (whole) return { book: whole };
    const piece = shelf.get<Piece>(opened);
    if (!piece) return undefined;
    if (shelf.bookOf(opened)) return { piece, lore: true };
    const books = (piece.voice?.books ?? []).flatMap((id) => shelf.whole(id) ?? []);
    return { piece, book: books[0], moreBooks: books.length > 1 };
  });

  // Private links

  let sharing = $state.raw<Subject>();
  let links = $state(false);
  let receiving = $state.raw<{ secret: string } | { kept: string }>();

  // Files

  let chooser: HTMLInputElement;
  let results = $state.raw<readonly Result[]>([]);
  let waiting = $state(0);
  let showing = $state(false);

  async function chosen() {
    const files = [...(chooser.files ?? [])];
    chooser.value = "";
    if (!files.length) return;
    results = [];
    waiting = files.length;
    showing = true;
    try {
      await bringIn(data, files, (result) => {
        results = [...results, result];
        waiting--;
      });
    } finally {
      waiting = 0;
    }
  }
</script>

<div class="page" bind:clientWidth={width}>
  <div class="top">
    <h1>Your collection</h1>
    <span class="room"></span>
    <Button icon="share" onclick={() => (links = true)}>Private links</Button>
    <Button look="main" icon="add" busy={waiting > 0} onclick={() => chooser.click()}>Bring in files</Button>
    <input
      bind:this={chooser}
      type="file"
      multiple
      hidden
      accept=".png,.json,image/png,application/json"
      onchange={chosen}
    />
  </div>
  {#if shelf.unreadable}
    <Notice look="warning">
      {shelf.unreadable === 1 ? "One thing" : `${shelf.unreadable} things`} could not be opened and
      {shelf.unreadable === 1 ? "is" : "are"} not shown. If InnKeeper was just updated, loading this
      page again may help.
    </Notice>
  {/if}

  <div class="find">
    <Segments
      label="What to show"
      options={[
        { value: "characters", label: "Characters" },
        { value: "lore", label: "Lore" },
        { value: "scenes", label: "Scenes" },
        { value: "kinds", label: "Kinds" },
      ]}
      bind:value={part}
    />
    <div class="search"><SearchField label="Search {names[part]}" bind:value={query} /></div>
  </div>
  {#if part === "characters" && tags.length}
    <div class="filter">
      <Select
        label="With the tag"
        options={[{ value: "", label: "Any" }, ...tags.map((one) => ({ value: one, label: one }))]}
        bind:value={() => tagged, (value) => (tag = value ?? "")}
      />
    </div>
  {:else if part === "lore" && shelf.books.length}
    <div class="filter">
      <Select
        label="Lorebook"
        options={[
          { value: "", label: "All" },
          ...shelf.books.map(({ id, name }) => ({ value: id, label: name })),
        ]}
        bind:value={() => inBook, (value) => (book = value ?? "")}
      />
      {#if inBook}<Button icon="book" onclick={() => (opened = inBook)}>Open the lorebook</Button>{/if}
    </div>
  {/if}

  {#if part === "kinds"}
    <div class="filter">
      <p class="about">
        A kind says what a new thing of its sort looks like and starts with, such as a spell with its
        cost. Places, groups, things, events and rules are there already.
      </p>
      <Button icon="add" onclick={() => (shaping = "new")}>New kind</Button>
    </div>
  {/if}

  <p class="count" role="status">
    {#if shelf.opening}Opening your collection…
    {:else if found !== total}{found} of {total} found
    {:else if total}{total} in all{/if}
  </p>

  {#if !shelf.opening && !total}
    <p class="empty">
      {#if part === "characters"}
        No characters yet. Bring in cards from SillyTavern or another program: the pictures or the
        JSON files.
      {:else if part === "lore"}
        No lore yet. Bring in a lorebook, which SillyTavern calls World Info, as a JSON file.
      {:else if part === "kinds"}
        No kinds of your own yet.
      {:else}
        No scenes yet. They arrive with the stories you try or copy.
      {/if}
    </p>
  {:else if part === "characters"}
    <LongList label="Characters" items={characters} key={(one) => one.id} {rowHeight} columnWidth={NARROWEST}>
      {#snippet row(piece)}
        <div class="card" {@attach () => pictures.want(piece.picture)}>
          <CharacterCard
            name={piece.name}
            line={piece.summary}
            src={pictures.get(piece.picture)}
            accent={piece.accent ?? lookOf(piece, kinds).accent}
            onclick={() => (opened = piece.id)}
          />
        </div>
      {/snippet}
    </LongList>
  {:else if part === "lore"}
    <LongList label="Lore" items={lore} key={(one) => one.id} rowHeight={76}>
      {#snippet row(piece)}
        <button class="lore" type="button" onclick={() => (opened = piece.id)}>
          <span class="name">{piece.name}</span>
          <span class="line">{piece.summary || piece.usage.words.any.join(", ")}</span>
          <span class="from">
            <KindBadge {...lookOf(piece, kinds)} />
            <span class="line">{shelf.bookOf(piece.id)?.name}</span>
          </span>
        </button>
      {/snippet}
    </LongList>
  {:else if part === "kinds"}
    <LongList label="Your kinds" items={ownKinds} key={(one) => one.id} rowHeight={76}>
      {#snippet row(kind)}
        <button class="lore" type="button" onclick={() => (shaping = kind)}>
          <KindBadge label={kind.name} icon={kind.icon} accent={kind.accent} />
          <span class="line">
            Starts with {kind.starts_with.sections.map(({ title }) => title || "Untitled").join(", ") ||
              "nothing"}
          </span>
        </button>
      {/snippet}
    </LongList>
  {:else}
    <LongList label="Scenes" items={scenes} key={(one) => one.id} rowHeight={260} columnWidth={250}>
      {#snippet row(scene)}
        <div class="card" {@attach () => pictures.want(scene.picture)}>
          <SceneCard
            title={scene.name}
            line={scene.summary}
            src={pictures.get(scene.picture)}
            cast={scene.cast.flatMap(({ piece: id }) => {
              const piece = shelf.get<Piece>(id);
              return piece
                ? [{ name: piece.name, src: pictures.get(piece.picture), accent: piece.accent ?? undefined }]
                : [];
            })}
            href={screens.begin && address.begin(scene.id)}
          />
        </div>
      {/snippet}
    </LongList>
  {/if}
</div>

{#if looked && opened}
  {const id = $derived(opened)}
  {#key id}
    <Look
      {data}
      {...looked}
      src={pictures.get(looked.piece?.picture ?? null)}
      uses={() => shelf.uses(id)}
      onclose={() => (opened = undefined)}
      onshare={(subject) => (sharing = subject)}
    />
  {/key}
{/if}
{#if sharing}<Send {data} subject={sharing} onclose={() => (sharing = undefined)} />{/if}
{#if links}
  <Links {data} onclose={() => (links = false)} onopen={(what) => (receiving = what)} />
{/if}
{#if receiving}
  <Receive {data} {...receiving} onclose={() => (receiving = undefined)} />
{/if}
{#if shaping}
  {const before = $derived(shaping === "new" ? undefined : shaping)}
  <KindForm
    kinds={own}
    {before}
    uses={before && ofKind(before.id)}
    onclose={() => (shaping = undefined)}
  />
{/if}
<Results bind:open={showing} {results} {waiting} />

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    max-width: 1080px;
  }
  .top,
  .find,
  .filter {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }
  .room {
    flex: 1;
  }
  .filter {
    align-items: end;
  }
  .about {
    flex: 1 1 320px;
    max-width: 62ch;
    color: var(--mut);
  }
  .search {
    flex: 1 1 240px;
  }
  .count {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
  .empty {
    max-width: 62ch;
  }
  .card {
    height: 100%;
    padding: 0 14px 14px 0;
    overflow: hidden;
  }
  .lore {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, auto);
    align-content: center;
    gap: 0 16px;
    width: 100%;
    height: 68px;
    padding: 0 12px;
    border-bottom: 1px solid var(--edge);
    text-align: left;
  }
  .lore:hover {
    background: var(--soft);
  }
  .name {
    font: 700 18px/1.2 var(--head);
  }
  .from {
    grid-area: 1 / 2 / 3 / 3;
    display: grid;
    align-content: center;
    justify-items: end;
    max-width: 200px;
  }
  .name,
  .line {
    overflow: hidden;
    max-width: 100%;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .line {
    color: var(--mut);
    font-size: 14px;
  }
</style>
