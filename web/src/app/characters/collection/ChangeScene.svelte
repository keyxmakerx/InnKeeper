<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { KindRef } from "../../../protocol/KindRef";
  import type { Piece } from "../../../protocol/Piece";
  import Button from "../../../ui/Button.svelte";
  import "../../../ui/control.css";
  import Empty from "../../../ui/Empty.svelte";
  import Field from "../../../ui/Field.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import PagePart from "../../../ui/PagePart.svelte";
  import PieceList, { type PieceLine } from "../../../ui/PieceList.svelte";
  import SavedNote from "../../../ui/SavedNote.svelte";
  import SettingsForm from "../../../ui/SettingsForm.svelte";
  import SideBlock from "../../../ui/SideBlock.svelte";
  import StoryFront from "../../../ui/StoryFront.svelte";
  import { showPicture } from "../../../ui/picture";
  import inn from "../../../ui/scenes/inn.webp";
  import UndoButton from "../../../ui/UndoButton.svelte";
  import WordsField from "../../../ui/WordsField.svelte";
  import { Models } from "../../ai/mine.svelte";
  import { opener } from "../../assistant/opener.svelte";
  import { address } from "../../shell/address";
  import { type Inside, screens } from "../../shell/screens";
  import PageNotices from "../PageNotices.svelte";
  import HowOpen from "../HowOpen.svelte";
  import NoteField from "../NoteField.svelte";
  import Paint, { type Subject } from "../Paint.svelte";
  import { Pictures } from "../pictures.svelte";
  import { ScenePage } from "../scene.svelte";
  import AskAi from "../story/AskAi.svelte";
  import { Assistant } from "../story/assistant.svelte";
  import FromCollection from "../story/FromCollection.svelte";
  import LoreParts from "../story/LoreParts.svelte";
  import NarratorPart from "../story/NarratorPart.svelte";
  import OpenThing from "../story/OpenThing.svelte";
  import { inherited, toTurns, turnRows, turnsShown } from "../story/settings";
  import SituationPart from "../story/SituationPart.svelte";
  import { isPerson, linkableOf, partOf, peopleIn, rowOf } from "../story/values";
  import WaysPart from "../story/WaysPart.svelte";
  import Covered from "../story/Covered.svelte";
  import { Beyond } from "../beyond.svelte";
  import { Surprises } from "../story/surprises.svelte";
  import { Shelf } from "./shelf.svelte";

  let { data, thing: id }: Inside & { thing: string } = $props();

  // The shell makes a new screen for another thing.
  // svelte-ignore state_referenced_locally
  const page = new ScenePage(data, id);
  /** Everybody of the user's own, whom no description of a picture may name. */
  // svelte-ignore state_referenced_locally
  const shelf = new Shelf(data);
  let shelved: Promise<void> | undefined;
  // svelte-ignore state_referenced_locally
  const pictures = new Pictures(data);
  // svelte-ignore state_referenced_locally
  const models = new Models(data);
  const assistant = new Assistant(page, models);
  // svelte-ignore state_referenced_locally
  let problem = $state.raw(data.problem);

  onMount(() => {
    void page.open();
    shelved = shelf.open();
    return data.subscribe(() => (problem = data.problem));
  });
  const stand = (id: string) => void page.standAs(true, id).catch(() => (page.failed = true));

  onDestroy(() => {
    assistant.close();
    models.close();
    page.close();
    shelf.close();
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

  const scene = $derived(page.scene);
  $effect(() => pictures.want(scene?.picture ?? null));
  /** Without a picture of its own, the one that stands behind it while playing. */
  const cover = $derived(scene && (scene.picture ? pictures.get(scene.picture) : inn));
  $effect(() => void showPicture(cover));

  /** The one that is unfolded, on the whole page. */
  let open = $state<string>();
  const surprises = new Surprises(() => page.lore);
  $effect(() => {
    // Nobody talks about what is still covered.
    opener.entry = surprises.covers(open) ? undefined : open;
    return () => (opener.entry = undefined);
  });

  const lineOf = (piece: Piece): PieceLine => rowOf(piece, page.kinds, pictures.get(piece.picture));
  const people = $derived(
    page.cast.map(({ member, piece }) => {
      const line = lineOf(piece);
      return { ...line, importance: member.importance ?? line.importance };
    }),
  );
  const loreIn = (part: "world" | "events" | "rules") =>
    page.lore
      .filter((piece) => partOf(piece) === part)
      .map((piece) => ({ ...lineOf(piece), on: piece.usage.enabled }));
  const world = $derived(loreIn("world"));
  const events = $derived(loreIn("events").map((line) => surprises.row(line)));
  const rules = $derived(loreIn("rules"));

  const linkable = $derived(
    [...page.cast.map(({ piece }) => piece), ...page.lore].map((piece) => ({ ...linkableOf(piece, page.kinds), name: surprises.nameOf(piece) })),
  );

  /** Those of the scene first, and whomever the person plays. */
  const around = $derived({
    pieces: [...page.cast.map(({ piece }) => piece), ...page.lore, ...shelf.personas],
    kinds: page.kinds,
    pictures,
    yours: shelf.personas.map(({ id }) => id),
    covers: (id: string) => surprises.covers(id) || beyond.covers(id),
  });
  // svelte-ignore state_referenced_locally
  const beyond = new Beyond(data, () => around.pieces);

  const groupOf = (group: string | null) => scene?.groups.find((one) => one.id === group)?.name ?? "";

  function add(part: "world" | "events" | "rules", kind: KindRef, name: string) {
    open = page.addLore(part, kind, name);
  }

  function use(id: string, enabled: boolean) {
    const piece = page.piece(id);
    if (piece) page.editPiece(id, partOf(piece), { usage: { ...piece.usage, enabled } });
  }

  let bringing = $state(false);

  /** What was just typed goes along too. */
  async function begin() {
    await page.flush();
    location.hash = address.begin(id);
  }

  // Pictures

  /** Whose picture is being chosen: the scene itself, or a piece. */
  let painting = $state<string>();
  const everybody = $derived(
    peopleIn([...shelf.characters, ...shelf.personas, ...shelf.lore], page.kinds),
  );

  function subjectOf(of: string): Subject {
    const piece = page.piece(of);
    if (!piece) {
      const now = pictures.get(page.scene?.picture ?? null);
      return { title: "A picture for the scene", shape: "wide", now, people: everybody };
    }
    const person = piece.voice !== null || isPerson(piece, page.kinds);
    return {
      title: `A picture for ${piece.name || "this"}`,
      shape: person ? "arch" : "wide",
      now: pictures.get(piece.picture),
      describe: async (signal) => {
        // Before that it is not known who has to stay out of it.
        await shelved;
        return assistant.describe(of, everybody, signal);
      },
      people: everybody,
    };
  }

  async function keep(of: string, picture: Uint8Array) {
    await page.savePicture(of, picture);
    pictures.want((of === id ? page.scene : page.piece(of))?.picture ?? null);
  }
</script>

<svelte:document onvisibilitychange={hidden} />
<svelte:window onbeforeunload={leaving} />

{#snippet back(at: string, what: string)}
  <UndoButton {at} last={page.changedAt} {what} onclick={() => page.undo()} />
{/snippet}

{#snippet unfold(line: PieceLine)}
  {const piece = $derived(page.piece(line.id))}
  {const member = $derived(scene?.cast.find((one) => one.piece === line.id))}
  {#if piece && surprises.covers(piece.id)}
    <Covered name={line.name} onlook={() => (surprises.looked = true)} onclose={() => (open = undefined)} />
  {:else if piece}
    <OpenThing
      {page}
      {assistant}
      {piece}
      {line}
      {linkable}
      {around}
      mindmap={address.mindmap(id, piece.id)}
      importance={member && {
        value: member.importance ?? piece.importance,
        set: (importance) => page.editMember(piece.id, "importance", { importance }),
      }}
      onpicture={(id) => (painting = id)}
      onvisit={(id) => (open = id)}
      onopen={(id) => (open = id)}
    >
      {#snippet more()}
        {#if member}
          <SideBlock title="Group">
            {#snippet undo()}{@render back(`${piece.id}/group`, "the group")}{/snippet}
            <Field label="Group" unseen hint="In a story, whoever is not there is folded away under this name.">
              {#snippet control(links)}
                <input
                  {...links}
                  class="control"
                  autocomplete="off"
                  maxlength="200"
                  value={groupOf(member.group)}
                  onchange={(event) => page.putInGroup(piece.id, event.currentTarget.value)}
                />
              {/snippet}
            </Field>
          </SideBlock>
          <SideBlock title="In this scene">
            <Button
              small
              onclick={() => {
                open = undefined;
                page.takeOut(piece.id);
              }}>Take out of this scene</Button
            >
            {#if page.isForStory(piece.id)}
              <Button small icon="pin" onclick={() => stand(piece.id)}>Keep in Yours</Button>
              <p class="note">They were made for a story or a scene, and stand in Yours under “In your stories”.</p>
            {:else}
              <p class="note">They stay among your templates.</p>
            {/if}
          </SideBlock>
        {/if}
      {/snippet}
    </OpenThing>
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
  <p class="unseen" role="status">Opening the scene…</p>
{:else if page.state === "open" && scene}
  <div class="page">
    <div class="top">
      <a href={address.collection}><Icon name="back" size={16} />Yours</a>
      <SavedNote waiting={page.waiting()} />
    </div>
    <h1 class="unseen">{scene.name || "A scene with no name"}</h1>
    <PageNotices {data} {page} {problem} {id} what="scene" />
    <div class="first">
      <StoryFront
        title={scene.name}
        line={scene.summary}
        src={cover}
        ontitle={(name) => page.edit("front", { name }, true)}
        online={(summary) => page.edit("front", { summary }, true)}
        onpicture={() => (painting = id)}
      >
        {#snippet badge()}
          <HowOpen
            value={scene.level}
            people={page.cast.map(({ piece }) => piece)}
            onchange={(level) => page.edit("front", { level })}
            onage={(id, age) => page.editPiece(id, `${id}/age`, { age })}
          />
        {/snippet}
        {#snippet undo()}{@render back("front", "the front page")}{/snippet}
        {#if screens.begin}<Button look="main" icon="play" onclick={begin}>Begin a story</Button>{/if}
      </StoryFront>
    </div>
    <p class="note">
      Stories begin from this scene. What you change here counts for the next one, and those that have
      begun stay as they are.
    </p>
    <WaysPart
      openings={scene.openings}
      cast={page.cast.map(({ piece }) => piece)}
      seed={0}
      stage={() => scene.cast.slice(0, 4).map(({ piece }) => piece)}
      asksWho
      onchange={(openings, typing) => page.edit("ways", { openings }, typing)}
      {back}
    />

    <PagePart id="people" title="People" count={people.length}>
      {#snippet action()}
        {@render back("people", "the people")}
        <Button small icon="add" onclick={() => (open = page.addPerson("New person"))}>New character</Button>
        <Button small onclick={() => (bringing = true)}>From your collection</Button>
        {#if people.length}<Button small icon="branch" href={address.mindmap(scene.id)}>Mind map</Button>{/if}
      {/snippet}
      {#if page.empty.length}
        {const many = $derived(page.empty.length)}
        <Notice look="warning" title={many === 1 ? "Somebody in this scene was deleted" : `${many} people in this scene were deleted`}>
          {many === 1 ? "Their place is" : "Their places are"} empty. Nobody else changes if you take {many === 1 ? "it" : "them"} out.
          <div><Button small onclick={() => page.clearEmpty()}>Take {many === 1 ? "the empty place" : "the empty places"} out</Button></div>
        </Notice>
      {/if}
      {#if people.length === 0}
        <Empty
          icon="people"
          title="Nobody is in it yet."
          line={scene.narrator.style === "none"
            ? "Somebody has to answer you: add a character, or choose a narrator further down."
            : "Until you add a character, only the narrator answers you."}
        />
      {:else}
        {@render list("People", people)}
      {/if}
    </PagePart>
    <PagePart id="situation" title="Situation">
      <SituationPart
        sections={scene.sections}
        {assistant}
        now={() => page.scene}
        onchange={(sections, at, typing) => page.edit(at, { sections }, typing)}
        {back}
      />
    </PagePart>
    <LoreParts
      {data}
      {page}
      what="scene"
      {world}
      {events}
      {rules}
      {list}
      {back}
      {surprises}
      onadd={add}
      onperson={(name, kind) => (open = page.addPerson(name, kind))}
    >
      {#snippet first()}
        {#if screens.map}<Button small icon="place" href={address.sceneMap(id)}>Map</Button>{/if}
      {/snippet}
    </LoreParts>
    <PagePart id="narrator" title="Narrator">
      {#snippet action()}{@render back("narrator", "the narrator")}{/snippet}
      <NarratorPart
        narrator={scene.narrator}
        onchange={(narrator, typing) => page.edit("narrator", { narrator }, typing)}
      />
    </PagePart>
    <PagePart id="writes" title="How it writes">
      {#snippet action()}{@render back("writes", "how it writes")}{/snippet}
      <div class="narrow">
        <NoteField
          value={scene.note}
          hint="How it should be told here. Every AI in a story from this scene reads this, just before the newest messages."
          onchange={(note) => page.edit("writes", { note }, true)}
        />
        <p class="note">
          A story takes it over when it begins. From then on you change it on the story's page. If you
          publish the scene, the note stays with you.
        </p>
      </div>
    </PagePart>
    <PagePart id="turns" title="Whose turn it is">
      {#snippet action()}{@render back("turns", "whose turn it is")}{/snippet}
      <div class="narrow">
        <SettingsForm
          rows={turnRows}
          {inherited}
          bind:values={
            () => turnsShown(scene.turns),
            (values) => page.edit("turns", { turns: toTurns(values, scene.turns) })
          }
        />
      </div>
    </PagePart>
    <PagePart id="tags" title="Tags">
      {#snippet action()}{@render back("tags", "the tags")}{/snippet}
      <div class="narrow">
        <WordsField
          label="Tags"
          unseen
          placeholder="Add a tag"
          hint="To find it in your collection. No AI reads these."
          words={scene.tags}
          onchange={(tags) => page.edit("tags", { tags })}
        />
      </div>
    </PagePart>
  </div>
  {#if painting}
    <Paint
      subject={subjectOf(painting)}
      {models}
      readers={[...page.readers]}
      inStory={false}
      onallow={(service) => page.allow(service)}
      onkeep={(picture) => keep(painting!, picture)}
      onclose={() => (painting = undefined)}
    />
  {/if}
  <AskAi {assistant} {page} />
  {#if bringing}
    <FromCollection
      {data}
      what="character"
      have={scene.cast.map(({ piece }) => piece)}
      onclose={() => (bringing = false)}
      onpick={(ids) => page.bringIn("character", ids)}
    />
  {/if}
{:else if page.state !== "closed"}
  <div class="nothing">
    <h1>
      {#if page.state === "gone"}This scene is gone
      {:else if page.state === "absent"}This scene is not on this device yet
      {:else}This scene does not open{/if}
    </h1>
    <p>
      {#if page.state === "gone"}It was deleted, or the link is from another account.
      {:else if page.state === "absent"}
        The server does not answer. The scene opens here by itself once it arrives.
      {:else if page.state === "newer"}
        A newer InnKeeper wrote it. Load this page again to get the new version.
      {:else}What the server sent could not be opened. It may have been changed or damaged.{/if}
    </p>
    <div class="row">
      {#if page.state === "newer"}
        <Button look="main" onclick={() => location.reload()}>Load again</Button>
      {/if}
      <Button href={address.collection}>Yours</Button>
    </div>
  </div>
{/if}

<style>
  /* The picture at the top runs to the edge of the window, all else stays readable. */
  .page > :global(:where(:not(.first))) {
    max-width: 1080px;
  }
  .top,
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
  }
  .top {
    justify-content: space-between;
    margin-bottom: 16px;
  }
  .top a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .first {
    --page-side: 28px;
  }
  .note {
    margin: 12px 0 0;
    max-width: 62ch;
    color: var(--mut);
    font-size: 14px;
  }
  .narrow {
    max-width: 560px;
  }
  .nothing {
    display: grid;
    gap: 16px;
    max-width: 620px;
  }
  @media (max-width: 640px) {
    .first {
      --page-side: 16px;
    }
  }
</style>
