<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { LibraryLevel } from "../../protocol/LibraryLevel";
  import { openPiece } from "../../engine";
  import type { Piece } from "../../protocol/Piece";
  import Button from "../../ui/Button.svelte";
  import Faces from "../../ui/Faces.svelte";
  import Front from "../../ui/Front.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { showPicture } from "../../ui/picture";
  import Portrait from "../../ui/Portrait.svelte";
  import StoryNote from "../../ui/StoryNote.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { Models } from "../ai/mine.svelte";
  import { NAME } from "../assistant/name";
  import { askKeeper } from "../assistant/opener.svelte";
  import { saysAges } from "../characters/level";
  import Level from "../characters/Level.svelte";
  import PersonaPicker from "../characters/PersonaPicker.svelte";
  import { Pictures } from "../characters/pictures.svelte";
  import { readable } from "../characters/records";
  import FromCollection from "../characters/story/FromCollection.svelte";
  import type { Data } from "../data";
  import { fetchPlace, painted } from "../home/painted";
  import { address } from "../shell/address";
  import { askBeforeLeaving } from "../shell/unsent.svelte";
  import { ABOUT, asSaid, beginOwn, draftsOf, saveAge, savePicture } from "./begin";
  import { askedOther } from "./asked.svelte";
  import { forKeeper } from "./forKeeper";
  import { type Unfinished, unfinishedIn } from "./unfinished";
  import WhoMayReadDialog from "./WhoMayRead.svelte";
  import { WhoMayRead, whoReads } from "./whoreads.svelte";

  type Props = {
    data: Data;
    /** A character that is in it from the start, by id. */
    having?: string;
  };
  let { data, having }: Props = $props();

  const pictures = untrack(() => new Pictures(data));
  const models = untrack(() => new Models(data));
  const asks = new WhoMayRead();
  let closed = false;
  onDestroy(() => {
    keep();
    closed = true;
    asks.close();
    pictures.close();
    models.close();
    void showPicture(undefined);
  });

  /** What was typed here before, if the page was left. */
  const kept = untrack(() => unfinishedIn(data));
  const key = untrack(() => having ?? "");
  const before = kept.get(key);
  let isBack = $state(before !== undefined);

  let name = $state(before?.name ?? "");
  let written = $state(before?.about);
  /** The title for everybody to see, until somebody writes more, or takes it out. */
  const about = $derived(written ?? name.trim());
  let first = $state(before?.first ?? "");
  let place = $state(before?.place);
  let onlyPicture = $state(before?.onlyPicture ?? false);
  let level = $state<LibraryLevel | null>(before?.level ?? null);
  let personas = $state.raw<Piece[]>([]);
  let persona = $state<string>();
  let cast = $state.raw<Piece[]>([]);
  let bringing = $state(false);
  let busy = $state<"play" | "write">();
  let failed = $state(false);

  const picked = $derived(painted.find(({ id }) => id === place));
  const src = $derived((picked ?? painted[0]!).src);
  const starts = $derived(picked && !onlyPicture ? picked.name : "");
  $effect(() => void showPicture(src));
  $effect(() => {
    for (const { picture } of cast) pictures.want(picture);
  });
  const isTyped = $derived(name.trim() !== "" || (written ?? "").trim() !== "" || first.trim() !== "");
  askBeforeLeaving(() => !busy && isTyped, true);

  /** For whoever comes back, such as from what Keeper wrote. */
  function keep() {
    if (isDone || !(isTyped || place || level || cast.length > (having ? 1 : 0))) return void kept.delete(key);
    const now: Unfinished = { name, about: written, first, place, onlyPicture, level, cast: cast.map(({ id }) => id), persona };
    // Nothing is kept once the vault has locked.
    if (data.problem !== "closed") kept.set(key, now);
  }
  let isDone = false;
  function startOver() {
    isBack = false;
    name = first = "";
    written = place = undefined;
    onlyPicture = false;
    level = null;
    cast = cast.filter(({ id }) => id === having);
  }

  async function load() {
    personas = readable(await data.list("persona"), openPiece).sort((a, b) => a.name.localeCompare(b.name));
    if (personas.length === 1) persona = personas[0]!.id;
    else if (personas.some(({ id }) => id === before?.persona)) persona = before!.persona;
    const there = before ? before.cast : having ? [having] : [];
    if (there.length) await bring(there);
  }
  const loading = untrack(load);

  async function addPersona(one: Piece) {
    await data.save({ id: one.id, collection: "persona", parent: null, content: one });
    personas = [...personas, one];
  }

  async function bring(ids: readonly string[]) {
    const items = await Promise.all(ids.map((id) => data.get(id)));
    cast = [...cast, ...readable(items.flatMap((item) => item ?? []), openPiece)];
  }

  const people = $derived([...cast, ...personas.filter(({ id }) => id === persona)]);
  async function age(id: string, years: number) {
    const now = await saveAge(data, id, years);
    const renew = (all: readonly Piece[]) => all.map((one) => (one.id === id ? now : one));
    [cast, personas] = [renew(cast), renew(personas)];
  }

  /** Marked as hidden, so an AI is not told their names. */
  let leftOut = $state.raw<string[]>([]);
  function letKeeper() {
    const played = personas.find(({ id }) => id === persona);
    const told = forKeeper({ name, about, place: starts, first, cast, persona: played });
    leftOut = told.leftOut;
    askKeeper({ words: told.words });
  }

  /** What it is called until the person has a better idea. */
  const usual = $derived(cast.length === 1 && cast[0]!.name ? `A story with ${cast[0]!.name}` : "A new story");
  const called = $derived(name.trim() || usual);

  async function make(next: "play" | "write") {
    const played = personas.find(({ id }) => id === persona);
    if (!played || busy) return;
    // Whoever leaves meanwhile takes these from the page.
    const [title, there, said, cover] = [called, cast, { about, place: starts, first, level }, src];
    busy = next;
    failed = false;
    try {
      const story = beginOwn(title, played, there, await models.directorForNew());
      const made = asSaid(story, said, played, there);
      if (next === "play") {
        const readers = closed ? [] : await asks.ask(() => whoReads(made.roleplay, models));
        if (!readers) return void (busy = undefined);
        made.roleplay = { ...made.roleplay, readers };
      }
      await data.saveAll(draftsOf(made));
      if (saysAges(level, people)) askedOther.add(made.roleplay);
      // It begins with its picture. That is worth a short wait, not a long one.
      const wait = new AbortController();
      const waited = new Promise((resolve) => setTimeout(resolve, 4000));
      const bytes = fetchPlace(cover);
      await Promise.race([savePicture(data, bytes, made.roleplay, wait.signal), waited]);
      wait.abort();
      isDone = true;
      kept.delete(key);
      if (closed) return;
      location.hash = next === "play" ? address.play(made.roleplay.id) : address.write(made.roleplay.id);
    } catch {
      failed = true;
      busy = undefined;
    }
  }
</script>

<div class="new">
  <Front
    title={called}
    line={called === "A new story" ? "Everything here can be changed later" : "A new story"}
    {src}
    back={{ label: "Home", href: address.start }}
  />
  {#if isBack}
    <StoryNote text="What you had here before is still here." action={{ label: "Start over", onclick: startOver }} />
  {/if}
  <TextField
    label="What it is called"
    placeholder={usual}
    maxlength={200}
    autocomplete="off"
    bind:value={name}
  />
  <TextArea
    label={ABOUT}
    hint="The narrator and everybody in the story read this. Empty it, and they are told nothing."
    placeholder="What is going on, and who are you in it?"
    rows={3}
    bind:value={() => about, (now) => (written = now)}
  />
  <section aria-labelledby="new-where">
    <h2 id="new-where">Where it begins</h2>
    <Faces label="Where it begins" items={painted} shape="place" choosing bind:value={place} />
    {#if !picked}
      <p>Pick one, and the story starts there.</p>
    {:else if onlyPicture}
      <StoryNote
        text="“{picked.name}” is only the picture. Nobody in the story is told of it."
        action={{ label: "Start the story there", onclick: () => (onlyPicture = false) }}
      />
    {:else}
      <StoryNote
        text="The story starts here: {picked.name}."
        action={{ label: "Use only the picture", onclick: () => (onlyPicture = true) }}
      />
    {/if}
  </section>
  <section aria-labelledby="new-who">
    <h2 id="new-who">Who is there</h2>
    {#if cast.length}
      <ul aria-labelledby="new-who">
        {#each cast as one (one.id)}
          <li>
            <Portrait
              name={one.name || "?"}
              src={pictures.get(one.picture)}
              accent={one.accent ?? undefined}
              size="full"
            />
            <span class="name">{one.name || "No name"}</span>
            <div class="out darkroom">
              <IconButton
                icon="close"
                label="Leave out {one.name || 'them'}"
                onclick={() => (cast = cast.filter(({ id }) => id !== one.id))}
              />
            </div>
          </li>
        {/each}
      </ul>
    {:else}
      <p>Nobody yet. Then the narrator plays everybody you meet.</p>
    {/if}
    <div><Button icon="add" onclick={() => (bringing = true)}>Add your people</Button></div>
  </section>
  <section aria-labelledby="new-you">
    <h2 id="new-you">Who you are</h2>
    {#await loading then}
      <PersonaPicker {personas} bind:value={persona} onadd={addPersona} />
    {:catch}
      <Notice look="problem">What is yours could not be opened. Reload the page to try again.</Notice>
    {/await}
  </section>
  <section aria-labelledby="new-first">
    <h2 id="new-first">The first line</h2>
    <TextArea
      label="What the narrator says first"
      hint="You can leave it empty and begin yourself."
      rows={3}
      bind:value={first}
    />
  </section>
  <section aria-labelledby="new-level">
    <h2 id="new-level">How open it is</h2>
    <Level value={level} {people} shared={false} titled={false} onchange={(now) => (level = now)} onage={age} />
  </section>
  {#if failed}<Notice look="problem">The story could not be saved. Try again.</Notice>{/if}
  <div class="go">
    <Button look="main" icon="play" busy={busy === "play"} disabled={!persona} onclick={() => make("play")}>Begin</Button>
    <Button icon="edit" busy={busy === "write"} disabled={!persona} onclick={() => make("write")}>Set it up first</Button>
    <Button onclick={letKeeper}>Let {NAME} write it</Button>
    {#if !persona}<span>Say who you are first.</span>{/if}
    <!-- No AI is told of it, so the scene that comes back cannot know. -->
    {#if level}<span>With {NAME}, pick how open it is again where the story begins.</span>{/if}
    {#if leftOut.length}
      <span role="status">
        {NAME} was not told of {new Intl.ListFormat("en").format(leftOut)}, because you marked them as hidden.
      </span>
    {/if}
  </div>
</div>
<WhoMayReadDialog {asks} />
{#if bringing}
  <FromCollection
    {data}
    what="character"
    have={cast.map(({ id }) => id)}
    onclose={() => (bringing = false)}
    onpick={bring}
  />
{/if}

<style>
  /* The picture at the top runs to the edge of the window, all else stays readable. */
  .new {
    display: grid;
    grid-template-columns: minmax(0, 1080px) minmax(0, 1fr);
    gap: 28px 0;
  }
  .new > :global(*) {
    grid-column: 1;
  }
  .new > :global(.front) {
    grid-column: 1 / -1;
  }
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  p,
  .go span {
    color: var(--mut);
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(88px, 104px));
    gap: 14px 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    position: relative;
    min-width: 0;
  }
  .name {
    display: block;
    margin-top: 6px;
    font: 500 14px/1.2 var(--ui);
    text-align: center;
    overflow-wrap: anywhere;
  }
  .out {
    position: absolute;
    top: 0;
    right: 0;
    border-radius: var(--r-face);
    background: color-mix(in srgb, var(--night) 80%, #0000);
  }
  .go {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .go span {
    flex-basis: 100%;
    font-size: 15px;
  }
</style>
