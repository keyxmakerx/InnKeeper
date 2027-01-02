<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { KindRef } from "../../../protocol/KindRef";
  import type { Piece } from "../../../protocol/Piece";
  import Button from "../../../ui/Button.svelte";
  import Empty from "../../../ui/Empty.svelte";
  import Fold from "../../../ui/Fold.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import NotSure from "../../../ui/NotSure.svelte";
  import OnePage, { type PageLink } from "../../../ui/OnePage.svelte";
  import PagePart from "../../../ui/PagePart.svelte";
  import PieceList, { type PieceLine } from "../../../ui/PieceList.svelte";
  import SavedNote from "../../../ui/SavedNote.svelte";
  import SettingsForm from "../../../ui/SettingsForm.svelte";
  import StoryFront from "../../../ui/StoryFront.svelte";
  import { showPicture } from "../../../ui/picture";
  import { Beyond } from "../beyond.svelte";
  import inn from "../../../ui/scenes/inn.webp";
  import UndoButton from "../../../ui/UndoButton.svelte";
  import { SCRIBE } from "../../ai/jobs";
  import { Models } from "../../ai/mine.svelte";
  import { describe } from "../../together/services";
  import { address } from "../../shell/address";
  import { opener } from "../../assistant/opener.svelte";
  import type { Inside } from "../../shell/screens";
  import { personaLine } from "../personas";
  import AskAi from "./AskAi.svelte";
  import { Assistant } from "./assistant.svelte";
  import FromCollection from "./FromCollection.svelte";
  import GoesTo from "./GoesTo.svelte";
  import ModelField from "./ModelField.svelte";
  import LoreParts from "./LoreParts.svelte";
  import NoteField from "../NoteField.svelte";
  import MainText from "./MainText.svelte";
  import NarratorPart from "./NarratorPart.svelte";
  import OpenThing from "./OpenThing.svelte";
  import { StoryPage } from "./page.svelte";
  import PageNotices from "../PageNotices.svelte";
  import HowOpen from "../HowOpen.svelte";
  import { saysAges } from "../level";
  import { askedOther } from "../../chat/asked.svelte";
  import { isPlayedWithOthers } from "../level";
  import Paint, { type Subject } from "../Paint.svelte";
  import { Pictures } from "../pictures.svelte";
  import { waitingIn } from "./scribe";
  import SituationPart from "./SituationPart.svelte";
  import WaysPart from "./WaysPart.svelte";
  import Covered from "./Covered.svelte";
  import { Surprises } from "./surprises.svelte";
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
    void showPicture(undefined);
  });

  // What was just typed goes into the store before the page can be closed.
  const hidden = () => document.visibilityState === "hidden" && void page.flush();
  const leaving = (event: BeforeUnloadEvent) => {
    if (!page.isAtRisk()) return;
    event.preventDefault();
    void page.flush();
  };

  const story = $derived(page.story);
  const surprises = new Surprises(() => page.lore);
  let query = $state("");
  let open = $state<string>();
  $effect(() => {
    // Nobody talks about what is still covered.
    opener.entry = surprises.covers(open) ? undefined : open;
    return () => (opener.entry = undefined);
  });
  let unfolded = $state<Record<string, boolean>>({});

  $effect(() => pictures.want(story?.picture ?? null));
  /** Without a picture of its own, the one that stands behind it while playing. */
  const cover = $derived(story && (story.picture ? pictures.get(story.picture) : inn));
  $effect(() => void showPicture(cover, story?.colours));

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
  const events = $derived(loreIn("events").map((piece) => surprises.row(withSwitch(piece))));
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
    [...page.cast.map(({ piece }) => piece), ...page.lore].map((piece) => ({ ...linkableOf(piece, page.kinds), name: surprises.nameOf(piece) })),
  );

  const around = $derived({
    pieces: [...page.cast.map(({ piece }) => piece), ...page.personas, ...page.lore],
    kinds: page.kinds,
    pictures,
    yours: page.personas.map(({ id }) => id),
    player: story?.playing,
    covers: (id: string) => surprises.covers(id) || beyond.covers(id),
  });
  // svelte-ignore state_referenced_locally
  const beyond = new Beyond(data, () => around.pieces);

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

  let bringing = $state(false);

  function use(id: string, enabled: boolean) {
    const piece = page.piece(id);
    if (!story || !piece) return;
    page.edit(partOf(piece), adjust(story, id, { usage: { ...usageIn(story, piece), enabled } }));
  }

  const everyone = $derived([...page.cast.map(({ piece }) => piece), ...page.personas]);

  /** What the Scribe would change but asks about first. */
  const asked = $derived(
    waitingIn(page, (id) => {
      const piece = page.piece(id);
      return piece ? surprises.nameOf(piece) : page.kinds.find((kind) => kind.id === id)?.name;
    }),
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

  // Narrator

  const style = $derived(story?.narrator.style);
  const styleName = $derived(typeof style === "object" ? "beside_cast" : (style ?? "none"));
</script>

<svelte:document onvisibilitychange={hidden} />
<svelte:window onbeforeunload={leaving} />

{#snippet back(at: string, what: string)}
  <UndoButton {at} last={page.changedAt} {what} onclick={() => page.undo()} />
{/snippet}

{#snippet unfold(line: PieceLine)}
  {const piece = $derived(page.piece(line.id))}
  {#if piece && surprises.covers(piece.id)}
    <Covered name={line.name} onlook={() => (surprises.looked = true)} onclose={() => (open = undefined)} />
  {:else if piece}
    <OpenThing
      {page}
      {assistant}
      {piece}
      {line}
      member={story?.cast.find((one) => one.piece === line.id)}
      persona={you.some((one) => one.id === line.id)}
      {linkable}
      {around}
      mindmap={address.mindmap(id, line.id)}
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
      src={cover}
      ontitle={(name) => page.edit("front", { name }, true)}
      online={(summary) => page.edit("front", { summary }, true)}
      onpicture={() => (painting = id)}
    >
      {#snippet badge()}
        {#if !page.isShared && !isPlayedWithOthers(story)}
          <HowOpen
            value={story.level}
            people={everyone}
            onchange={(level) => {
              // The box for a missing age is right here, so the story does not say it again.
              if (saysAges(level, everyone)) askedOther.add(story);
              page.edit("front", { level });
            }}
            onage={(id, age) => page.editPiece(id, `${id}/age`, { age })}
          />
        {/if}
      {/snippet}
      {#snippet undo()}{@render back("front", "the front page")}{/snippet}
      <Button look="main" href={address.play(id)}>
        {story.newest ? "Continue the story" : "Start the story"}
      </Button>
      <Button icon="share" onclick={share}>Share privately</Button>
    </StoryFront>
    <WaysPart
      openings={story.openings}
      cast={page.cast.map(({ piece }) => piece)}
      persona={page.personas.find(({ id }) => id === story.playing)}
      seed={story.seed}
      stage={() => story.cast.flatMap(({ piece, place }) => (place === "stage" ? [piece] : []))}
      onchange={(openings, typing) => page.edit("ways", { openings }, typing)}
      {back}
    />

    <PagePart id="you" title="You" count={you.length}>
      {@render list("You", you)}
    </PagePart>
    <PagePart id="people" title="People" count={people.length}>
      {#snippet action()}
        {@render back("people", "the people")}
        <Button small icon="add" onclick={() => (open = page.addPerson("New person"))}>
          New character
        </Button>
        <Button small onclick={() => (bringing = true)}>From your collection</Button>
        {#if people.length}<Button small icon="branch" href={address.mindmap(story.id)}>Mind map</Button>{/if}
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
      <SituationPart
        sections={story.sections}
        {assistant}
        now={() => page.story}
        onchange={(sections, at, typing) => page.edit(at, { sections }, typing)}
        {back}
      />
    </PagePart>
    <LoreParts
      {data}
      {page}
      what="story"
      {world}
      {events}
      {rules}
      {list}
      {back}
      {surprises}
      onadd={add}
      onperson={(name, kind) => (open = page.addPerson(name, kind))}
    >
      {#snippet first()}<Button small icon="place" href={address.map(id, "write")}>Map</Button>{/snippet}
    </LoreParts>
    <PagePart id="narrator" title="Narrator">
      {#snippet action()}{@render back("narrator", "the narrator")}{/snippet}
      <NarratorPart
        narrator={story.narrator}
        onchange={(narrator, typing) => page.edit("narrator", { narrator }, typing)}
      >
        <ModelField
          {page}
          {models}
          label="The narrator writes with"
          voice="narrator"
          value={story.narrator_voice.model}
          onchange={(model) =>
            page.edit("narrator", { narrator_voice: { ...story.narrator_voice, model } })}
        />
      </NarratorPart>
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
        <NoteField
          value={story.note}
          hint="Every AI in the scene reads this, just before the newest messages."
          onchange={(note) => page.edit("writes", { note }, true)}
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
    <FromCollection
      {data}
      what="character"
      have={story.cast.map(({ piece }) => piece)}
      onclose={() => (bringing = false)}
      onpick={(ids) => page.bringIn("character", ids)}
    />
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
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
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
</style>
