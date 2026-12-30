<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import Button from "../../../ui/Button.svelte";
  import Faces from "../../../ui/Faces.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import { unfold } from "../../../ui/motion";
  import { voiceClass } from "../../../ui/theme";
  import { toast } from "../../../ui/toasts.svelte";
  import Level from "../../characters/Level.svelte";
  import Shown from "../../characters/Shown.svelte";
  import { fetchAll } from "../../fetch-all";
  import { painted } from "../../home/painted";
  import inn from "../../../ui/scenes/inn.webp";
  import { NAME } from "../name";
  import AllFaces from "./AllFaces.svelte";
  import About from "./About.svelte";
  import Foot from "./Foot.svelte";
  import Later from "./Later.svelte";
  import Notes from "./Notes.svelte";
  import type { NewStory, Person, Presses } from "./story";
  import Texts from "./Texts.svelte";
  import ThreeFaces from "./ThreeFaces.svelte";
  import You from "./You.svelte";

  type Props = { story: NewStory } & Presses;
  let { story, onface, onfile, onpicture, onchange, onagree, onact, onout, onback, onas, onpersona, onpersonaadd, onevents, onlook, onlevel, onage, onstop, onkeep, onbegin, onclose }: Props = $props();

  /** The place of whoever the user plays. It is there from the start. */
  const YOU = "you";
  /** Long enough to see somebody step into the picture. */
  const STEP = 700;

  const isIdea = $derived(story.you.as === "idea");
  const playing = $derived(isIdea ? story.you.idea : story.you.as && story.you.mine);
  /** One of the person's own without a picture. They can have a face, and nothing else of them is
   * changed here. */
  const bare = $derived.by((): Person | undefined => {
    const { as, mine } = story.you;
    return as === "mine" && mine?.offered ? { ...mine, offered: mine.offered, stage: "done", line: "", parts: [], notes: [] } : undefined;
  });
  /** Those with faces to pick and notes to read. */
  const written = $derived(
    [...story.people, ...(isIdea && story.you.idea ? [story.you.idea] : [])].filter(({ stage }) => stage === "done"),
  );
  const keyOf = ({ id }: Person) => (id === story.you.idea?.id ? YOU : id);
  const waitsFor = (notes: Person["notes"]) => notes.some(({ press, isDone }) => press && !isDone);
  const nameless = (name: string) => name || "Somebody";

  /** Whoever has no face yet, then whoever has something to be looked at, and last the user. */
  const next = () => {
    const one = written.find(({ face, offered }) => !face && offered.length > 0) ?? written.find(({ notes }) => waitsFor(notes));
    return one ? keyOf(one) : story.you.as ? undefined : YOU;
  };

  let who = $state<string | undefined>(untrack(next));
  let reading = $state(false);
  let all = $state(false);
  let whole = $state(false);
  let changing = $state(false);
  let choosing = $state(false);
  const changes = $derived(changing && !story.scene.page);
  let begins: HTMLElement;
  let side: HTMLElement;

  const one = $derived(who === YOU ? undefined : story.people.find(({ id, stage }) => id === who && stage === "done"));
  const idea = $derived(who === YOU && isIdea && story.you.idea?.stage === "done" ? story.you.idea : undefined);
  const shown = $derived(one ?? idea);

  /** Notes that stood open beside somebody. They need no dot any more. */
  const seen = new SvelteSet<string>();
  $effect(() => shown?.notes.forEach(({ text }) => seen.add(`${shown.id} ${text}`)));
  const hasDot = ({ id, notes }: Pick<Person, "id" | "notes">) => notes.some((note) => note.hasDot && !seen.has(`${id} ${note.text}`));

  // Whoever is written while nobody is open comes forward.
  $effect(() => {
    void written.map(({ offered }) => offered.length);
    untrack(() => (who ??= next()));
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(timer));
  function open(id: string | undefined) {
    clearTimeout(timer);
    [who, reading, all] = [id, false, false];
  }
  /** Goes on to the next one, unless there is something to look at first. */
  function goOn() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // Somebody else is played now, and has no face.
      if (who === YOU && bare?.offered.length && !bare.face) return;
      if (!reading && !(shown && waitsFor(shown.notes))) who = next();
    }, STEP);
  }
  function pick(person: Person, face: string | undefined) {
    onface(person.id, face);
    if (!face) return clearTimeout(timer);
    reading = all = false;
    goOn();
  }
  function agree(person: Person, note: string) {
    onagree(person.id, note);
    goOn();
  }

  /** All of them arrive before one is shown, so that a proxy's log does not tell where the
   * story plays, and not which one was picked either. */
  let places = $state<"coming" | "there" | "missing">("coming");
  async function bring() {
    places = "coming";
    try {
      await fetchAll(painted.map(({ src }) => src));
      places = "there";
    } catch {
      places = "missing";
    }
  }
  onMount(bring);
  /** Nothing while they are on their way. Without a connection it is the inn. */
  const behind = $derived.by(() => {
    const src = story.scene.picture ?? inn;
    if (places === "there" || !painted.some((each) => each.src === src)) return src;
    return places === "missing" ? inn : undefined;
  });
  async function choose() {
    if (choosing) return void (choosing = false);
    if (places === "missing") await bring();
    if (places === "there") choosing = true;
    else if (places === "missing") toast("The pictures could not be loaded. Try again.");
  }

  /** The form for somebody new to play. */
  let adding = $state(false);
  /** What “Begin” waits for. */
  const first = $derived.by(() => {
    if (waitsFor(story.scene.notes)) return { says: "Look at the beginning first", isNote: true, go: () => begins.scrollIntoView({ block: "center" }) };
    const person = written.find(({ notes }) => waitsFor(notes));
    if (!person && story.you.as) return undefined;
    const { mine, idea, personas } = story.you;
    const go = () => {
      open(person ? keyOf(person) : YOU);
      // With nobody to pick, there is one way on from here.
      if (!person && !mine && !idea && !personas.length) adding = true;
      side.scrollIntoView({ block: "nearest" });
    };
    return { says: person ? `Look at ${nameless(person.name).split(" ")[0]} first` : "Say who you are first", isNote: !!person, go };
  });
  const hint = $derived(
    story.writing
      ? "Whoever is written steps into the picture."
      : [...written, ...(bare ? [bare] : [])].every(({ face }) => face)
        ? "Everybody has a face. Tap somebody to change it."
        : "Whoever has no face shows a letter. Tap somebody to give them one.",
  );
  const isThere = $derived(story.scene.stage === "done");
  const tiles = $derived([
    ...story.people.map((each) => ({ ...each, called: each.name.split(" ")[0]!, isYou: false, waits: waitsFor(each.notes), dot: hasDot(each) })),
    {
      ...{ id: YOU, called: "You", isYou: true, stage: "done" as const },
      ...{ name: playing?.name || "You", accent: playing?.accent ?? "gray", face: playing?.face },
      waits: isIdea && waitsFor(story.you.idea?.notes ?? []),
      dot: isIdea && !!story.you.idea && hasDot(story.you.idea),
    },
  ]);
</script>

{#snippet none(person: Person)}
  <div class="none"><p>{nameless(person.name)} shows a letter until you pick a picture.</p><Button small icon="picture" aria-expanded={all} onclick={() => (all = !all)}>All pictures</Button></div>
  {#if all}<AllFaces {person} onpick={(face) => pick(person, face)} />{/if}
{/snippet}

<div class="page">
  <div class="all">
    <div class="stage darkroom">
      {#if behind}{#key behind}<img class={["scene", { dim: !isThere }]} src={behind} alt="" />{/key}{/if}
      <div class="top">
        <button type="button" onclick={onclose}><Icon name="back" size={18} />{NAME}</button>
        {#if isThere}<button type="button" aria-expanded={choosing} aria-busy={places === "coming" || undefined} onclick={choose}><Icon name="picture" size={18} />Picture</button>{/if}
      </div>
      {#if isThere}
        <div class="name"><h1><Shown text={story.scene.name || "Without a name"} /></h1><p><Shown text={story.scene.place} /></p></div>
      {:else}<h1 class="unseen">A new story</h1>{/if}
      <ul class={{ many: tiles.length > 4, five: tiles.length === 5 }}>
        {#each tiles as { id, called, name, accent, face, stage, waits, dot } (id)}
          <li class={voiceClass(accent)}>
            <button type="button" class={[stage, { here: who === id }]} aria-expanded={who === id} disabled={stage !== "done"} onclick={() => open(who === id ? undefined : id)}>
              <span class="body" aria-hidden="true">{#if face}{#key face}<img src={face} alt="" />{/key}{:else if stage !== "later"}{name[0] ?? ""}{/if}</span>
              {#if waits}<span class="mark"><Icon name="info" size={15} /><span class="unseen">Something to look at.</span></span>
              {:else if dot}<span class="dot"><span class="unseen">A note stands beside them.</span></span>{/if}
              <span class="called">{#if stage === "done"}<Shown text={nameless(called)} />{:else}<span class="unseen">Not written yet</span>{/if}</span>
            </button>
          </li>
        {/each}
      </ul>
    </div>
    <div class="side" bind:this={side}>
      {#if choosing}
        <div class="places" transition:unfold>
          <Faces label="A picture for this story" shape="place" bare choosing items={painted} bind:value={() => painted.find(({ src }) => src === (story.scene.picture ?? inn))?.id, (id) => onpicture(painted.find((each) => each.id === id)?.src)} />
        </div>
      {/if}
      <!-- Right under the picture: whoever is open, with large faces. -->
      {#if one || who === YOU}
        <div class="front" transition:unfold>
          {#key who}
            <div class={["one", voiceClass(one?.accent ?? playing?.accent ?? "gray")]}>
              {#if one}
                <div class="head">
                  <div><h2><Shown text={nameless(one.name)} />{#if one.age !== null}<small>{one.age}</small>{/if}</h2><p><Shown text={one.line} /></p></div>
                  <Button small aria-expanded={reading} aria-label="{reading ? 'Less' : 'More'} about {nameless(one.name)}" onclick={() => (reading = !reading)}>{reading ? "Less" : "More"}</Button>
                </div>
              {:else}
                <h2 class="own">Who you are</h2>
                <You you={story.you} {onas} onpersona={(id) => { onpersona(id); goOn(); }} {onpersonaadd} bind:adding />
                {#if bare}
                  <ThreeFaces person={bare} onpick={(face) => pick(bare, face)} />
                  {#if bare.face}<p class="hint">{bare.name} keeps this picture once you press Begin.</p>
                  {:else if !bare.offered.length}{@render none(bare)}{/if}
                {/if}
                {#if idea}
                  <div class="head"><p><Shown text={idea.line} /></p><Button small aria-expanded={reading} aria-label="{reading ? 'Less' : 'More'} about {nameless(idea.name)}" onclick={() => (reading = !reading)}>{reading ? "Less" : "More"}</Button></div>
                {/if}
              {/if}
              {#if shown}
                <Notes notes={shown.notes} onagree={(note) => agree(shown, note)} onact={(note) => onact(shown.id, note)} />
                {#if !shown.isYours}<ThreeFaces person={shown} onpick={(face) => pick(shown, face)} />{/if}
                {#if shown.face && shown.isOwnPicture}<p class="hint">Your picture is kept once you press Begin. Until then a reload loses it.</p>{/if}
                {#if !shown.isYours && !shown.offered.length && !shown.face && !reading}
                  {@render none(shown)}
                {/if}
                {#if reading}
                  <div transition:unfold>
                    <About person={shown} stays={!one || story.people.length < 2} bind:all onpick={(face) => pick(shown, face)} onfile={(file) => onfile(shown.id, file)} onchange={(part, text) => onchange(shown.id, part, text)} onout={() => { onout(shown.id); open(next()); }} />
                  </div>
                {/if}
              {/if}
            </div>
          {/key}
        </div>
      {:else}<p class="hint">{hint}</p>{/if}
      {#each story.out as { id, name } (id)}
        <p class="hint out" transition:unfold><span><Shown text={nameless(name)} /> is left out.</span><button type="button" onclick={() => onback(id)}>Put back</button></p>
      {/each}

      <section bind:this={begins}>
        <h2 class="part">
          How it begins
          {#if story.opening.stage === "done"}
            <span class="acts">
              {#if !changes && story.opening.text}<button type="button" aria-expanded={whole} onclick={() => (whole = !whole)}>{whole ? "Less" : "Read on"}</button>{/if}
              {#if story.scene.page}<a href={story.scene.page}>Change</a>
              {:else}<button type="button" onclick={() => (changing = !changing)}>{changing ? "Done" : "Change"}</button>{/if}
            </span>
          {/if}
        </h2>
        {#if story.opening.stage === "done"}
          {#if changes}<Texts parts={story.scene.parts} changing onchange={(part, text) => onchange("scene", part, text)} />
          {:else if !story.opening.text}<p class="hint">Nothing yet. You write first.</p>
          {:else}<p class={["told", "came", { whole }]}><Shown text={story.opening.text} /></p>{/if}
          {#if story.opening.madeUp}<p class="made"><b>{NAME} made up:</b> <Shown text={story.opening.madeUp} /></p>
          {:else if story.opening.madeUp === ""}<p class="hint made">{NAME} made up whatever you did not say.</p>{/if}
          <div class="notes"><Notes notes={story.scene.notes} onagree={(note) => onagree("scene", note)} onact={(note) => onact("scene", note)} /></div>
        {:else if story.writing}<p class="last"><i></i><i></i><i></i></p>
        {:else}<p class="hint">Nothing yet. {NAME} was stopped before.</p>{/if}
      </section>
      <section>
        <h2 class="part">What comes</h2>
        {#if story.events.stage === "done" && story.events.list.length}<div class="came"><Later events={story.events} onchange={(event, text) => onchange("events", event, text)} {onevents} {onlook} /></div>
        {:else}<p class="hint">{story.writing ? `${NAME} writes this last.` : "Nothing will happen by itself."}</p>{/if}
      </section>
      <section>
        <h2 class="part">How open it is <small>Only you choose this</small></h2>
        <Level titled={false} shared={false} value={story.level} people={story.pieces} onchange={onlevel} {onage} />
      </section>
    </div>
  </div>
  <div class="foot"><Foot {story} {first} {onstop} {onkeep} {onbegin} /></div>
</div>

<style>
  .page {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
    height: 100%;
  }
  .all {
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--edge) transparent;
  }
  .stage {
    position: relative;
    display: grid;
    /* A long name takes the room it needs, and nobody stands on it. */
    grid-template-rows: minmax(max-content, 1fr) auto;
    gap: 16px;
    overflow: hidden;
    min-height: 268px;
    padding: 44px 12px 10px;
    background: var(--night);
    color: #fff;
  }
  .scene {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-position: 50% 50%;
    animation: come 0.8s;
    transition: opacity 1.2s;
  }
  .dim {
    opacity: 0.25;
  }
  .stage::before {
    content: "";
    position: absolute;
    z-index: 1;
    inset: 0;
    background: linear-gradient(color-mix(in srgb, var(--night) 88%, #0000) 90px, #0000 180px, #0000 60%, color-mix(in srgb, var(--night) 85%, #0000));
  }
  .top {
    position: absolute;
    z-index: 2;
    top: 4px;
    left: 8px;
    right: 8px;
    display: flex;
    justify-content: space-between;
  }
  .top button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 44px;
    padding: 0 10px 0 8px;
    border-radius: var(--r);
    color: #fff;
    font: 600 var(--label-size) / 1.2 var(--knob-font);
  }
  .name {
    position: relative;
    z-index: 1;
    min-width: 0;
    padding: 0 4px;
    animation: come 0.8s;
  }
  h1 {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    font-size: 28px;
    overflow-wrap: anywhere;
  }
  .name p {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    margin-top: 2px;
    font-size: 14.5px;
    text-shadow: 0 0 3px var(--night), 0 0 9px var(--night);
  }
  ul {
    position: relative;
    z-index: 1;
    grid-row: 2;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }
  li button {
    position: relative;
    display: grid;
    width: 100%;
    gap: 3px;
    border-radius: var(--r-face);
    color: #fff;
  }
  .body {
    display: grid;
    place-items: center;
    overflow: hidden;
    aspect-ratio: 1 / 1.1;
    border: 2px solid #0000;
    border-radius: var(--r-face);
    background: color-mix(in srgb, var(--voice-deep) 82%, #0000);
    font: 700 34px/1 var(--head);
    transition: translate 0.35s var(--ease);
  }
  .many .body {
    aspect-ratio: 1.2;
  }
  /* The fifth would stand alone in a second row. */
  .five {
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 6px;
  }
  .five .body {
    aspect-ratio: 1 / 1.15;
  }
  .five .called {
    font-size: 13px;
  }
  .body img {
    width: 100%;
    height: 100%;
    object-position: 50% 15%;
    animation: step 0.5s var(--ease);
  }
  @keyframes step {
    from {
      opacity: 0;
      translate: 0 40%;
    }
  }
  .here .body {
    border-color: var(--lamplight);
    translate: 0 -6px;
  }
  .now .body,
  .later .body {
    border: 1.5px dashed #ffffff99;
    background: color-mix(in srgb, var(--night) 70%, #0000);
  }
  .now .body {
    animation: breathe 1.2s ease-in-out infinite alternate;
  }
  @keyframes breathe {
    to {
      opacity: 0.45;
    }
  }
  .mark {
    position: absolute;
    top: -6px;
    right: -4px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: var(--r-round);
    background: var(--mark);
    color: var(--onmark);
  }
  /* Calmer than the mark: nothing waits for it. */
  .dot {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 13px;
    height: 13px;
    border: 2px solid var(--night);
    border-radius: var(--r-round);
    background: var(--lamplight);
  }
  .called {
    overflow: hidden;
    min-height: 17.5px;
    font: 600 14px/1.25 var(--ui);
    text-align: center;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .here .called {
    color: var(--lamplight);
  }
  .side {
    padding: 12px 16px 18px;
  }
  .places {
    padding-bottom: 8px;
  }
  .one {
    display: grid;
    gap: 10px;
    padding: 1px 4px 8px 1px;
    animation: turn 0.3s var(--ease);
  }
  @keyframes turn {
    from {
      opacity: 0;
      translate: 18px 0;
    }
  }
  .head {
    display: flex;
    align-items: start;
    justify-content: space-between;
    gap: 10px;
    overflow-wrap: anywhere;
  }
  .head > :global(.button) {
    flex: none;
  }
  .head p {
    font-size: 14.5px;
    line-height: 1.3;
  }
  h2 {
    color: var(--voice);
    font-size: 21px;
  }
  h2 small {
    margin-left: 7px;
    color: var(--mut);
    font: 500 14px var(--ui);
  }
  .own {
    color: var(--ink);
  }
  .none {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    color: var(--mut);
    font-size: 14px;
  }
  section {
    margin-top: 14px;
    scroll-margin: 20px;
  }
  .part {
    color: var(--ink);
    display: flex;
    align-items: baseline;
    margin-bottom: 4px;
    font-size: 18.5px;
  }
  .acts {
    display: flex;
    gap: 16px;
    margin-left: auto;
  }
  .part :is(button, a),
  .out button {
    position: relative;
    color: var(--acc);
    font: 600 14px var(--ui);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  /* A finger needs more room than the word. */
  .part :is(button, a)::after,
  .out button::after {
    content: "";
    position: absolute;
    inset: -12px -7px;
  }
  .told {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    font: 500 16.5px/1.4 var(--told);
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .whole {
    display: block;
  }
  .made {
    margin-top: 6px;
    font-size: 14px;
    line-height: 1.35;
  }
  .notes:not(:empty) {
    margin-top: 8px;
  }
  .hint {
    color: var(--mut);
    font-size: 14px;
  }
  .out {
    display: flex;
    gap: 12px;
    padding-block: 6px;
  }
  .came {
    animation: come 0.8s;
  }
  @keyframes come {
    from {
      opacity: 0;
    }
  }
  .last {
    display: grid;
    gap: 9px;
    padding: 6px 0;
  }
  .last i {
    height: 9px;
    border-radius: 5px;
    background: var(--soft);
    animation: breathe 1.2s ease-in-out infinite alternate;
  }
  .last i:last-child {
    width: 60%;
  }
  .foot {
    padding: 10px 16px 12px;
    background: var(--panel);
    box-shadow: 0 -1px 0 var(--line);
  }
  /* Wide: the picture fills the page, and the same things stand beside it. So too on a phone
     that is held sideways, where one under the other would leave no room. */
  @media (min-width: 900px), (min-width: 560px) and (max-height: 480px) {
    .page {
      grid-template: minmax(0, 1fr) auto / minmax(0, 1fr) 440px;
    }
    .all {
      display: contents;
    }
    .stage {
      grid-area: 1 / 1 / 3 / 2;
      padding: 50px 28px 26px;
    }
    .top {
      left: 20px;
      right: 20px;
    }
    .name {
      padding: 0;
    }
    h1 {
      font-size: 42px;
    }
    ul {
      grid-template-columns: repeat(4, minmax(0, 150px));
      justify-content: center;
      gap: 14px;
    }
    .many {
      grid-template-columns: repeat(7, minmax(0, 1fr));
      gap: 9px;
    }
    .five {
      grid-template-columns: repeat(5, minmax(0, 130px));
      gap: 12px;
    }
    .many .body {
      aspect-ratio: 1 / 1.1;
    }
    .called,
    .five .called {
      min-height: 20px;
      font-size: 16px;
    }
    .side {
      grid-area: 1 / 2;
      overflow-y: auto;
      padding: 18px 22px;
      scrollbar-width: thin;
      --face-wide: 104px;
    }
    .foot {
      grid-area: 2 / 2;
      padding: 12px 22px 18px;
    }
  }
  @media (min-width: 560px) and (max-height: 480px) {
    .page {
      grid-template-columns: minmax(0, 1fr) min(440px, 55%);
    }
    .stage {
      gap: 8px;
      min-height: 0;
      padding: 44px 16px 8px;
    }
    .top {
      left: 8px;
      right: 8px;
    }
    h1 {
      font-size: 25px;
    }
    ul,
    .many {
      grid-template-columns: repeat(4, minmax(0, 92px));
      gap: 7px;
    }
    .five {
      grid-template-columns: repeat(5, minmax(0, 1fr));
    }
    .many .body {
      aspect-ratio: 1.4;
      font-size: 24px;
    }
    .five .body {
      aspect-ratio: 1 / 1.1;
    }
    .called,
    .five .called {
      min-height: 17px;
      font-size: 13px;
    }
    .side {
      padding: 10px 16px;
      --face-wide: 84px;
    }
    .foot {
      padding: 8px 16px;
    }
  }
</style>
