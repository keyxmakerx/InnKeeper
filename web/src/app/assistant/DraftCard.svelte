<script lang="ts">
  import Card from "./DraftCard.svelte";
  import { estimateTokens } from "../../engine";
  import Button from "../../ui/Button.svelte";
  import Draft from "../../ui/Draft.svelte";
  import type { DraftField } from "../../ui/draft";
  import { readerNames } from "../../ui/readers";
  import Select from "../../ui/Select.svelte";
  import type { Pictures } from "../characters/pictures.svelte";
  import { stretches } from "../characters/hidden";
  import HowItShows from "../characters/HowItShows.svelte";
  import Shown from "../characters/Shown.svelte";
  import { GROWN, isDraftedYoung } from "./ages";
  import { type Field, STARTS_WITH } from "./apply";
  import { type Draft as Drafted, labelOf } from "./drafts.svelte";
  import { STARTS_AFTER } from "./events";
  import { NAME } from "./name";
  import { forPerson } from "./you";
  import { LEVEL_NAMES } from "./ownwords";
  import { givenAway, losesMost, sayYou, shrinks, tellSecrets, worthSaying } from "./tidy";
  import type { Talk } from "./talk.svelte";

  type Props = {
    talk: Talk;
    pictures: Pictures;
    draft: Drafted;
    /** An event on the card of its scene, which says where it goes. */
    inside?: boolean;
    onvisit: () => void;
  };
  let { talk, pictures, draft, inside = false, onvisit }: Props = $props();

  $effect(() => pictures.want(draft.start.picture));

  /** As if nothing were decided, or parts would change their place at a press. */
  const undone = $derived({ start: draft.start, fields: draft.fields.map((one) => ({ ...one, state: undefined })) } as unknown as Drafted);
  /** What a note on the card may be about, or what nobody would see in a folded part. */
  const looked = $derived.by(() => {
    const secret = givenAway(undone);
    const lost = left.flatMap(({ from }) => from.map(({ id }) => id));
    const isHidden = (text: string | undefined) => !!text && stretches(text).some(({ hidden }) => hidden);
    const those = undone.fields.filter(
      (one) =>
        one.voicing ||
        one.twin ||
        (one.shows !== undefined && one.before) ||
        one.again !== undefined ||
        lost.includes(one.id) ||
        (secret !== undefined && (one.what === "line" || one.title === secret)) ||
        [one.title, one.text, one.before, one.known].some(isHidden),
    );
    return new Set([...those.map(({ id }) => id), ...risky]);
  });
  /** One could miss these in a text by a trick: most of a text goes, a secret gets more
   * readers, or somebody learns what is remembered. */
  const risky = $derived.by(() => {
    const secret = givenAway(undone);
    const told = tellSecrets(undone).map(({ id }) => id);
    const those = undone.fields.filter(
      (one) =>
        shrinks(one) ||
        (one.meant && !one.own) ||
        (one.what === "line" && secret !== undefined) ||
        (one.what === "memory" && one.known) ||
        needsLook(one) ||
        told.includes(one.id),
    );
    return new Set(those.map(({ id }) => id));
  });

  /** An age that nothing says, or that what is written speaks against. A story counts as one
   * for grown-ups by such ages. */
  const needsLook = (one: Field) => Number(one.text) >= GROWN && (!!one.aging?.isGuess || isDoubtful(one));
  const isDoubtful = ({ what, aging, own }: Field) =>
    aging ? aging.isDoubtful : what === "age" && !own && isDraftedYoung(draft.start, draft.fields.flatMap(({ text, state }) => (state === "gone" ? [] : [text])));

  const fields = $derived(
    draft.fields.map((one): DraftField => {
      const { id, reader, known, before, text, state, voicing, off, what, aging, own } = one;
      return {
        id,
        name: labelOf(one),
        text,
        ...(before ? { before } : {}),
        ...(reader ? { reader: readerNames[reader] } : {}),
        ...(known ? { known } : {}),
        ...(aging?.isGuess && !own ? { hint: "Nothing says how old they are, this is a guess" } : {}),
        ...(state ? { state } : {}),
        ...(voicing || off || what === "moods" ? { fixed: true } : {}),
        ...(looked.has(id) ? { look: true } : {}),
        ...((isCareful && risky.has(id)) || needsLook(one) ? { alone: true } : {}),
      };
    }),
  );
  /** Long parts are folded, and one press keeps them all, so what was made up is said first. */
  const isMadeUp = $derived(!draft.exists && draft.kind === "character" && draft.fields.some(({ state }) => !state));
  const names = (those: readonly Field[]) => those.map((one) => `“${labelOf(one)}”`).join(", ");
  const undecided = $derived(draft.fields.filter(({ state }) => !state));
  const again = $derived(undecided.filter((one) => one.again !== undefined));
  const twins = $derived(undecided.filter(({ twin }) => twin));
  /** For whom the AI wanted them, and who reads them instead. */
  const wider = $derived(undecided.filter(({ meant, own }) => meant && !own));
  const secret = $derived(givenAway(draft));
  const saysYou = $derived(sayYou(draft).filter(({ state }) => !state));
  const secretly = $derived(tellSecrets(draft).filter(({ what }) => what !== "line" || !secret));
  /** Each can be added to what stands there. */
  const shorter = $derived(undecided.filter((one) => one.what === "section" && losesMost(one.before, one.text)));
  const doubtful = $derived(undecided.filter((one) => isDoubtful(one) && Number(one.text) >= GROWN));
  const left = $derived(worthSaying(draft, talk.asked));
  const stands = (words: typeof left) => words.map(({ word, parts }) => `“${word}” still stands in ${listed.format(parts)}.`).join(" ");
  const loose = $derived(left.filter(({ locked }) => !locked));
  const listed = new Intl.ListFormat("en", { type: "conjunction" });
  /** What each AI that writes gets, whichever service it is. */
  const everywhere = $derived(undecided.filter(({ what }) => what === "level" || what === "note"));
  const voices = $derived(draft.fields.filter(({ voicing, state }) => voicing && state !== "gone"));
  /** Voices alone hold nothing that a trick could smuggle in. */
  const isCareful = $derived(draft.careful && draft.fields.some(({ voicing }) => !voicing));
  const note = $derived(
    [
      talk.hasNamesake(draft) && "You already have one with this name. Keeping this makes another, and the one in your stories stays as it is.",
      ...wider.map(
        ({ title, meant, reader }) =>
          `${NAME} meant the text of “${title}” only for ${meant === "narrator" ? "the narrator" : "this character and the narrator"}, but ${reader === "everyone" ? "every AI in the story" : "this character’s AI"} reads that section.`,
      ),
      secret && `The line may give away what stands in “${secret}”. Every AI in the story reads the line.`,
      saysYou.length > 0 &&
        `${names(saysYou)} says “you”, which an AI that plays them may read as itself. To mean yourself, write {{user}} there.`,
      secretly.length > 0 &&
        `${names(secretly)} may tell a secret, and every AI in the story reads that.`,
      left.length > 0 && `${stands(left)} An AI in the story reads that too.`,
      doubtful.length > 0 && `What is written here speaks of a child or somebody young. Look whether ${names(doubtful)} fits.`,
      shorter.length > 0 && `The new text of ${names(shorter)} leaves out most of what stands there now.`,
      again.length > 0 &&
        `${NAME} wrote ${names(again)} again. Your own words stay. Throw them away to see what it wrote.`,
      twins.length > 0 &&
        `There already is a section called ${[...new Set(twins.map((one) => (one.what === "trait" ? "“Personality”" : names([one]))))].join(", ")} that no AI may read. Keeping this adds another.`,
      draft.marked &&
        `${NAME} knew of other things of yours when it wrote this. Before you publish or share it, check it for anything private.`,
      draft.borrowed &&
        `${NAME} had seen what others published when it wrote this. Before you publish it, check that it does not copy them.`,
      isCareful &&
        `${NAME} had read text by others, which can hold tricks. So read each part before you keep it.`,
    ]
      .filter(Boolean)
      .join(" ") || undefined,
  );

  function decide(field: DraftField) {
    const { drafts } = talk;
    const now = draft.fields.find(({ id }) => id === field.id);
    if (!now) return;
    if (field.state === now.state) drafts.change(draft, field.id, field.text);
    else if (field.state === "kept") void drafts.keep(draft, field.id);
    else if (field.state === "gone") drafts.throwAway(draft, field.id);
    else void drafts.undo(draft, field.id);
  }

  const books = $derived(!inside && !draft.coming && !draft.exists && draft.collection === "lore" ? talk.books() : undefined);
  /** Where lore is once it is kept, if the person did not pick another place. */
  const loreOf = $derived(draft.exists && draft.isNew && !draft.picked ? talk.sceneFor(draft) : undefined);
  const scene = $derived(books && talk.sceneFor(draft));
  /** Other stories that find new lore too. */
  const others = $derived(books && draft.home && draft.book ? talk.storiesWith(draft.book, draft.home.id) : 0);
  const story = $derived.by(() => {
    if (!draft.exists || !draft.isNew || draft.collection !== "character") return undefined;
    const open = talk.openStory();
    const place = open ? { id: open.id, name: open.name, what: "story" as const } : draft.joined ? undefined : draft.goes;
    return place?.id === draft.joined?.id ? undefined : place;
  });
  /** Why they are not in the open story already. */
  const apart = $derived.by(() => {
    if (!draft.apartFrom || (draft.exists && !story && draft.collection !== "lore")) return undefined;
    const { isShared, knew } = draft.apartFrom;
    if (isShared) return "Others play in this story too, so you decide.";
    const what = knew.length ? listed.format(knew.slice(0, 3)) : "something else";
    return `${NAME} knew of ${what} when it wrote this, and an AI of this story may not read that. It would read this.`;
  });
  /** Somebody who is in a story already gets a part that tells of what was read since. */
  const readBy = $derived.by(() => {
    if (!draft.readBy || !undecided.length) return undefined;
    const { story, knew } = draft.readBy;
    const what = knew.length ? listed.format(knew.slice(0, 3)) : "something else";
    return `${NAME} knew of ${what} when it wrote this. An AI of “${story || "No name"}” may not read that, and reads this once you keep it.`;
  });
  /** Where the collection shows it. A story is not in there. */
  const shelves: Partial<Record<Drafted["collection"], string>> = {
    character: "Characters",
    persona: "You play",
    lore: "Lore",
    lorebook: "Lore",
    scene: "Scenes",
  };
  const shelf = $derived(draft.exists && draft.isNew ? shelves[draft.collection] : undefined);
  /** Those who are in it already need no word. */
  const coming = $derived(
    talk.drafts
      .peopleOf(draft)
      // While it is being written, whoever has no card yet is on the way.
      .filter((one) => (one.draft ? !draft.cast.includes(one.draft.id) && !draft.arrived.has(one.draft.id) : draft.writing))
      .map(({ name, draft }) => draft?.title || name),
  );
  /** What happens by itself in a scene. Covered, because the person plays in it. */
  const events = $derived(draft.exists || undecided.length ? talk.drafts.eventsOn(draft) : []);
  const still = $derived(events.filter((one) => one.fields.some(({ state }) => state !== "gone")));
  /** After a stranger's text nothing is covered. */
  const isOpen = $derived(events.some(({ careful }) => careful));
  let looks = $state(false);
  /** Before they have drafts of their own. */
  const awaitedEvents = $derived(draft.coming ? draft.events : 0);
  const count = $derived(still.length || awaitedEvents);
  /** Written after the scene was kept, so they did not come with it. */
  const isWaiting = $derived(draft.exists && still.some((one) => one.fields.some(({ state }) => !state)));
  const things = $derived(["One thing", "Two things", "Three things", "Four things"][count - 1] ?? `${count} things`);
  const waitsFor = $derived(talk.drafts.waitsFor(draft));
  const isEmpty = $derived(draft.collection === "scene" && draft.exists && !draft.cast.length && !coming.length);
  const goesInto = $derived(
    (draft.coming ? [...talk.drafts.all, ...talk.coming].filter(({ awaited }) => awaited.includes(draft.title)) : talk.drafts.scenesOf(draft)).filter((one) => !draft.exists || !one.exists).map(({ title }) => title || "the scene"),
  );
  /** A change of what is there already. People take the draft for the change. */
  const waits = $derived(!draft.isNew && undecided.length > 0);
  const begin = $derived(draft.exists ? talk.beginPlace(draft) : undefined);
  const link = $derived(draft.exists ? talk.draftPlace(draft) : undefined);
  /** One press for somebody who is meant for no story yet, unless a part needs a look of its own. */
  const canBegin = $derived(
    talk.canBegin && !draft.coming && draft.kind === "character" && !draft.exists && !draft.writing && !draft.goes && !goesInto.length && !draft.borrowed &&
      !isCareful && undecided.length > 0 && !undecided.some((one) => looked.has(one.id) || needsLook(one)),
  );
  async function keepAndBegin() {
    await talk.drafts.keepAll(draft);
    const place = draft.problem ? undefined : begin;
    if (!place) return;
    onvisit();
    location.hash = place;
  }
</script>

{#if (draft.madeUp && draft.isNew && draft.fields.some(({ state }) => !state)) || isMadeUp}
  <p class="made">
    {#if draft.madeUp}<b>{NAME} made up:</b> <Shown text={draft.madeUp} />{:else}{NAME} made up whatever you did not say. Read it before you keep it.{/if}
  </p>
{/if}
<Draft
  title={draft.ofAges ? `Ages in ${draft.title || "this story"}` : draft.title || "Without a name"}
  src={pictures.get(draft.start.picture)}
  accent={talk.accentOf(draft.start)}
  {fields}
  onchange={decide}
  writing={draft.writing}
  coming={draft.coming}
  folds={!isCareful}
  {note}
  foot={draft.only || apart || coming.length || goesInto.length || books || link || canBegin || draft.problem || shorter.length || loose.length || waits || everywhere.length || voices.length || events.length || awaitedEvents || waitsFor ? foot : undefined}
>
  {#snippet words(text)}<Shown text={forPerson(text, talk.played)} />{/snippet}
  {#snippet more({ id, name })}
    {const field = $derived(draft.fields.find((one) => one.id === id))}
    {#if field?.voicing}
      <div class="hear"><Button small disabled={!talk.canHear(field)} icon={talk.isHeard(id) ? "stop" : "sound"} aria-label="{talk.isHeard(id) ? "Stop" : "Hear it"}: {name}" onclick={() => talk.hear(field)}>
        {talk.isHeard(id) ? "Stop" : "Hear it"}
      </Button></div>
    {/if}
    {#if field?.shows !== undefined && !field.state}
      {#if field.before && field.shows !== STARTS_WITH}<p class="until">Until now it shows as a hint. Pick how strongly it shows once you keep this.</p>{/if}
      <HowItShows of={name} shows={field.shows} onchange={(shows) => talk.drafts.show(draft, id, shows)} />
    {/if}
  {/snippet}
</Draft>

{#snippet foot()}
  <div class="foot">
    {#if draft.only}
      <p class="only">Counts only in <Shown text={draft.only.name || "this story"} />. The original stays as it is.</p>
    {/if}
    {#if draft.collection === "chat" && draft.ofAges}
      <p class="only">The ages count only in <Shown text={draft.title || "this story"} />. The originals stay as they are.</p>
    {/if}
    {#if draft.apart.length && !draft.only}
      <p class="only">
        Changes the original. <Shown text={listed.format(draft.apart)} /> {draft.apart.length > 1 ? "have versions" : "has a version"} of
        {draft.apart.length > 1 ? "their" : "its"} own, which {draft.apart.length > 1 ? "stay as they are" : "stays as it is"}. Change it on the page of the story.
      </p>
    {/if}
    {#if voices.length}
      <p class="only">
        {NAME} cannot hear voices, so listen first: each says one made-up sentence. A voice counts in all your stories.
      </p>
      {#if talk.soundProblem}<p class="problem" role="alert">{talk.soundProblem}</p>{/if}
    {/if}
    {#if waits}<p class="only">Nothing changes until you keep it.</p>{/if}
    {#each everywhere as { id, text } (id)}
      <p class="only">
        Every AI that writes in {"level" in draft.start && "text" in draft.start ? `your ${LEVEL_NAMES[draft.start.level]} stories` : draft.collection === "scene" ? "a story that begins here from now on" : "this story"} reads this.
        It costs about {estimateTokens(text)} tokens with each reply.
      </p>
    {/each}
    {#if draft.collection === "level" && draft.told.size}
      <p class="only">{NAME} knew of other things of yours when it wrote this. Read it for anything that not every AI may know.</p>
    {/if}
    {#if coming.length}
      <p class="only">In it once you keep them: <Shown text={coming.join(", ")} />.</p>
    {/if}
    {#if goesInto.length}
      <p class="only">Goes into <Shown text={goesInto.join(", ")} /> once you keep both.</p>
    {/if}
    {#if draft.joined}
      <p class="only">In “<Shown text={draft.joined.name || "No name"} />”{draft.isTemplate ? ", and in your collection" : ""}.</p>
    {:else if loreOf}
      <p class="only">
        {#if loreOf.isKept}In the lore of “<Shown text={loreOf.name || "No name"} />”.{:else}Goes into <Shown text={loreOf.name || "the scene"} /> once you keep both.{/if}
      </p>
    {:else if shelf}<p class="only">Saved in your collection, under {shelf}.</p>{/if}
    {#if apart}<p class="only"><Shown text={apart} /></p>{/if}
    {#if readBy}<p class="only"><Shown text={readBy} /></p>{/if}
    {#if waitsFor}
      <p class="only">
        InnKeeper sets it to start by itself {waitsFor === "event" ? "once the one before it is over" : `after ${STARTS_AFTER} messages`}. You can change that on its page.
      </p>
    {/if}
    {#if events.length || awaitedEvents}
      <div class="events" role="group" aria-label="What happens by itself">
        <p>
          {#if !count}Nothing will happen by itself.
          {:else if isOpen}{things} can happen by {still.length > 1 ? "themselves" : "itself"}. Read each before you keep it.
          {:else if isWaiting}{things} can happen by {still.length > 1 ? "themselves" : "itself"}, once you keep {still.length > 1 ? "them" : "it"}.
          {:else}{things} will happen by {count > 1 ? "themselves" : "itself"}.{/if}
        </p>
        {#if !isOpen}
          <div class="ways">
            {#if isWaiting}<Button small look="main" disabled={draft.writing} onclick={() => talk.drafts.bringEvents(draft)}>Keep {still.length > 1 ? "them" : "it"}</Button>{/if}
            {#if count}
              <Button small aria-expanded={looks} disabled={draft.writing} onclick={() => (looks = !looks)}>{looks ? `Cover ${count > 1 ? "them" : "it"}` : "Look"}</Button>
              <Button small disabled={draft.writing} onclick={() => talk.drafts.leaveOutEvents(draft)}>Leave {count > 1 ? "them" : "it"} out</Button>
            {:else}<Button small onclick={() => talk.drafts.bringEvents(draft)}>Put {events.length > 1 ? "them" : "it"} back</Button>{/if}
          </div>
        {/if}
        {#if isOpen || (looks && still.length)}
          {#each events as event (event.ref)}<Card {talk} {pictures} draft={event} inside {onvisit} />{/each}
        {/if}
      </div>
    {/if}
    {#if isEmpty}
      <p class="only">Nobody is in it yet.</p>
      <div class="ways">
        <Button
          small
          icon="people"
          disabled={talk.busy}
          onclick={() => talk.send(`Make the people of “${draft.title}” with me`, draft.ref)}
        >
          Make its people with me
        </Button>
      </div>
    {/if}
    {#if draft.problem}<p class="problem" role="alert">{draft.problem}</p>{/if}
    {#if loose.length}
      <div class="ways">
        <Button small disabled={talk.busy} onclick={() => talk.send(`${stands(loose)} Change it there too.`, draft.ref)}>
          Change it there too
        </Button>
      </div>
    {/if}
    {#if shorter.length}
      <div class="ways">
        {#each shorter as one (one.id)}
          <Button small onclick={() => talk.drafts.addTo(draft, one.id)}>
            Add to <Shown text={labelOf(one)} /> instead
          </Button>
        {/each}
      </div>
    {/if}
    {#if books}
      <Select
        label="Goes into"
        options={[{ value: "", label: scene ? `The lore of “${scene.name || "No name"}”` : "A new lorebook" }, ...books.map(({ id, name }) => ({ value: id, label: name }))]}
        bind:value={() => draft.book ?? "", (value) => draft.pickBook(value || null)}
      />
      {#if scene?.begun && !draft.book}
        <p class="only">{scene.begun === 1 ? "The story that began" : "Stories that began"} from this scene already {scene.begun === 1 ? "stays as it is" : "stay as they are"}.</p>
      {/if}
      {#if others}
        <p class="only">{others === 1 ? "One other story uses" : `${others} other stories use`} this lorebook too.</p>
      {/if}
    {/if}
    {#if canBegin}
      <div class="ways"><Button small icon="play" onclick={keepAndBegin}>Keep all and begin a story</Button></div>
    {/if}
    {#if link}
      <div class="ways">
        {#if begin && draft.kind === "character"}
          <Button small look="main" icon="play" href={begin} onclick={onvisit}>Begin a story with <Shown text={draft.title || "them"} /></Button>
        {/if}
        {#if story}
          <Button small onclick={() => talk.drafts.putInto(draft, story)}>
            Put into <Shown text={story.name || "this story"} />
          </Button>
        {/if}
        <Button small href={link} onclick={onvisit}>Open it</Button>
        {#if draft.joined}
          <Button small onclick={() => talk.drafts.takeOut(draft)}>Take out again</Button>
          {#if !draft.isTemplate}<Button small onclick={() => talk.drafts.keepInYours(draft)}>Keep in Yours</Button>{/if}
        {/if}
        {#if begin && draft.collection === "scene"}<Button small href={begin} onclick={onvisit}>Begin a story from it</Button>{/if}
      </div>
    {/if}
  </div>
{/snippet}

<style>
  .foot {
    display: grid;
    gap: 10px;
  }
  .events {
    display: grid;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }
  .made {
    margin-bottom: 8px;
  }
  .until {
    padding-left: 15px;
    font-size: 14px;
    color: var(--mut);
  }
  .hear {
    margin-top: 8px;
  }
  .ways {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .only {
    font-size: 14px;
    color: var(--mut);
  }
  .problem {
    color: var(--bad);
    font-weight: 600;
  }
</style>
