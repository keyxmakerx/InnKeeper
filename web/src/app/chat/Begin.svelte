<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { fillPlaceholders } from "../../engine";
  import type { Piece } from "../../protocol/Piece";
  import type { Scene } from "../../protocol/Scene";
  import type { SceneOpening } from "../../protocol/SceneOpening";
  import type { Section } from "../../protocol/Section";
  import Button from "../../ui/Button.svelte";
  import Faces from "../../ui/Faces.svelte";
  import Front from "../../ui/Front.svelte";
  import LevelBadge from "../../ui/LevelBadge.svelte";
  import Notice from "../../ui/Notice.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import { showPicture } from "../../ui/picture";
  import inn from "../../ui/scenes/inn.webp";
  import type { LibraryLevel } from "../../protocol/LibraryLevel";
  import { withoutPerson } from "../characters/cast";
  import { countingLevel, hasMinors, saysAges } from "../characters/level";
  import Level from "../characters/Level.svelte";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import Shown from "../characters/Shown.svelte";
  import { shortened } from "../characters/personas";
  import { Models } from "../ai/mine.svelte";
  import { isSecret } from "../assistant/words";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import { beginFrom, draftsOf, copyPicture, openingText, saveAge, toldTo, YOUR_NAME } from "./begin";
  import StoryNote from "../../ui/StoryNote.svelte";
  import { wholeText } from "../characters/whole";
  import Excerpt from "./Excerpt.svelte";
  import { Pictures } from "./pictures.svelte";
  import { askedOther } from "./asked.svelte";
  import { newSeed } from "./scene";
  import WhoMayReadDialog from "./WhoMayRead.svelte";
  import { WhoMayRead, whoReads } from "./whoreads.svelte";

  let { data, scene: id }: { data: Data; scene: string } = $props();

  let scene = $state.raw<Scene>();
  let cast = $state.raw<Piece[]>([]);
  let personas = $state.raw<Piece[]>([]);
  let persona = $state<string>();
  let opening = $state("");
  /** Known already, because what an opening says can depend on it. */
  const seed = newSeed();
  const played = $derived(personas.find((one) => one.id === persona));
  let busy = $state(false);
  let failed = $state(false);
  let closed = $state(false);
  /** Why there is no scene to show. */
  let missing = $state<"unknown" | "newer" | "damaged" | "gone">("gone");
  const pictures = untrack(() => new Pictures(data));
  const models = untrack(() => new Models(data));
  const asks = new WhoMayRead();
  /** Texts for the narrator, by id: those that were read here, and those that everyone in the
   * story that begins here is told. The scene keeps them as they are. */
  let read = $state.raw<string[]>([]);
  let told = $state.raw<string[]>([]);
  /** For the story that begins here. The scene keeps its own. */
  let level = $state<LibraryLevel | null>(null);

  async function load() {
    let found = await data.get<Scene>(id);
    if (!found) {
      // A new device may not have it yet.
      const asked = await data.sync().then(() => true, () => false);
      found = await data.get<Scene>(id);
      missing = asked ? "gone" : "unknown";
    }
    if (found?.state !== "open") {
      if (found) missing = found.state === "newer" ? "newer" : "damaged";
      return;
    }
    const own = await data.list<Piece>("persona");
    const pieces = await Promise.all(
      found.content.cast.map(({ piece }) => data.get<Piece>(piece)),
    );
    if (closed) return;
    // Whoever was deleted has no place in a story that begins now.
    const gone = found.content.cast.filter((_, at) => !pieces[at]).map(({ piece }) => piece);
    const contents = (items: typeof pieces) =>
      items.flatMap((item) => (item?.state === "open" ? [item.content] : []));
    cast = contents(pieces);
    personas = contents(own).sort((a, b) => a.name.localeCompare(b.name));
    persona = personas.length === 1 ? personas[0]!.id : undefined;
    opening = found.content.openings[0]?.id ?? "";
    level = found.content.level;
    scene = gone.reduce((one, id) => ({ ...one, ...withoutPerson(one, id) }), found.content);
    pictures.want([scene.picture, ...cast.map(({ picture }) => picture)]);
  }
  const loading = load();

  function close() {
    closed = true;
    asks.close();
    scene = undefined;
    cast = personas = [];
  }
  const forget = untrack(() => data).subscribe((changes) => {
    if (data.problem === "closed") return close();
    // Such as an age that Keeper drafted.
    if (changes.some(({ id }) => [...cast, ...personas].some((one) => one.id === id))) void renew();
  });
  async function renew() {
    const now = await Promise.all([...cast, ...personas].map(({ id }) => data.get<Piece>(id)));
    const known = new Map(now.flatMap((item) => (item?.state === "open" ? [[item.id, item.content] as const] : [])));
    const anew = (all: readonly Piece[]) => all.map((one) => known.get(one.id) ?? one);
    if (!closed) [cast, personas] = [anew(cast), anew(personas)];
  }
  onDestroy(() => {
    forget();
    close();
    pictures.close();
    models.close();
    void showPicture(undefined);
  });
  /** Without a picture of its own, the one that stands behind it while playing. */
  const cover = $derived(scene && (scene.picture ? pictures.src(scene.picture) : inn));
  $effect(() => void showPicture(cover));

  /** As the story will be told that begins here. */
  const people = $derived(played ? [...cast, played] : cast);
  const counts = $derived(countingLevel(level, hasMinors(people)));

  async function add(one: Piece) {
    await data.save({ id: one.id, collection: "persona", parent: null, content: one });
    personas = [...personas, one];
  }

  let who = $state<HTMLElement>();
  let asked = $state(false);
  /** To the question that is still open. */
  function askWho() {
    asked = true;
    who?.scrollIntoView({ block: "start" });
    who?.focus({ preventScroll: true });
  }

  async function begin() {
    // Whoever leaves meanwhile takes these from the page.
    const you = played;
    if (!scene || !you || busy) return;
    const from = { ...scene, level, sections: toldTo(scene.sections, told) };
    const pieces = new Map(cast.map((one) => [one.id, one]));
    const chosen = from.openings.find((one) => one.id === opening);
    busy = true;
    failed = false;
    try {
      const made = beginFrom(from, you, chosen, pieces, await models.directorForNew(), seed);
      // Whoever has pressed and left has their story, and it asks when something is sent.
      const readers = closed ? [] : await asks.ask(() => whoReads(made.roleplay, models));
      if (!readers) return;
      made.roleplay = { ...made.roleplay, readers };
      await data.saveAll(draftsOf(made));
      if (saysAges(level, people)) askedOther.add(made.roleplay);
      // The story begins with the scene's picture. It is worth a short wait, not a long one.
      if (from.picture) {
        const wait = new AbortController();
        const waited = new Promise((resolve) => setTimeout(resolve, 4000));
        await Promise.race([copyPicture(data, from.picture, made.roleplay, wait.signal), waited]);
        // From here on the story's own page saves it.
        wait.abort();
      }
      // Whoever has left meanwhile stays where they are. The story is in their list.
      if (!closed) location.hash = address.play(made.roleplay.id);
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }

  /** As many of the cast as the page says something about. */
  const MOST = 12;
  const met = $derived(cast.filter(({ summary }) => summary.trim()));
  const LINE = 160;

  /** With names in it, as the narrator is told it. */
  const filled = (text: string) => fillPlaceholders(text, "", played?.name || YOUR_NAME, seed);
  const openingOf = (one: SceneOpening) => openingText({ seed }, one, played, cast).text;
  const written = $derived(scene?.sections.filter(({ text }) => text.trim()) ?? []);
  /** What everybody in the scene may read, and so whoever is about to play too. Of what is
   * for the narrator the page says only that it is there, until somebody asks to read it. */
  const situation = $derived(written.filter(({ reader }) => reader === "everyone" || reader === "narrator"));
  const isKeptBack = $derived(situation.length < written.length);
  const knows = $derived(scene?.narrator.style === "none" ? "Nobody in the story knows this." : "Only the narrator knows this.");
  const noteOn = (id: string) => (told.includes(id) ? "Everyone in the story is told this." : knows);
  function actionOn({ id, title }: Section) {
    if (told.includes(id)) return { label: "Take it back", onclick: () => (told = told.filter((one) => one !== id)) };
    if (!read.includes(id)) return { label: "Read it", onclick: () => (read = [...read, id]) };
    if (isSecret(title)) return undefined;
    return { label: "Tell everyone in the story", onclick: () => (told = [...told, id]) };
  }
  const ways = $derived(scene?.openings.filter(({ text }) => text.trim()) ?? []);
  const way = $derived(ways.find((one) => one.id === opening));
</script>

{#await loading}
  <p role="status">Opening…</p>
{:then}
  {#if scene}
    <div class="begin">
      <Front
        title={scene.name}
        line={scene.summary}
        src={cover}
        back={{ label: "Home", href: address.start }}
      >
        {#snippet badge()}<LevelBadge level={counts} about="" />{/snippet}
        <Button look="main" icon="play" {busy} onclick={() => (played ? begin() : askWho())}>Begin the story</Button>
        <Button icon="edit" href={address.change(scene.id)}>Change it first</Button>
      </Front>
      {#if failed}<Notice look="problem">The story could not be saved. Try again.</Notice>{/if}
      {#if cast.length || !scene.cast.length}
        <section aria-labelledby="begin-who">
          <h2 id="begin-who">Who is there</h2>
          {#if !cast.length}
            <p>
              {scene.narrator.style === "none"
                ? "Nobody is in it yet, and it has no narrator either, so nobody would answer you."
                : "Nobody is in it yet. The narrator plays everybody you meet."}
            </p>
            <div><Button icon="add" href={address.change(scene.id)}>Add people</Button></div>
          {:else}
            <Faces
              label="Who is there"
              items={cast.map((one) => ({
                id: one.id,
                name: one.name,
                src: pictures.src(one.picture),
                accent: one.accent ?? undefined,
              }))}
            />
            <ul>
              {#each met.slice(0, MOST) as one (one.id)}<li><b>{one.name}</b> {one.summary}</li>{/each}
            </ul>
            {#if met.length > MOST}<p class="more">And {met.length - MOST} more.</p>{/if}
          {/if}
        </section>
      {/if}
      {#if written.length}
        <section aria-labelledby="begin-what">
          <h2 id="begin-what">The situation</h2>
          {#each situation as one (one.id)}
            <div class="text">
              {#if one.reader === "everyone" || read.includes(one.id)}
                {#if one.title}<h3><Shown text={one.title} /></h3>{/if}
                <Excerpt text={filled(wholeText(one))} what={one.title || "The situation"} />
              {/if}
              {#if one.reader === "narrator"}
                <StoryNote text={noteOn(one.id)} action={actionOn(one)} />
              {/if}
            </div>
          {/each}
          {#if isKeptBack}<p class="more">Some of it is kept from whoever plays.</p>{/if}
        </section>
      {/if}
      <section aria-labelledby="begin-you">
        <h2 id="begin-you" tabindex="-1" bind:this={who}>Who you are</h2>
        {#if asked && !persona}<p role="status">Say who you are first.</p>{/if}
        <PersonaPicker {personas} bind:value={persona} onadd={add} />
      </section>
      {#if ways.length}
        <section aria-labelledby="begin-how">
          <h2 id="begin-how">How it begins</h2>
          {#if scene.openings.length > 1}
            <OptionCards
              label="How it begins"
              options={scene.openings.map((one, index) => ({
                value: one.id,
                label: one.title || `Opening ${index + 1}`,
                about: shortened(openingOf(one), LINE),
              }))}
              bind:value={opening}
            />
          {/if}
          {#if way}
            {const text = $derived(openingOf(way))}
            {const isCard = $derived(scene.openings.length > 1)}
            <!-- A short one stands in its card whole. -->
            {#if !isCard || shortened(text, LINE).endsWith("…")}
              {#key way.id}
                <div class="text">
                  {#if way.title && !isCard}<h3><Shown text={way.title} /></h3>{/if}
                  <Excerpt {text} what={way.title || "How it begins"} folded={isCard} />
                </div>
              {/key}
            {/if}
          {/if}
        </section>
      {/if}
      <section aria-labelledby="begin-level">
        <h2 id="begin-level">How open it is</h2>
        <Level
          value={level}
          {people}
          shared={false}
          titled={false}
          onchange={(now) => (level = now)}
          onage={(id, age) => saveAge(data, id, age)}
          onleave={() => {}}
        />
      </section>
      <div class="go">
        <Button look="main" icon="play" {busy} disabled={!persona} onclick={begin}>Begin</Button>
        {#if !persona}<span>Say who you are first.</span>{/if}
        <p class="more">
          It stays in <a href={address.collection}>Yours</a>, under Scenes. You can begin as many stories from it as
          you like.
        </p>
      </div>
    </div>
  {:else if !closed}
    {#if missing === "unknown"}
      <Notice look="warning" title="This scene is not on this device yet">
        The server could not be reached to look for it. Reload the page once you are connected.
      </Notice>
    {:else if missing === "newer"}
      <Notice look="warning" title="This scene needs a newer page">
        It was changed with a newer version of InnKeeper. Reload the page to open it.
      </Notice>
    {:else if missing === "damaged"}
      <Notice look="problem" title="This scene cannot be opened">
        What is stored for it does not open. Nothing was changed.
      </Notice>
    {:else}
      <Notice title="This scene is gone">It was deleted, perhaps on another device.</Notice>
    {/if}
  {/if}
{:catch}
  <Notice look="problem">This scene could not be opened. Reload the page to try again.</Notice>
{/await}

<WhoMayReadDialog {asks} />

<style>
  /* The picture at the top runs to the edge of the window, all else stays readable. */
  .begin {
    display: grid;
    grid-template-columns: minmax(0, 1080px) minmax(0, 1fr);
    gap: 28px 0;
  }
  .begin > :global(*) {
    grid-column: 1;
  }
  .begin > :global(.front) {
    grid-column: 1 / -1;
  }
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  .text {
    min-width: 0;
  }
  h2 {
    outline: 0;
    scroll-margin-top: 12px;
  }
  h3 {
    margin: 0 0 6px;
    font: 600 16px/1.4 var(--ui);
    overflow-wrap: anywhere;
  }
  ul {
    display: grid;
    gap: 6px;
    max-width: 68ch;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    color: var(--mut);
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  b {
    margin-right: 6px;
    color: var(--ink);
  }
  .more,
  .go span {
    color: var(--mut);
    font-size: 15px;
  }
  .go {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .go :is(span, p) {
    flex-basis: 100%;
  }
</style>
