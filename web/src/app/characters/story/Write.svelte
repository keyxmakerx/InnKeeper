<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { newPiece, textLengths } from "../../../engine";
  import type { Kind } from "../../../protocol/Kind";
  import type { KindRef } from "../../../protocol/KindRef";
  import type { NarratorTurn } from "../../../protocol/NarratorTurn";
  import type { Piece } from "../../../protocol/Piece";
  import type { SceneOpening } from "../../../protocol/SceneOpening";
  import Button from "../../../ui/Button.svelte";
  import Empty from "../../../ui/Empty.svelte";
  import Fold from "../../../ui/Fold.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import NotSure from "../../../ui/NotSure.svelte";
  import OnePage, { type PageLink } from "../../../ui/OnePage.svelte";
  import OptionCards from "../../../ui/OptionCards.svelte";
  import PagePart from "../../../ui/PagePart.svelte";
  import PieceList, { type PieceLine } from "../../../ui/PieceList.svelte";
  import SavedNote from "../../../ui/SavedNote.svelte";
  import SectionEditor from "../../../ui/SectionEditor.svelte";
  import Segments from "../../../ui/Segments.svelte";
  import Select from "../../../ui/Select.svelte";
  import SettingsForm from "../../../ui/SettingsForm.svelte";
  import StoryFront from "../../../ui/StoryFront.svelte";
  import TextArea from "../../../ui/TextArea.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import UndoButton from "../../../ui/UndoButton.svelte";
  import WaysIn from "../../../ui/WaysIn.svelte";
  import { SCRIBE } from "../../ai/jobs";
  import { Models } from "../../ai/mine.svelte";
  import { describe } from "../../together/services";
  import { address } from "../../shell/address";
  import { opener } from "../../assistant/opener.svelte";
  import type { Inside } from "../../shell/screens";
  import KindChooser from "../kinds/KindChooser.svelte";
  import KindForm from "../kinds/KindForm.svelte";
  import { sortOf } from "../kinds/values";
  import { openingText } from "../../chat/begin";
  import { personaLine, shortened } from "../personas";
  import AskAi from "./AskAi.svelte";
  import { Assistant } from "./assistant.svelte";
  import FromCollection from "./FromCollection.svelte";
  import GoesTo from "./GoesTo.svelte";
  import ModelField from "./ModelField.svelte";
  import HowLong from "../HowLong.svelte";
  import { lengthOf } from "../lengths";
  import MainText from "./MainText.svelte";
  import OpenThing from "./OpenThing.svelte";
  import { StoryPage } from "./page.svelte";
  import PageNotices from "../PageNotices.svelte";
  import Paint, { type Subject } from "../Paint.svelte";
  import { Pictures } from "../pictures.svelte";
  import { waitingIn } from "./scribe";
  import { inherited, rows, settingsOf, toSettings } from "./settings";
  import {
    adjust,
    importanceIn,
    isPerson,
    linkableOf,
    partOf,
    peopleIn,
    placeOf,
    rowOf,
    toSections,
    usageIn,
  } from "./values";

  let { data, story: id, piece: wanted }: Inside & { story: string; piece?: string } = $props();

  // The shell makes a new screen for another story.
  // svelte-ignore state_referenced_locally
  const pictures = new Pictures(data);
  // svelte-ignore state_referenced_locally
  const models = new Models(data);
  // svelte-ignore state_referenced_locally
  const page = new StoryPage(data, id, (service) => describe(models, service));
  const assistant = new Assistant(page, models);
  onDestroy(() => {
    assistant.close();
    models.close();
  });
  // svelte-ignore state_referenced_locally
  let problem = $state.raw(data.problem);

  onMount(() => {
    void page.open().then(() => {
      if (wanted && page.piece(wanted)) visit(wanted);
    });
    return data.subscribe(() => (problem = data.problem));
  });
  onDestroy(() => {
    page.close();
    pictures.close();
  });

  // What was just typed goes into the store before the page can be closed.
  const hidden = () => document.visibilityState === "hidden" && void page.flush();
  const leaving = (event: BeforeUnloadEvent) => {
    if (!page.isAtRisk()) return;
    event.preventDefault();
    void page.flush();
  };

  const story = $derived(page.story);
  let query = $state("");
  let open = $state<string>();
  $effect(() => {
    opener.entry = open;
    return () => (opener.entry = undefined);
  });
  let way = $state<string>();
  let unfolded = $state<Record<string, boolean>>({});

  $effect(() => pictures.want(story?.picture ?? null));

  // Rows

  const lineOf = (piece: Piece): PieceLine => ({
    ...rowOf(piece, page.kinds, pictures.get(piece.picture)),
    importance: story ? importanceIn(story, piece) : piece.importance,
  });
  const withSwitch = (piece: Piece): PieceLine => ({
    ...lineOf(piece),
    on: story && usageIn(story, piece).enabled,
  });
  const loreIn = (part: "world" | "events" | "rules") =>
    page.lore.filter((piece) => partOf(piece) === part);

  /** Whoever the user plays stands under "You", also once they are in the scene. */
  const characters = $derived(
    page.cast.filter(({ piece }) => !page.personas.some(({ id }) => id === piece.id)),
  );
  const people = $derived(
    characters.map(({ member, piece }) => ({
      line: lineOf(piece),
      folded: story && placeOf(member, story),
    })),
  );
  const onStage = $derived(people.flatMap(({ line, folded }) => (folded ? [] : [line])));
  const folds = $derived(
    [...new Set(people.flatMap(({ folded }) => folded ?? []))].map(
      (name) =>
        [name, people.flatMap(({ line, folded }) => (folded === name ? [line] : []))] as const,
    ),
  );
  const world = $derived(loreIn("world").map(withSwitch));
  const events = $derived(loreIn("events").map(withSwitch));
  const rules = $derived(loreIn("rules").map(withSwitch));
  const you = $derived(
    page.personas.map((piece) => ({ ...lineOf(piece), line: piece.summary || personaLine(piece) })),
  );
  const all = $derived([...people.map(({ line }) => line), ...you, ...world, ...events, ...rules]);

  const parts = $derived<PageLink[]>([
    { id: "front", label: "Front page", icon: "door" },
    { id: "you", label: "You", icon: "person", count: you.length },
    { id: "people", label: "People", icon: "people", count: people.length },
    { id: "situation", label: "Situation", icon: "scroll" },
    { id: "world", label: "World", icon: "browse", count: world.length },
    { id: "events", label: "Events", icon: "bell", count: events.length },
    { id: "rules", label: "Rules", icon: "rule", count: rules.length },
    { id: "narrator", label: "Narrator", icon: "quill" },
    { id: "writes", label: "How it writes", icon: "settings" },
  ]);

  const MOST = 60;
  const results = $derived.by(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((one) => {
      const text = `${one.name} ${one.line ?? ""} ${one.kind?.label ?? ""}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  });

  const linkable = $derived(
    [...page.cast.map(({ piece }) => piece), ...page.lore].map((piece) => linkableOf(piece, page.kinds)),
  );

  function visit(id: string | undefined) {
    const folded = people.find(({ line }) => line.id === id)?.folded;
    if (folded) unfolded[folded] = true;
    open = id;
  }

  function add(part: "world" | "events" | "rules", kind: KindRef, name: string) {
    open = page.addLore(part, kind, name);
  }

  /** What was just typed goes along too. */
  async function share() {
    await page.flush();
    location.hash = address.share("story", id);
  }

  /** What is looked for in the collection. */
  let bringing = $state<"character" | "lorebook">();

  let choosing = $state(false);
  let making = $state(false);

  function addOwn({ id, name, starts_with }: Kind) {
    const [kind, title] = [{ own: id }, `New ${name}`];
    const sort = sortOf(starts_with);
    if (sort === "speaks") open = page.addPerson(title, kind);
    else add(sort === "happens" ? "events" : "world", kind, title);
  }

  function use(id: string, enabled: boolean) {
    const piece = page.piece(id);
    if (!story || !piece) return;
    page.edit(partOf(piece), adjust(story, id, { usage: { ...usageIn(story, piece), enabled } }));
  }

  /** What the Scribe would change but asks about first. */
  const asked = $derived(
    waitingIn(page, (id) => page.piece(id)?.name ?? page.kinds.find((kind) => kind.id === id)?.name),
  );
  let unanswered = $state(false);
  async function answer(changes: string[], yes: boolean) {
    unanswered = false;
    try {
      for (const change of changes) await page.answer(change, yes);
    } catch {
      unanswered = true;
    }
  }

  // Pictures

  /** Whose picture is being chosen: the story itself, or a piece. */
  let painting = $state<string>();

  const everybody = $derived(
    peopleIn([...page.cast.map(({ piece }) => piece), ...page.personas, ...page.lore], page.kinds),
  );

  function subjectOf(of: string): Subject {
    const piece = page.piece(of);
    if (!piece) {
      return {
        title: "A picture for the story",
        shape: "wide",
        now: pictures.get(page.story?.picture ?? null),
        describe: (signal) => assistant.describe(undefined, everybody, signal),
        people: everybody,
      };
    }
    const person = piece.voice !== null || isPerson(piece, page.kinds);
    return {
      title: `A picture for ${piece.name || "this"}`,
      shape: person ? "arch" : "wide",
      now: pictures.get(piece.picture),
      describe: (signal) => assistant.describe(of, everybody, signal),
      people: everybody,
    };
  }

  async function keep(of: string, picture: Uint8Array) {
    await page.savePicture(of, picture);
    pictures.want((of === id ? page.story : page.piece(of))?.picture ?? null);
  }

  // Ways in

  /** With the names in place, as the story will begin. */
  const ways = $derived.by(() => {
    const played = page.personas.find(({ id }) => id === story?.playing);
    const cast = page.cast.map(({ piece }) => piece);
    return (story?.openings ?? []).map((one) => ({
      id: one.id,
      name: one.title,
      line: shortened(openingText(story!, one, played, cast).text, 90),
    }));
  });

  function setWay(id: string, part: Partial<SceneOpening>, typing = false) {
    const openings = story!.openings.map((one) => (one.id === id ? { ...one, ...part } : one));
    page.edit("ways", { openings }, typing);
  }

  function addWay() {
    const opening: SceneOpening = {
      id: crypto.randomUUID(),
      title: "",
      text: "",
      speaker: null,
      stage: story!.cast.flatMap(({ piece, place }) => (place === "stage" ? [piece] : [])),
      stamp: null,
    };
    page.edit("ways", { openings: [...story!.openings, opening] });
    way = opening.id;
  }

  // Narrator

  const style = $derived(story?.narrator.style);
  const styleName = $derived(typeof style === "object" ? "beside_cast" : (style ?? "none"));
  const speaks = $derived(typeof style === "object" ? style.beside_cast.speaks : "when_needed");

  /** The ways into a story are as long as those of a character. */
  const wayLengths = $derived.by(() => {
    const piece = newPiece({ built_in: "person" }, []);
    const openings = (story?.openings ?? []).map(({ id, title, text, stamp }) => {
      return { id, title, text, stamp, group: false };
    });
    const voice = { ...piece.voice!, openings };
    return textLengths({ ...piece, voice });
  });

  function setStyle(name: "none" | "beside_cast" | "voices_everyone", speaks: NarratorTurn) {
    const style = name === "beside_cast" ? { beside_cast: { speaks } } : name;
    page.edit("narrator", { narrator: { ...story!.narrator, style } });
  }
</script>

<svelte:document onvisibilitychange={hidden} />
<svelte:window onbeforeunload={leaving} />

{#snippet back(at: string, what: string)}
  <UndoButton {at} last={page.changedAt} {what} onclick={() => page.undo()} />
{/snippet}

{#snippet unfold(line: PieceLine)}
  {const piece = $derived(page.piece(line.id))}
  {#if piece}
    <OpenThing
      {page}
      {assistant}
      {piece}
      {line}
      member={story?.cast.find((one) => one.piece === line.id)}
      persona={you.some((one) => one.id === line.id)}
      {linkable}
      onpicture={(id) => (painting = id)}
      onvisit={visit}
      onopen={visit}
    />
  {/if}
{/snippet}

{#snippet list(label: string, items: readonly PieceLine[])}
  <PieceList
    {label}
    {items}
    bind:open
    onnear={(id) => pictures.want(page.piece(id)?.picture ?? null)}
    onswitch={use}
    opened={unfold}
  />
{/snippet}

{#if page.state === "opening"}
  <p class="unseen" role="status">Opening the story…</p>
{:else if page.state === "open" && story}
  <OnePage
    title={story.name || "A story with no name"}
    {parts}
    bind:query
    back={{ label: "Your stories", href: address.start }}
  >
    {#snippet action()}<Button look="main" href={address.play(id)}>Play</Button>{/snippet}
    {#snippet note()}<SavedNote waiting={page.waiting()} />{/snippet}
    {#snippet found()}
      <h2 class="results" role="status">{results.length.toLocaleString()} found on this page</h2>
      {@render list("Found", results.slice(0, MOST))}
      {#if results.length > MOST}
        <p class="mut">Showing the first {MOST}. Type more to narrow it.</p>
      {/if}
    {/snippet}

    <PageNotices {data} {page} {problem} {id} what="story" />
    <NotSure items={asked} onanswer={(change, yes) => answer([change], yes)} onleave={() => answer(asked.map(({ id }) => id), false)} />
    {#if unanswered}<Notice look="problem">That did not work. Nothing has changed. Try again in a moment.</Notice>{/if}

    <StoryFront
      title={story.name}
      line={story.summary}
      src={pictures.get(story.picture)}
      ontitle={(name) => page.edit("front", { name }, true)}
      online={(summary) => page.edit("front", { summary }, true)}
      onpicture={() => (painting = id)}
    >
      {#snippet undo()}{@render back("front", "the front page")}{/snippet}
      <Button look="main" href={address.play(id)}>
        {story.newest ? "Continue the story" : "Start the story"}
      </Button>
      <Button icon="share" onclick={share}>Share privately</Button>
    </StoryFront>
    <WaysIn {ways} bind:open={way} onadd={addWay}>
      {#snippet opened(line)}
        {const one = $derived(story.openings.find((opening) => opening.id === line.id))}
        {#if one}
          <div class="way">
            <TextField
              label="Name"
              bind:value={() => one.title, (title) => setWay(one.id, { title }, true)}
            />
            <Select
              label="Who says it"
              options={[
                { value: "", label: "The narrator" },
                ...page.cast.map(({ piece }) => ({ value: piece.id, label: piece.name })),
              ]}
              bind:value={
                () => one.speaker ?? "", (speaker) => setWay(one.id, { speaker: speaker || null })
              }
            />
            <TextArea
              label="How it begins"
              bind:value={() => one.text, (text) => setWay(one.id, { text }, true)}
            />
            <HowLong length={lengthOf(wayLengths, one.id)} />
            <div class="row">
              <Button look="main" onclick={() => (way = undefined)}>Done</Button>
              <Button
                onclick={() => {
                  way = undefined;
                  page.edit("ways", { openings: story.openings.filter(({ id }) => id !== one.id) });
                }}>Remove</Button
              >
              {@render back("ways", "this way in")}
            </div>
          </div>
        {/if}
      {/snippet}
    </WaysIn>
    {#if !way}{@render back("ways", "the ways in")}{/if}

    <PagePart id="you" title="You" count={you.length}>
      {@render list("You", you)}
    </PagePart>
    <PagePart id="people" title="People" count={people.length}>
      {#snippet action()}
        {@render back("people", "the people")}
        <Button small icon="add" onclick={() => (open = page.addPerson("New person"))}>
          New character
        </Button>
        <Button small onclick={() => (bringing = "character")}>From your collection</Button>
      {/snippet}
      {#if people.length === 0}
        <Empty
          icon="people"
          title="Nobody is in it yet."
          line={styleName === "none"
            ? "Somebody has to answer you: add a character, or choose a narrator further down."
            : "Until you add a character, only the narrator answers you."}
        />
      {:else}
        <h3 class="now">In the scene now</h3>
        {@render list("In the scene now", onStage)}
      {/if}
      {#each folds as [name, inside] (name)}
        <Fold
          title={name}
          count={inside.length}
          faces={inside}
          bind:open={() => unfolded[name] ?? false, (on) => (unfolded[name] = on)}
        >
          {@render list(name, inside)}
        </Fold>
      {/each}
    </PagePart>
    <PagePart id="situation" title="Situation">
      <p class="mut first">What is going on when the story begins.</p>
      <SectionEditor
        sections={story.sections}
        adjust={assistant.adjust(
          () => page.story && { name: page.story.name, line: null, spoiler: false, sections: page.story.sections },
        )}
        readers={["everyone", "narrator", "nobody"]}
        start="everyone"
        onchange={(sections, at, typing) =>
          page.edit(`situation/${at}`, { sections: toSections(sections, story.sections) }, typing)}
      >
        {#snippet asks()}<GoesTo {assistant} />{/snippet}
        {#snippet undo(at, name)}{@render back(`situation/${at}`, name)}{/snippet}
      </SectionEditor>
    </PagePart>
    <PagePart id="world" title="World" count={world.length}>
      {#snippet action()}
        {@render back("world", "the world")}
        <Button small icon="place" href={address.map(id, "write")}>Map</Button>
        <Button small icon="add" onclick={() => add("world", { built_in: "place" }, "New place")}>
          New place
        </Button>
        <Button small icon="add" onclick={() => (choosing = true)}>
          Something else
        </Button>
        <Button small icon="book" onclick={() => (bringing = "lorebook")}>Add a lorebook</Button>
      {/snippet}
      {@render list("World", world)}
      {#if page.books.length}
        <h3 class="now" id="{id}-books">Lorebooks in this story</h3>
        <ul class="books" aria-labelledby="{id}-books">
          {#each page.books as { book, pieces, own, by } (book.id)}
            <li>
              <span>
                <b>{book.name || "No name"}</b>
                <span class="mut">
                  {pieces === 1 ? "1 entry of lore" : `${pieces} entries of lore`}{by ? `, comes with ${by.name}` : ""}
                </span>
              </span>
              {#if own}
                <Button
                  small
                  aria-label="Take out: {book.name || 'the lorebook'}"
                  onclick={() => page.takeBookOut(book.id)}>Take out</Button
                >
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </PagePart>
    <PagePart id="events" title="Events" count={events.length}>
      {#snippet action()}
        {@render back("events", "the events")}
        <Button small icon="add" onclick={() => add("events", { built_in: "event" }, "New event")}>
          New event
        </Button>
      {/snippet}
      {@render list("Events", events)}
    </PagePart>
    <PagePart id="rules" title="Rules" count={rules.length}>
      {#snippet action()}
        {@render back("rules", "the rules")}
        <Button small icon="add" onclick={() => add("rules", { built_in: "rule" }, "New rule")}>
          New rule
        </Button>
      {/snippet}
      {@render list("Rules", rules)}
    </PagePart>
    <PagePart id="narrator" title="Narrator">
      {#snippet action()}{@render back("narrator", "the narrator")}{/snippet}
      <OptionCards
        label="Who tells the story"
        options={[
          {
            value: "beside_cast",
            label: "A narrator beside the cast",
            about: "Describes the world. Each character speaks for themselves.",
          },
          {
            value: "voices_everyone",
            label: "The narrator plays everyone",
            about: "One model writes the whole scene. Cheaper with a large cast.",
          },
          { value: "none", label: "No narrator", about: "Only the characters speak." },
        ]}
        bind:value={() => styleName, (name) => setStyle(name, speaks)}
      />
      {#if styleName === "beside_cast"}
        <div class="row steps">
          <h3>Speaks</h3>
          <Segments
            label="When the narrator speaks"
            options={[
              { value: "when_needed", label: "When needed" },
              { value: "first_each_round", label: "First" },
              { value: "last_each_round", label: "Last" },
              { value: "when_asked", label: "When asked" },
            ]}
            bind:value={() => speaks, (speaks) => setStyle("beside_cast", speaks)}
          />
        </div>
      {/if}
      {#if styleName !== "none"}
        <div class="steps">
          <ModelField
            {page}
            {models}
            label="The narrator writes with"
            voice="narrator"
            value={story.narrator_voice.model}
            onchange={(model) =>
              page.edit("narrator", { narrator_voice: { ...story.narrator_voice, model } })}
          />
          <TextArea
            label="How the narrator tells it"
            hint="Added to InnKeeper's own instructions. Only the narrator reads it."
            bind:value={
              () => story.narrator.instructions,
              (instructions) =>
                page.edit("narrator", { narrator: { ...story.narrator, instructions } }, true)
            }
          />
        </div>
      {/if}
    </PagePart>
    <PagePart id="writes" title="How it writes">
      {#snippet action()}{@render back("writes", "how it writes")}{/snippet}
      <div class="writes">
        <ModelField
          {page}
          {models}
          label="AI model of this story"
          about="For everyone who has none of their own."
          value={story.voice.model}
          onchange={(model) => page.edit("writes", { voice: { ...story.voice, model } })}
        />
        <SettingsForm
          {rows}
          {inherited}
          bind:values={
            () => settingsOf(story), (values) => page.edit("writes", toSettings(values, story))
          }
        />
        <MainText
          value={story.instructions}
          style={story.narrator.style}
          shared={story.personas.some(({ kind }) => kind === "player")}
          onchange={(instructions, typing) => page.edit("writes", { instructions }, typing)}
        />
        <TextArea
          label="Author's note"
          hint="Every AI in the scene reads this, just before the newest messages."
          bind:value={
            () => story.note?.text ?? "",
            (text) =>
              page.edit("writes", { note: text ? { below: 4, ...story.note, text } : null }, true)
          }
        />
        <ModelField
          {page}
          {models}
          label="Answers outside of the story"
          about="When you ask something out of character."
          voice="outside"
          value={story.outside_voice.model}
          onchange={(model) => page.edit("writes", { outside_voice: { ...story.outside_voice, model } })}
        />
        <ModelField
          {page}
          {models}
          label={SCRIBE}
          job="background"
          about="Writes memories and keeps the Ledger. A small and cheap one is often enough."
          voice="narrator"
          value={story.background_model}
          onchange={(background_model) => page.edit("writes", { background_model })}
        />
      </div>
    </PagePart>
  </OnePage>
  {#if painting}
    <Paint
      subject={subjectOf(painting)}
      {models}
      readers={page.readers}
      isShared={page.isShared}
      onlook={() => page.lookAgain()}
      inStory
      onallow={(service) => page.allow(service)}
      onkeep={(picture) => keep(painting!, picture)}
      onclose={() => (painting = undefined)}
    >
      {#snippet writes()}<GoesTo {assistant} />{/snippet}
    </Paint>
  {/if}
  <AskAi {assistant} {page} />
  {#if bringing}
    {const what = $derived(bringing)}
    <FromCollection
      {data}
      {what}
      have={what === "character" ? story.cast.map(({ piece }) => piece) : story.books}
      onclose={() => (bringing = undefined)}
      onpick={(ids) => page.bringIn(what, ids)}
    />
  {/if}
  {#if choosing}
    <KindChooser
      kinds={page.kinds}
      onclose={() => (choosing = false)}
      onpick={(kind, name) => add("world", { built_in: kind }, name)}
      onown={addOwn}
      onnew={() => (making = true)}
    />
  {/if}
  {#if making}
    <KindForm kinds={page.own} onclose={() => (making = false)} onmade={addOwn} />
  {/if}
{:else if page.state !== "closed"}
  <div class="nothing">
    <h1>
      {#if page.state === "gone"}This story is gone
      {:else if page.state === "absent"}This story is not on this device yet
      {:else}This story does not open{/if}
    </h1>
    <p>
      {#if page.state === "gone"}It was deleted, or the link is from another account.
      {:else if page.state === "absent"}
        The server does not answer. The story opens here by itself once it arrives.
      {:else if page.state === "newer"}
        A newer InnKeeper wrote it. Load this page again to get the new version.
      {:else}What the server sent could not be opened. It may have been changed or damaged.{/if}
    </p>
    <div class="row">
      {#if page.state === "newer"}
        <Button look="main" onclick={() => location.reload()}>Load again</Button>
      {/if}
      <Button href={address.start}>Your stories</Button>
    </div>
  </div>
{/if}

<style>
  .now {
    margin-bottom: 2px;
    color: var(--mut);
    font-size: 14px;
    font-weight: 600;
  }
  .results {
    padding: 26px 0 10px;
  }
  .mut {
    margin-top: 14px;
    color: var(--mut);
  }
  .first {
    margin: 0 0 12px;
  }
  .way {
    display: grid;
    gap: 16px;
    max-width: 620px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
  }
  .steps:not(.row) {
    display: grid;
    gap: 18px;
  }
  .steps {
    margin-top: 18px;
    max-width: 620px;
  }
  .writes {
    display: grid;
    gap: 22px;
    max-width: 560px;
  }
  .nothing {
    display: grid;
    gap: 16px;
    max-width: 620px;
    padding: 34px;
  }
  .books {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .books li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 8px 0;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
    overflow-wrap: anywhere;
  }
  .books li > span {
    display: grid;
    min-width: 0;
  }
</style>
