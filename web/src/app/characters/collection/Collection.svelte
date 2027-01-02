<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import type { Book } from "../../../protocol/Book";
  import type { Kind } from "../../../protocol/Kind";
  import type { Piece } from "../../../protocol/Piece";
  import type { Scene } from "../../../protocol/Scene";
  import Button from "../../../ui/Button.svelte";
  import CharacterCard from "../../../ui/CharacterCard.svelte";
  import Empty from "../../../ui/Empty.svelte";
  import KindBadge from "../../../ui/KindBadge.svelte";
  import LongList from "../../../ui/LongList.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Pick from "../../../ui/Pick.svelte";
  import PickBar from "../../../ui/PickBar.svelte";
  import SceneCard from "../../../ui/SceneCard.svelte";
  import SearchField from "../../../ui/SearchField.svelte";
  import inn from "../../../ui/scenes/inn.webp";
  import Segments from "../../../ui/Segments.svelte";
  import Select from "../../../ui/Select.svelte";
  import { toast } from "../../../ui/toasts.svelte";
  import Links from "../../share/Links.svelte";
  import { address } from "../../shell/address";
  import type { Inside } from "../../shell/screens";
  import type { Going } from "../clearing";
  import Deleting from "../Deleting.svelte";
  import { grouped, type Home, inNone, standFor, standsIn, whereItStands } from "../homes";
  import KindForm from "../kinds/KindForm.svelte";
  import { Kinds } from "../kinds/kinds.svelte";
  import { countingLevel, hasMinors } from "../level";
  import { Pictures } from "../pictures.svelte";
  import { lookOf } from "../story/values";
  import { originsOf } from "../origin";
  import { personaLine } from "../personas";
  import { newPlayed, newThing } from "../thing.svelte";
  import Beside from "./Beside.svelte";
  import { bringIn, type Result } from "./import";
  import Look from "./Look.svelte";
  import LookAtScene from "./LookAtScene.svelte";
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
    void shelf.follow();
    void own.load();
  });
  onDestroy(() => {
    shelf.close();
    pictures.close();
    own.close();
  });

  let part = $state<"characters" | "you" | "lore" | "scenes" | "kinds">("characters");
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

  // Templates, and what was made for a story

  let view = $state<"templates" | "stories">("templates");
  let twins = $state(false);
  /** Several are being chosen. */
  let picking = $state(false);
  const homes = $derived(shelf.homes ?? []);
  /** Lore stands where its lorebook stands. */
  const standing = (one: Piece | Book) => ("sections" in one ? (shelf.bookOf(one.id) ?? one) : one);
  const isTemplate = (one: Piece | Book) => !standing(one).for_story;
  const sorted = $derived(part === "characters" || part === "lore");
  /** Until something was made for a story there is one list. */
  const both = $derived(
    sorted && (part === "lore" ? shelf.books : shelf.characters).some((one) => !isTemplate(one)),
  );
  const nameOf = ({ name }: { name: string }) => name.trim().toLocaleLowerCase();
  function sameNames(all: readonly { name: string }[]): ReadonlySet<string> {
    const [seen, again] = [new Set<string>(), new Set<string>()];
    for (const name of all.map(nameOf)) (seen.has(name) ? again : seen).add(name);
    return again;
  }
  const doubles = $derived(
    sameNames(part === "characters" ? shelf.characters : part === "scenes" ? shelf.scenes : []),
  );
  const together = $derived(twins && doubles.size > 0);
  /** Whoever shares their name comes first, and beside the others who have it. */
  const doublesFirst = <T extends { name: string }>(all: readonly T[]): T[] =>
    together
      ? [...all].sort(
          (a, b) =>
            Number(doubles.has(nameOf(b))) - Number(doubles.has(nameOf(a))) || nameOf(a).localeCompare(nameOf(b)),
        )
      : [...all];
  /** Whoever looks for something finds it wherever it stands. */
  const everywhere = $derived(
    !both || words.length > 0 || together || (part === "characters" ? tagged !== "" : inBook !== ""),
  );
  function inView<T extends Piece | Book>(all: readonly T[]): T[] {
    if (!both || together) return doublesFirst(all);
    const [mine, theirs] = [all.filter(isTemplate), all.filter((one) => !isTemplate(one))];
    if (everywhere) return [...mine, ...theirs];
    return view === "templates" ? mine : theirs;
  }
  const people = $derived(inView(characters));
  const entries = $derived(inView(lore));
  const byHome = $derived(both && !everywhere && view === "stories");
  const lineOf = (piece: Piece) => {
    const twin = origins.get(piece.id);
    if (twin) return twin;
    return both && everywhere && !isTemplate(piece) ? whereItStands(piece.id, shelf.homes) : piece.summary;
  };
  const groupLine = (home: Home | undefined, stories: number) => {
    if (!home) return "";
    if (home.what === "story") return "";
    if (!stories) return "Scene";
    return stories === 1 ? "Scene, with the story from it" : `Scene, with the ${stories} stories from it`;
  };
  const homeHref = ({ id, what }: Home) => (what === "scene" ? address.change(id) : address.write(id));

  async function moveTo(template: boolean, ids: readonly string[], name?: string) {
    await standFor(data, ids, !template);
    const who = name ? `${name} is` : `${ids.length} are`;
    toast(template ? `${who} among your templates now` : `${who} under “In your stories” now`);
  }

  const you = $derived(shelf.personas.filter((one) => has(...textsOf(one), personaLine(one))));
  const scenes = $derived(doublesFirst(shelf.scenes.filter((one) => has(one.name, one.summary, ...one.tags))));

  const ownKinds = $derived(kinds.filter((one) => has(one.name)));
  const ofKind = (id: string) =>
    [...shelf.characters, ...shelf.lore].filter(({ kind }) => "own" in kind && kind.own === id).length;
  /** The one that is open, or a new one. */
  let shaping = $state.raw<Kind | "new">();

  const found = $derived({ characters: people, you, lore: entries, scenes, kinds: ownKinds }[part].length);
  const total = $derived(
    { characters: shelf.characters, you: shelf.personas, lore: shelf.lore, scenes: shelf.scenes, kinds }[part]
      .length,
  );
  const templates = $derived(
    (part === "lore" ? shelf.lore : part === "characters" ? shelf.characters : []).filter(isTemplate).length,
  );
  const inStories = $derived(part === "characters" || part === "lore" ? total - templates : 0);
  const theirs = $derived((part === "lore" ? entries : people).filter((one) => !isTemplate(one)).length);
  /** Nothing of this sort at all: the buttons that make one stand where the list will be. */
  const bare = $derived(!shelf.opening && !total);
  const names = { characters: "characters", you: "whom you play", lore: "lore", scenes: "scenes", kinds: "your kinds" };

  // As tall as a card gets at this width: its arch, then two lines each for the
  // name and what sums them up.
  let width = $state(0);
  /** On a wide screen a few characters would leave most of the page empty. */
  const few = $derived(
    part === "characters" && width >= 760 && people.length <= 10 && !words.length && !tagged && !together && !byHome && !picking,
  );
  const narrowest = $derived(few ? 178 : 112);
  const rowHeight = $derived.by(() => {
    const column = width / Math.max(1, Math.floor(width / narrowest));
    return Math.round((column - 14) * 1.09) + 98;
  });

  // A picture as wide as its column, then two lines for the name and three below it.
  const SCENE = 250;
  const sceneHeight = $derived.by(() => {
    const column = width / Math.max(1, Math.floor(width / SCENE));
    return Math.round(((column - 14) * 9.5) / 16) + 146;
  });
  /** The number stands first, where a long description does not hide it. */
  const sceneLine = ({ summary, cast }: Scene) =>
    [cast.length && `Cast of ${cast.length}.`, summary].filter(Boolean).join(" ");

  /** For characters with the same name, who often have the same line too. */
  let origins = $state.raw<ReadonlyMap<string, string>>(new Map());
  $effect(() => {
    const [all] = [shelf.characters, shelf.scenes];
    let late = false;
    originsOf(data, all).then(
      (found) => !late && (origins = found),
      // The list is of use without them.
      () => undefined,
    );
    return () => (late = true);
  });

  // One thing

  const looked = $derived.by(() => {
    if (!opened) return undefined;
    const whole = shelf.whole(opened);
    if (whole) return { book: whole };
    const piece = shelf.get<Piece>(opened);
    if (!piece) return undefined;
    if (shelf.personas.includes(piece)) return { piece, persona: true };
    if (shelf.bookOf(opened)) return { piece, lore: true };
    const books = (piece.voice?.books ?? []).flatMap((id) => shelf.whole(id) ?? []);
    return { piece, book: books[0], moreBooks: books.length > 1 };
  });

  const stands = $derived.by(() => {
    const it = looked?.piece ?? looked?.book?.book;
    if (!it || !looked || looked.persona || looked.lore) return undefined;
    const template = isTemplate(it);
    if (template && !standsIn(it.id, homes).length) return undefined;
    const line = `${whereItStands(it.id, shelf.homes)}. Not among your templates.`;
    return { template, line, onmove: () => moveTo(!template, [it.id], it.name || "No name") };
  });

  // Several at once

  const chosen = new SvelteSet<string>();
  /** Lore goes with its lorebook, so those are chosen unless one of them is open. */
  const whichBooks = $derived(picking && part === "lore" && !inBook);
  const books = $derived(inView(shelf.books.filter((one) => has(one.name, one.summary, ...one.tags))));
  const pickable = $derived.by((): Going[] => {
    const as = (what: Going["what"], all: readonly { id: string; name: string }[]) =>
      all.map(({ id, name }) => ({ id, name, what }));
    if (part === "characters") return as("character", shelf.characters);
    if (part === "scenes") return as("scene", shelf.scenes);
    if (part !== "lore") return [];
    return whichBooks ? as("lorebook", shelf.books) : as("lore", shelf.lore);
  });
  /** What was chosen may be gone since. */
  const picks = $derived(pickable.filter(({ id }) => chosen.has(id)));
  const inSight = $derived(
    { characters: people, you: [], lore: whichBooks ? books : entries, scenes, kinds: [] }[part].map(({ id }) => id),
  );
  let deleting = $state.raw<readonly Going[]>();
  let moving = $state(false);
  const toKeep = $derived(
    part === "characters" || whichBooks
      ? picks.filter(({ id }) => shelf.get<Piece | Book>(id)?.for_story).map(({ id }) => id)
      : [],
  );
  const toStories = $derived(
    part === "characters" || whichBooks
      ? picks.filter(({ id }) => !shelf.get<Piece | Book>(id)?.for_story && standsIn(id, homes).length).map(({ id }) => id)
      : [],
  );
  function stopPicking() {
    picking = false;
    chosen.clear();
  }
  const pick = (id: string, on: boolean) => void (on ? chosen.add(id) : chosen.delete(id));
  const pickAll = (ids: readonly string[], on: boolean) => ids.forEach((id) => pick(id, on));
  async function movePicks(template: boolean) {
    moving = true;
    failed = false;
    try {
      await moveTo(template, template ? toKeep : toStories);
      stopPicking();
    } catch {
      failed = true;
    } finally {
      moving = false;
    }
  }

  let place = $state<string>();
  const scene = $derived(place === undefined ? undefined : shelf.get<Scene>(place));
  const castOf = (scene: Scene) =>
    scene.cast.flatMap(({ piece: id }) => {
      const piece = shelf.get<Piece>(id);
      return piece
        ? [{ id, name: piece.name, src: pictures.get(piece.picture), accent: piece.accent ?? undefined }]
        : [];
    });

  const levelOf = ({ level, cast }: Scene) =>
    countingLevel(level, hasMinors(cast.flatMap(({ piece }) => shelf.get<Piece>(piece) ?? []))) ?? undefined;

  // Something new

  let failed = $state(false);

  /** Saved at once, because its page saves by itself from then on. */
  async function make(what: "persona" | "lorebook") {
    const content = what === "persona" ? newPlayed() : undefined;
    const record = content
      ? { id: content.id, collection: "persona" as const, parent: null, content }
      : newThing("lorebook");
    failed = false;
    try {
      await data.save(record);
      location.hash = address.change(record.id);
    } catch {
      failed = true;
    }
  }

  const add = {
    characters: { label: "Somebody new", run: () => void (location.hash = address.somebody) },
    you: { label: "Somebody new", run: () => make("persona") },
    lore: { label: "New lorebook", run: () => make("lorebook") },
    kinds: { label: "New kind", run: () => (shaping = "new") },
  };

  // Private links

  let links = $state(false);

  // Files

  let chooser: HTMLInputElement;
  let results = $state.raw<readonly Result[]>([]);
  let waiting = $state(0);
  let showing = $state(false);

  async function bring() {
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
    <header>
      <h1>Yours</h1>
      <p class="lead">Everything you made or brought in</p>
    </header>
    {#if !bare && part !== "scenes"}
      <Button look="main" icon="add" onclick={add[part].run}>{add[part].label}</Button>
    {/if}
    <Button busy={waiting > 0} onclick={() => chooser.click()}>Bring in files</Button>
    <input
      bind:this={chooser}
      type="file"
      multiple
      hidden
      accept=".png,.json,image/png,application/json"
      onchange={bring}
    />
  </div>
  {#if failed}<Notice look="problem">Your browser did not let InnKeeper keep it. Try again.</Notice>{/if}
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
        { value: "you", label: "You play" },
        { value: "lore", label: "Lore" },
        { value: "scenes", label: "Scenes" },
        { value: "kinds", label: "Kinds" },
      ]}
      bind:value={() => part, (to) => ((part = to), stopPicking())}
    />
    <div class="search"><SearchField label="Search {names[part]}" bind:value={query} /></div>
  </div>
  {#if both && !everywhere}
    <div class="filter">
      <Segments
        label="Where they stand"
        options={[
          { value: "templates", label: `Templates (${templates})` },
          { value: "stories", label: `In your stories (${inStories})` },
        ]}
        bind:value={view}
      />
    </div>
  {/if}
  {#if part === "characters" && tags.length}
    <div class="filter">
        <Select
          label="With the tag"
          options={[{ value: "", label: "Any" }, ...tags.map((one) => ({ value: one, label: one }))]}
          bind:value={() => tagged, (value) => (tag = value ?? "")}
        />
    </div>
  {:else if part === "you"}
    <div class="filter">
      <p class="about">Whom you play. Pick one of them when a story begins.</p>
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
    </div>
  {/if}

  <div class="count">
  <p role="status" class={{ aside: !everywhere && !whichBooks }}>
    {#if shelf.opening}Opening what is yours…
    {:else if whichBooks}These are your lorebooks. For single entries, pick a lorebook first.
    {:else if !everywhere}
      {view === "templates"
        ? "To begin new stories with, and to keep for later."
        : "Made for a story or a scene, or came along with one."}
    {:else if found !== total}{found} of {total} found{#if both && theirs}, {theirs} of them in your stories{/if}
    {:else if total}{total} in all{#if both && theirs}, {theirs} of them in your stories{/if}{/if}
  </p>
  {#if doubles.size > 0}
    <Button small aria-pressed={together} onclick={() => (twins = !twins)}>
      {together ? "By name again" : "Same name first"}
    </Button>
  {/if}
  {#if (part === "lore" && !inBook ? books : inSight).length > 0 && !picking}
    <Button small onclick={() => (picking = true)}>Choose several</Button>
  {/if}
  <Button small icon="share" onclick={() => (links = true)}>Private links</Button>
  <Button small icon="remove" href={address.trash}>Trash can</Button>
  </div>

  {#if bare}
    {#if part === "characters"}
      <Empty
        icon="people"
        title="No characters yet."
        line="Make one, or bring in cards from SillyTavern or another program: the pictures or the JSON files."
      >
        <Button look="main" icon="add" href={address.somebody}>Somebody new</Button>
        <Button icon="share" onclick={() => chooser.click()}>Bring in cards</Button>
      </Empty>
    {:else if part === "you"}
      <Empty icon="person" title="Nobody yet." line="You can also make somebody when a story begins.">
        <Button look="main" icon="add" onclick={() => make("persona")}>Somebody new</Button>
      </Empty>
    {:else if part === "lore"}
      <Empty
        icon="book"
        title="No lore yet."
        line="Make a lorebook, or bring one in, which SillyTavern calls World Info, as a JSON file."
      >
        <Button look="main" icon="add" onclick={() => make("lorebook")}>New lorebook</Button>
        <Button icon="share" onclick={() => chooser.click()}>Bring in a lorebook</Button>
      </Empty>
    {:else if part === "kinds"}
      <Empty icon="tag" title="No kinds of your own yet.">
        <Button look="main" icon="add" onclick={() => (shaping = "new")}>New kind</Button>
      </Empty>
    {:else}
      <Empty icon="picture" title="No scenes yet." line="They arrive with the stories you try or copy.">
        <Button look="main" icon="stories" href={address.start}>Pick a story</Button>
      </Empty>
    {/if}
  {:else if both && !everywhere && view === "templates" && !templates}
    <Empty
      icon={part === "lore" ? "book" : "people"}
      title="No templates."
      line="What was made for a story stays with it. Press “Keep in Yours” on {part === 'lore'
        ? 'a lorebook'
        : 'somebody'} to have it here too, for other stories."
    >
      <Button look="main" onclick={() => (view = "stories")}>In your stories ({inStories})</Button>
    </Empty>
  {:else if part === "characters" || part === "you"}
    {#snippet cards(label: string, items: readonly Piece[])}
      <LongList {label} {items} key={(one) => one.id} {rowHeight} columnWidth={narrowest}>
        {#snippet row(piece)}
          <div class="card" {@attach () => pictures.want(piece.picture)}>
            <Pick
              picking={picking && part === "characters"}
              name={piece.name || "No name"}
              chosen={chosen.has(piece.id)}
              onchange={(on) => pick(piece.id, on)}
            >
              <CharacterCard
                name={piece.name}
                line={part === "you" ? personaLine(piece) : lineOf(piece)}
                src={pictures.get(piece.picture)}
                accent={piece.accent ?? undefined}
                onclick={() => (opened = piece.id)}
              />
            </Pick>
          </div>
        {/snippet}
      </LongList>
    {/snippet}
    {#if byHome}
      {#each grouped(people, homes, ({ id }) => id) as { home, stories, items } (home?.id ?? "")}
        {@render heading(home, stories, items.map(({ id }) => id))}
        {@render cards(home ? home.name || "No name" : inNone(shelf.homes), items)}
      {/each}
    {:else}
      {@render cards(part === "you" ? "You play" : "Characters", part === "you" ? you : people)}
    {/if}
  {:else if part === "lore"}
    {#snippet lines(label: string, items: readonly Piece[])}
      <LongList {label} {items} key={(one) => one.id} rowHeight={76}>
        {#snippet row(piece)}
          <Pick {picking} name={piece.name || "No name"} chosen={chosen.has(piece.id)} onchange={(on) => pick(piece.id, on)}>
            <button class={["lore", { picking }]} type="button" onclick={() => (opened = piece.id)}>
              <span class="name">{piece.name}</span>
              <span class="line">{piece.summary || piece.usage.words.any.join(", ")}</span>
              <span class="from">
                <KindBadge {...lookOf(piece, kinds)} />
                <span class="line">{shelf.bookOf(piece.id)?.name}</span>
              </span>
            </button>
          </Pick>
        {/snippet}
      </LongList>
    {/snippet}
    {#snippet volumes(label: string, items: readonly Book[])}
      <LongList {label} {items} key={(one) => one.id} rowHeight={76}>
        {#snippet row(book)}
          {const many = $derived(shelf.whole(book.id)?.pieces.length ?? 0)}
          <Pick picking name={book.name || "No name"} chosen={chosen.has(book.id)} onchange={(on) => pick(book.id, on)}>
            <button class="lore picking" type="button">
              <span class="name">{book.name || "No name"}</span>
              <span class="line">
                {many === 1 ? "1 entry" : `${many} entries`}{both && everywhere && book.for_story ? `. ${whereItStands(book.id, shelf.homes)}` : ""}
              </span>
            </button>
          </Pick>
        {/snippet}
      </LongList>
    {/snippet}
    {#if whichBooks && byHome}
      {#each grouped(books, homes, ({ id }) => id) as { home, stories, items } (home?.id ?? "")}
        {@render heading(home, stories, items.map(({ id }) => id))}
        {@render volumes(home ? home.name || "No name" : inNone(shelf.homes), items)}
      {/each}
    {:else if whichBooks}
      {@render volumes("Lorebooks", books)}
    {:else if byHome}
      {#each grouped(entries, homes, ({ id }) => shelf.bookOf(id)?.id ?? "") as { home, stories, items } (home?.id ?? "")}
        {@render heading(home, stories, items.map(({ id }) => id))}
        {@render lines(home ? home.name || "No name" : inNone(shelf.homes), items)}
      {/each}
    {:else}
      {@render lines("Lore", entries)}
    {/if}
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
    <LongList label="Scenes" items={scenes} key={(one) => one.id} rowHeight={sceneHeight} columnWidth={SCENE}>
      {#snippet row(scene)}
        <div class="card scene" {@attach () => pictures.want(scene.picture)}>
          <Pick
            {picking}
            name={scene.name || "No name"}
            chosen={chosen.has(scene.id)}
            onchange={(on) => pick(scene.id, on)}
          >
            <SceneCard
              title={scene.name}
              line={sceneLine(scene)}
              whole={false}
              src={scene.picture ? pictures.get(scene.picture) : inn}
              level={levelOf(scene)}
              cast={castOf(scene)}
              onclick={() => (place = scene.id)}
            />
          </Pick>
        </div>
      {/snippet}
    </LongList>
  {/if}
  {#if few && !bare}
    <Beside
      {shelf}
      {pictures}
      {castOf}
      {levelOf}
      onopen={(id) => (opened = id)}
      onscene={(id) => (place = id)}
      onall={(all) => (part = all)}
      onmake={make}
    />
  {/if}
  {#if picking}
    <PickBar
      count={picks.length}
      of={inSight.length}
      all={inSight.every((id) => chosen.has(id))}
      onall={(on) => (on ? pickAll(inSight, true) : chosen.clear())}
      ondone={stopPicking}
    >
      {#if toKeep.length}<Button small busy={moving} onclick={() => movePicks(true)}>Keep in Yours</Button>{/if}
      {#if toStories.length}
        <Button small busy={moving} onclick={() => movePicks(false)}>Only for their stories</Button>
      {/if}
      <Button small look="danger" disabled={!picks.length} onclick={() => (deleting = picks)}>
        Delete{picks.length ? ` ${picks.length}` : ""}
      </Button>
    </PickBar>
  {/if}
</div>

{#snippet heading(home: Home | undefined, stories: number, ids: readonly string[])}
  {const all = $derived(ids.every((id) => chosen.has(id)))}
  {const name = $derived(home ? home.name || "No name" : inNone(shelf.homes))}
  {const line = $derived(groupLine(home, stories))}
  <div class="home">
    <h2>
      {#if home}<a href={homeHref(home)}>{name}</a>{:else}{name}{/if}
    </h2>
    {#if line}<p>{line}</p>{/if}
    {#if picking}
      <Button small aria-label="{all ? 'None' : `All ${ids.length}`} of {name}" onclick={() => pickAll(ids, !all)}>
        {all ? "None" : `All ${ids.length}`}
      </Button>
    {/if}
  </div>
{/snippet}

{#if looked && opened}
  {const id = $derived(opened)}
  {#key id}
    <Look
      {data}
      {...looked}
      origin={origins.get(id)}
      src={pictures.get(looked.piece?.picture ?? null)}
      known={[...shelf.characters, ...shelf.personas, ...shelf.lore]}
      uses={() => shelf.uses(id)}
      {stands}
      onclose={() => (opened = undefined)}
    />
  {/key}
{/if}
{#if scene}
  {#key scene.id}
    <LookAtScene
      {scene}
      src={pictures.get(scene.picture)}
      cast={castOf(scene)}
      ondelete={() => {
        deleting = [{ id: scene.id, name: scene.name, what: "scene" }];
        place = undefined;
      }}
      onclose={() => (place = undefined)}
    />
  {/key}
{/if}
{#if deleting}
  <Deleting
    {data}
    going={deleting}
    ongone={(id) => chosen.delete(id)}
    onclose={() => (deleting = undefined)}
    ondone={stopPicking}
  />
{/if}
{#if links}
  <Links {data} onclose={() => (links = false)} />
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
  .top {
    gap: 10px;
  }
  header {
    flex: 1 1 260px;
  }
  .lead {
    margin-top: 4px;
    color: var(--mut);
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
  /* All five fit on a phone. Nothing would say that there are more behind the edge. */
  @media (max-width: 480px) {
    .find :global(fieldset span) {
      padding-inline: 7px;
      font-size: 14px;
    }
  }
  .home {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 12px;
    margin-top: 10px;
    overflow-wrap: anywhere;
  }
  .home a {
    color: inherit;
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
  }
  .home p {
    color: var(--mut);
    font-size: 14px;
  }
  .count {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 10px;
    min-height: 36px;
    color: var(--mut);
    font-size: 14px;
  }
  .count p {
    flex: 1 1 200px;
  }
  /* On a phone the cards come sooner without it. It is still read aloud. */
  @media (max-width: 480px) {
    .count .aside {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
  .card {
    height: 100%;
    padding: 0 14px 14px 0;
    overflow: clip;
    overflow-clip-margin: 6px;
  }
  /* What does not fit ends in dots, and never in the middle of a line. */
  .scene :global(:is(.title, .line)) {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  .scene :global(.title) {
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .lore {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, auto);
    align-content: center;
    gap: 0 16px;
    width: 100%;
    height: 68px;
    padding: 0 12px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
    text-align: left;
  }
  .lore.picking {
    padding-left: 48px;
  }
  .lore:hover {
    background: linear-gradient(90deg, #0000, var(--soft) 12% 88%, #0000);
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
