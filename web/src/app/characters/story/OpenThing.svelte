<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { newPiece, textLengths } from "../../../engine";
  import type { Importance } from "../../../protocol/Importance";
  import type { KindRef } from "../../../protocol/KindRef";
  import type { Piece } from "../../../protocol/Piece";
  import type { RoleplayMember } from "../../../protocol/RoleplayMember";
  import type { Section } from "../../../protocol/Section";
  import { type Secret, secretsIn } from "../../chat/happens";
  import Button from "../../../ui/Button.svelte";
  import Choice from "../../../ui/Choice.svelte";
  import "../../../ui/control.css";
  import Field from "../../../ui/Field.svelte";
  import ImportancePicker from "../../../ui/ImportancePicker.svelte";
  import type { Linkable } from "../../../ui/LinkPicker.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import OpenPiece from "../../../ui/OpenPiece.svelte";
  import type { PieceLine } from "../../../ui/PieceList.svelte";
  import PlanEditor from "../../../ui/PlanEditor.svelte";
  import SectionEditor from "../../../ui/SectionEditor.svelte";
  import Segments from "../../../ui/Segments.svelte";
  import Slider from "../../../ui/Slider.svelte";
  import SideBlock from "../../../ui/SideBlock.svelte";
  import TextArea from "../../../ui/TextArea.svelte";
  import UndoButton from "../../../ui/UndoButton.svelte";
  import UsageField from "../../../ui/UsageField.svelte";
  import WordsField from "../../../ui/WordsField.svelte";
  import { address } from "../../shell/address";
  import type { Assistant } from "./assistant.svelte";
  import OwnHere from "./OwnHere.svelte";
  import GoesTo from "./GoesTo.svelte";
  import ModelField from "./ModelField.svelte";
  import Connections from "../Connections.svelte";
  import type { Editing } from "../editing.svelte";
  import type { Around } from "../others.svelte";
  import HowItShows from "../HowItShows.svelte";
  import HowLong from "../HowLong.svelte";
  import TraitPicker from "../TraitPicker.svelte";
  import { asNicknames } from "../nicknames";
  import { adviceOn, isTooLong, lengthOf } from "../lengths";
  import Starting from "../Starting.svelte";
  import { asksFor, offersShows } from "../traits";
  import { StoryPage } from "./page.svelte";
  import { selectName } from "../select-name";
  import {
    adjust,
    importanceIn,
    isPerson,
    kindNames,
    lookOf,
    partOf,
    planValue,
    putInGroup,
    toPlan,
    toSections,
    toUsage,
    usageIn,
    usageValue,
  } from "./values";
  import { hasMinors, UNDER_18 } from "../level";
  import { whyNot } from "./words";

  type Props = {
    page: Editing;
    assistant: Assistant;
    piece: Piece;
    line: PieceLine;
    /** Only for the cast of a story. */
    member?: RoleplayMember;
    /** The user plays them, so the story decides nothing about them. */
    persona?: boolean;
    linkable: readonly Linkable[];
    /** Whom and what its connections can lead to. */
    around: Around;
    /** Where the mind map is. */
    mindmap?: string;
    onpicture: (id: string) => void;
    onvisit: (id: string) => void;
    /** Opens another, or nothing. Leave it out where this has a page of its own. */
    onopen?: (id: string | undefined) => void;
    /** What a scene says of how important they are in it. */
    importance?: { value: Importance; set: (value: Importance) => void };
    /** What the page adds at the side. */
    more?: Snippet;
  };

  let { page, assistant, piece, line, member, persona, linkable, around, mindmap, onpicture, onvisit, onopen, importance, more }: Props = $props();

  /** A persona has none until they have an outfit or a starting page. */
  const usualVoice = newPiece({ built_in: "person" }, []).voice!;
  const id = $derived(piece.id);
  /** Outside of a story, everything here is the piece's own. */
  const inside = $derived(page instanceof StoryPage ? page : undefined);
  const story = $derived(page.story);
  /** Of people one asks first where they live and who belongs to them. */
  const somebody = $derived(piece.voice !== null || !!persona || isPerson(piece, page.kinds));
  const speaks = $derived(member !== undefined || (!inside && piece.voice !== null && !persona));
  const stories = $derived(page.storiesWith(id));
  /** Only one of the user's own has a page for that, and nobody of another player. */
  const likes = $derived(
    persona && (!story || story.personas.some((one) => one.id === id && one.kind === "persona")),
  );
  const plan = $derived(piece.plan && planValue(piece.plan));
  /** Its secrets that come out some time, or have. */
  const secrets = $derived(inside?.secretsTold ? secretsIn(id, inside.lore, inside.secretsTold, inside.remembered) : []);
  const hasSecrets = $derived(!!inside && secretsIn(id, inside.lore, {}, []).length > 0);
  function secretLine({ knows }: Secret): string {
    if (!knows) return "This secret has not come out yet.";
    if (knows === "everyone") return "Came out. Everyone knows.";
    const who = knows.only.filter((one) => one !== id).flatMap((one) => page.piece(one)?.name || []);
    return who.length ? `Came out. ${new Intl.ListFormat("en").format(who)} ${who.length > 1 ? "know" : "knows"} it now.` : "Came out.";
  }
  const isPlanned = $derived(piece.plan !== null || hasSecrets);
  $effect(() => {
    if (isPlanned) void inside?.readStory();
  });
  const events = $derived(
    page.lore
      .filter((one) => one.id !== id && partOf(one) === "events")
      // One that is covered on the page has no name here either.
      .map((one) => ({ ...one, name: linkable.find((it) => it.id === one.id)?.name ?? one.name })),
  );
  // Events and rules stand in lists of their own, and start with settings of their own.
  const loreKinds = ["place", "faction", "thing", "plot", "other"] as const;
  const key = (kind: KindRef) => ("own" in kind ? `own:${kind.own}` : `built_in:${kind.built_in}`);
  const kindChoices = $derived.by(() => {
    const fits = page.kinds.filter(({ starts_with: { voice, plan } }) => voice === speaks && !plan);
    const choices = [
      ...(speaks ? (["person"] as const) : loreKinds).map(
        (one) => ({ kind: { built_in: one } as KindRef, label: kindNames[one] }),
      ),
      ...fits.map(({ id, name }) => ({ kind: { own: id } as KindRef, label: name })),
    ];
    // One that was set in another way, or whose kind is gone, shows as it is.
    if (!choices.some(({ kind }) => key(kind) === key(piece.kind))) {
      choices.push({ kind: piece.kind, label: lookOf(piece, page.kinds).label });
    }
    return choices;
  });
  const usage = $derived(story ? usageIn(story, piece) : piece.usage);
  const refused = $derived(page.refusedFor(id));
  const group = $derived(story?.groups.find((one) => one.id === member?.group)?.name ?? "");

  /** What an id in a text is called. */
  const names = (one: string) =>
    page.piece(one)?.name ??
    inside?.original(one)?.name ??
    page.kinds.find((kind) => kind.id === one)?.name ??
    inside?.books.find(({ book }) => book.id === one)?.book.name;

  const showsOf = (section: string) => piece.sections.find((one) => one.id === section)?.shows ?? null;
  const traitsOf = (section: string) => piece.sections.find((one) => one.id === section)?.traits ?? [];
  const setSection = (at: string, part: Partial<Section>, typing = false) =>
    edit(at, { sections: piece.sections.map((one) => (one.id === at ? { ...one, ...part } : one)) }, typing);

  const lengths = $derived(textLengths(piece));
  const summary = $derived(lengthOf(lengths, "summary"));

  const edit = (where: string, part: Partial<Piece>, typing = false) =>
    page.editPiece(id, `${id}/${where}`, part, typing);

  let whole: HTMLElement;
  onMount(() => {
    if (page.isUnnamed(id)) selectName(whole);
  });

  function takeOut() {
    onopen?.(undefined);
    inside?.takeOut(id);
  }

  function setMember(where: string, part: Partial<RoleplayMember>) {
    const cast = story!.cast.map((one) => (one.piece === id ? { ...one, ...part } : one));
    inside?.edit(`${id}/${where}`, { cast });
    // It may stand in another list now, which has to be unfolded.
    onopen?.(id);
  }
</script>

{#snippet back(at: string, what: string)}
  <UndoButton at={`${id}/${at}`} last={page.changedAt} {what} onclick={() => page.undo()} />
{/snippet}

{#snippet connections()}
  {#key id}<Connections {page} {piece} {around} {onvisit} {mindmap} />{/key}
{/snippet}

<div class="whole" bind:this={whole}>
<OpenPiece
  item={{ ...line, line: piece.summary }}
  waiting={page.waiting(id)}
  onname={(name) => edit("name", { name }, true)}
  online={(summary) => edit("name", { summary }, true)}
  linereaders={[
    piece.spoiler
      ? "Only the narrator may be told this line."
      : "Everyone in the scene may be told this line.",
    ...(summary && isTooLong(summary) ? [adviceOn(summary)] : []),
  ].join(" ")}
  ondone={onopen && (() => onopen(undefined))}
>
  {#snippet undo()}{@render back("name", piece.name)}{/snippet}
  {#if refused}
    <div class="gap"><Notice look="warning" title="Not saved">{whyNot(refused)}</Notice></div>
  {/if}
  {#if inside}
    <OwnHere page={inside} {id} {names} />
  {:else if stories}
    <div class="gap">
      <Notice>
        {#if stories === 1}One story uses this. Changes show there too.
        {:else}Used in {stories} stories. Changes show in all of them.{/if}
      </Notice>
    </div>
  {/if}
  {#if somebody}{@render connections()}{/if}
  {#if plan && piece.plan}
    {const before = $derived(piece.plan)}
    <div class="gap">
      <PlanEditor
        value={plan}
        {events}
        today={inside?.today}
        onchange={(value, at, typing) => edit(at, { plan: toPlan(value, before) }, typing)}
      >
        {#snippet undo(at, name)}{@render back(at, name)}{/snippet}
      </PlanEditor>
    </div>
  {/if}
  {#if inside && piece.plan?.reveals}
    <p class="mut">It says what the secret of {inside.piece(piece.plan.reveals.piece)?.name ?? "somebody"} is by then. Change it there.</p>
  {:else}
  <SectionEditor
    sections={piece.sections}
    adjust={assistant.adjust(() => {
      const now = page.piece(id);
      return now && { name: now.name, line: now.summary, spoiler: now.spoiler, sections: now.sections };
    })}
    readers={speaks || persona ? undefined : ["everyone", "narrator", "nobody"]}
    start={speaks || persona ? "character" : "everyone"}
    hint={speaks ? asksFor : undefined}
    has={speaks ? (section) => offersShows(section, showsOf(section.id), traitsOf(section.id).length) : undefined}
    onchange={(sections, at, typing) =>
      edit(at, { sections: toSections(sections, piece.sections) }, typing)}
  >
    {#snippet asks()}<GoesTo {assistant} />{/snippet}
    {#snippet more({ id: at, title })}
      <TraitPicker
        of={title.trim() || "Untitled section"}
        traits={traitsOf(at)}
        age={piece.age}
        others={() => page.traitsOfOthers(id)}
        onchange={(traits, typing) => setSection(at, { traits: traits.length ? traits : undefined }, typing)}
      />
      <HowItShows
        of={title.trim() || "Untitled section"}
        shows={showsOf(at)}
        onchange={(shows) => setSection(at, { shows })}
      />
    {/snippet}
    {#snippet below({ id: at })}
      <HowLong length={lengthOf(lengths, at)} inset />
      {const secret = $derived(secrets.find(({ section }) => section === at))}
      {#if secret}<p class="mut">{secretLine(secret)}</p>{/if}
    {/snippet}
    {#snippet undo(at, name)}{@render back(at, name)}{/snippet}
  </SectionEditor>
  {/if}
  {#if inside && !inside.isNew(id)}
    <p class="mut">Who may read a section counts for the whole story, also when you go back in it.</p>
  {/if}
  {#if piece.sections.length > 1}
    <HowLong length={lengthOf(lengths, "whole")} of="All sections together" />
  {/if}
  {#if speaks && piece.voice}
    {const voice = $derived(piece.voice)}
    <div class="lines">
      <TextArea
        label="Lines that show how they talk"
        hint="Read by this character's AI, and by the narrator."
        bind:value={
          () => voice.examples, (examples) => edit("examples", { voice: { ...voice, examples } }, true)
        }
      />
      <HowLong length={lengthOf(lengths, "examples")} />
      {@render back("examples", "the lines")}
    </div>
  {/if}
  {#if speaks || persona}
    {const voice = $derived(piece.voice ?? usualVoice)}
    {#key id}
      <Starting
        who={{ id, name: piece.voice?.called || piece.name, src: line.src, accent: line.accent }}
        start={voice.ledger}
        age={piece.age}
        onchange={(ledger, where) => edit(where, { voice: { ...voice, ledger } })}
        undo={back}
      />
    {/key}
  {/if}
  {#if !somebody}{@render connections()}{/if}

  {#snippet side()}
    <SideBlock title="Picture">
      {#snippet undo()}{@render back("picture", "the picture")}{/snippet}
      <Button small icon="edit" onclick={() => onpicture(id)}>Choose a picture</Button>
    </SideBlock>
    {#if !persona && (speaks ? kindChoices.length > 1 : partOf(piece) === "world")}
      <SideBlock title="Kind">
        {#snippet undo()}{@render back("kind", "the kind")}{/snippet}
        <Field label="Kind" unseen>
          {#snippet control(links)}
            <Choice
              {...links}
              options={kindChoices.map(({ kind, label }) => ({ value: key(kind), label }))}
              bind:value={
                () => key(piece.kind),
                (value) => {
                  const kind = kindChoices.find((one) => key(one.kind) === value)?.kind;
                  if (kind) edit("kind", { kind });
                }
              }
            />
          {/snippet}
        </Field>
      </SideBlock>
    {/if}
    {#if speaks || persona || isPerson(piece, page.kinds)}
      <SideBlock title="Age">
        {#snippet undo()}{@render back("age", "the age")}{/snippet}
        <Field label="Age" unseen hint="In years. Sharing or publishing something sexual needs it.">
          {#snippet control(links)}
            <input
              {...links}
              class="control age"
              inputmode="numeric"
              autocomplete="off"
              maxlength="6"
              value={piece.age ?? ""}
              onchange={(event) => {
                const typed = event.currentTarget.value.trim();
                const valid = /^\d{1,6}$/.test(typed);
                if (valid || !typed) edit("age", { age: valid ? Number(typed) : null });
                else event.currentTarget.value = String(piece.age ?? "");
              }}
            />
          {/snippet}
        </Field>
        <p class="young" role="status">{hasMinors([piece]) ? UNDER_18 : ""}</p>
      </SideBlock>
      <SideBlock title="Nicknames">
        {#snippet undo()}{@render back("nicknames", "the nicknames")}{/snippet}
        <WordsField
          label="Nicknames"
          unseen
          words={piece.nicknames ?? []}
          placeholder="Add a nickname"
          hint="What others call them. The AIs are told to use the real name when it’s serious."
          onchange={(names) => edit("nicknames", { nicknames: asNicknames(names) })}
        />
        <p class="mut">Everybody who may know them hears these. A secret name belongs in Secrets.</p>
      </SideBlock>
    {/if}
    {#if likes}
      <SideBlock title="Likes and limits">
        <Button small href={address.likes(id)}>Open the page</Button>
        <p class="mut">What you hope for in a story, and what you don’t want in it.</p>
      </SideBlock>
    {/if}
    {#if member}
      <SideBlock title="Where they are">
        {#snippet undo()}{@render back("place", "where they are")}{/snippet}
        <Segments
          label="Where they are"
          options={[
            { value: "stage", label: "In the scene" },
            { value: "nearby", label: "Nearby" },
            { value: "away", label: "Away" },
          ]}
          bind:value={() => member.place, (place) => setMember("place", { place })}
        />
      </SideBlock>
      <SideBlock title="Group">
        {#snippet undo()}{@render back("group", "the group")}{/snippet}
        <Field label="Group" unseen hint="Whoever is not in the scene is folded away under this name.">
          {#snippet control(links)}
            <input
              {...links}
              class="control"
              autocomplete="off"
              maxlength="200"
              value={group}
              onchange={(event) => {
                inside?.edit(`${id}/group`, putInGroup(story!, id, event.currentTarget.value));
                onopen?.(id);
              }}
            />
          {/snippet}
        </Field>
      </SideBlock>
    {/if}
    {#if member && inside && story}
      <SideBlock title="AI model">
        {#snippet undo()}{@render back("model", "the AI model")}{/snippet}
        {#if story.narrator.style === "voices_everyone"}
          <p class="mut">The narrator plays everyone here, so its AI writes for them too.</p>
        {:else}
          <ModelField
            page={inside}
            models={assistant.models}
            label="Speaks through"
            voice={{ character: id }}
            value={member.voice.model}
            onchange={(model) => setMember("model", { voice: { ...member.voice, model } })}
          />
        {/if}
      </SideBlock>
    {/if}
    {#if speaks && piece.voice}
      {const voice = $derived(piece.voice)}
      <SideBlock title="How much they say">
        {#snippet undo()}{@render back("voice", "how much they say")}{/snippet}
        <Segments
          label="How much they say"
          options={[
            { value: "few_words", label: "Few words" },
            { value: "usual", label: "Usual" },
            { value: "talkative", label: "A lot" },
          ]}
          bind:value={
            () => voice.wordiness, (wordiness) => edit("voice", { voice: { ...voice, wordiness } })
          }
        />
        <div class="slider">
        <Slider
          label="Speaks up unasked"
          min={0}
          max={100}
          step={5}
          format={(value) => `${value}%`}
          bind:value={
            () => voice.talkativeness,
            (talkativeness) => edit("voice", { voice: { ...voice, talkativeness } }, true)
          }
        /></div>
      </SideBlock>
    {/if}
    {#if !persona}
      <SideBlock title="How important">
        {#snippet undo()}{@render back("importance", "how important it is")}{/snippet}
        <ImportancePicker
          unseen
          bind:value={
            () => importance?.value ?? (story ? importanceIn(story, piece) : piece.importance),
            (value) => {
              if (importance) importance.set(value);
              else if (inside && story) inside.edit(`${id}/importance`, adjust(story, id, { importance: value }));
              else edit("importance", { importance: value });
            }
          }
        />
      </SideBlock>
    {/if}
    {#if !persona && !speaks && !plan}
      <SideBlock title="Comes in">
        {#snippet undo()}{@render back("usage", "when it comes in")}{/snippet}
        <UsageField
          value={usageValue(usage)}
          onchange={(value) => {
            const now = toUsage(value, usage);
            // The words are the piece's own, wherever it is used.
            const words = { ...piece.usage.words, any: value.words };
            if (inside && story) {
              const own = { usage: { ...piece.usage, words } };
              inside.editPiece(id, `${id}/usage`, own, false, adjust(story, id, { usage: now }));
            } else edit("usage", { usage: now });
          }}
        />
      </SideBlock>
    {/if}
    {#if member && inside}
      <SideBlock title="In this story">
        {#if inside.isPlayed(id)}
          <p class="mut">You play them here, so they stay.</p>
        {:else}
          <Button small onclick={takeOut}>Take out of this story</Button>
          <p class="mut">They stay in your collection, and what they said stays in the story.</p>
        {/if}
      </SideBlock>
    {/if}
    {@render more?.()}
  {/snippet}
</OpenPiece>
</div>

<style>
  .young {
    margin-top: 6px;
    font-size: 14px;
  }
  .whole {
    display: contents;
  }
  .gap {
    margin-bottom: 22px;
  }
  .lines {
    margin-top: 22px;
  }
  .age {
    width: 90px;
  }
  .mut {
    margin: 6px 0 0;
    color: var(--mut);
    font-size: 14px;
  }
  .slider {
    margin-top: 14px;
  }
</style>
