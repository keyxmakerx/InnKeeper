<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { MessageReader } from "../../protocol/MessageReader";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import type { Speaker } from "../../protocol/Speaker";
  import Button from "../../ui/Button.svelte";
  import { outside, type Speaker as Shown } from "../../ui/cast";
  import Compose from "../../ui/Compose.svelte";
  import Covered from "../../ui/Covered.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import GoingTo from "../../ui/GoingTo.svelte";
  import HereNow from "../../ui/HereNow.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import Message from "../../ui/Message.svelte";
  import Notice from "../../ui/Notice.svelte";
  import ReadBack from "../../ui/ReadBack.svelte";
  import Said from "../../ui/Said.svelte";
  import Stage from "../../ui/Stage.svelte";
  import Stamp from "../../ui/Stamp.svelte";
  import StoryLog from "../../ui/StoryLog.svelte";
  import StoryNote from "../../ui/StoryNote.svelte";
  import { toast } from "../../ui/toasts.svelte";
  import WholeCast from "../../ui/WholeCast.svelte";
  import { inSteps, isCovered } from "../chat/groups";
  import { nudges } from "../chat/nudges";
  import { placeInWords } from "../chat/places.svelte";
  import { Pictures } from "../chat/pictures.svelte";
  import { headings } from "../chat/stamps";
  import { isDeleted, isPerson, speakerId, Story } from "../chat/story.svelte";
  import { uncovered } from "../chat/uncovered.svelte";
  import { Aloud, lineOf } from "../aloud/aloud.svelte";
  import AloudNote from "../aloud/AloudNote.svelte";
  import ReadAloud from "../aloud/ReadAloud.svelte";
  import VoicesPage from "../aloud/VoicesPage.svelte";
  import type { Data } from "../data";
  import { typedOutOfCharacter } from "../../engine";
  import SearchStory from "../search/SearchStory.svelte";
  import { address } from "../shell/address";
  import { Company } from "./company.svelte";
  import LedgerSeen from "./LedgerSeen.svelte";
  import NowLine from "./NowLine.svelte";
  import type { PlayerRoom } from "./room.svelte";
  import StoryMap from "../map/Map.svelte";
  import { showPicture } from "../../ui/picture";
  import type { OpenVault } from "../vault";
  import { Trip } from "./trip.svelte";
  import { PlayersMap } from "./walk.svelte";
  import type { Wish } from "./table.svelte";
  import WhoPlays from "./WhoPlays.svelte";
  import { MISSING, why, wroteWhat } from "./words";

  type Props = {
    data: Data;
    vault: OpenVault;
    room: PlayerRoom;
    /** This person's record of the story. */
    place: string;
    /** Its map lies over it. What is being written stays. */
    map: boolean;
  };
  let { data, vault, room, place, map }: Props = $props();

  const { store, table, book } = untrack(() => room);
  // It takes nothing but what a `PlayerStore` has.
  const records = store as unknown as Data;
  const story = new Story(records, store.id);
  const pictures = new Pictures(records);
  const company = new Company(untrack(() => room));
  const trip = new Trip(story);
  const others = new PlayersMap(store);
  // Nobody here has said yes to a service of this person's own, so only the device itself reads.
  const aloud = untrack(
    () =>
      new Aloud({
        records: data,
        models: () => ({ speakers: [] }),
        tale: () => {
          // What is covered is not read aloud either.
          const find = (id: string) => story.branch.find((line) => line.id === id && !isHidden(line));
          const { cast = [], personas = [] } = story.saved ?? {};
          const ids = [...story.stage, ...cast.map(({ piece }) => piece), ...personas.map(({ id }) => id)];
          const people = [...new Set(ids)].map((id) => ({ id, name: story.nameOf({ character: id }) }));
          return { id: place, readers: [], people, find };
        },
      }),
  );
  const opened = story.open();
  onDestroy(() => {
    aloud.close();
    story.close();
    company.close();
    others.close();
    pictures.close();
    draft = "";
  });

  let draft = $state("");
  let aside = $state(false);
  let reader = $state("everyone");
  let reading = $state(false);
  let where = $state<string>();
  let active = $state<string>();
  let who = $state(false);
  let keeping = $state(false);
  let nudging = $state(false);
  let searching = $state(false);
  /** What `StoryLog` goes to, once for each time it is set. */
  let spot = $state.raw<{ key: string }>();
  let everybody = $state(false);
  let deleting = $state.raw<SavedMessage>();
  let sending = $state(false);
  /** The covered steps that this person has opened, by their first message. They are
   * covered again next time. */
  let openedSteps = $state.raw<ReadonlySet<string>>(new Set());

  const saved = $derived(story.saved);
  const isOver = $derived(table.waiting === "ended");
  const mayWrite = $derived(table.waiting === undefined || table.waiting === "host away");
  const back = { label: "Your stories", href: address.start };
  const hasNarrator = $derived(saved !== undefined && saved.narrator.style !== "none");
  const playedBy = $derived(new Map(table.people.map(({ persona, called }) => [persona, called])));

  $effect(() => {
    if (draft.trim()) table.typing();
    else untrack(() => table.stopTyping());
  });

  function shown(from: Speaker): Shown {
    if (from === "outside") return outside();
    if (from === "narrator") return { id: "narrator", name: "Narrator", narrator: true };
    const id = speakerId(from);
    const piece = story.pieces.get(id);
    const player = playedBy.get(id);
    return { id, name: story.nameOf(from), accent: piece?.accent ?? undefined, src: pictures.src(piece?.picture), ...(player ? { player } : {}) };
  }
  const isMine = ({ from }: SavedMessage) => isPerson(from) && from.persona === saved?.playing;
  const writer = (line: SavedMessage): Shown | undefined => {
    if (isMine(line)) return undefined;
    const its = shown(line.from);
    return line.name && typeof line.from === "object" ? { ...its, name: line.name } : its;
  };
  /** What happened without whom this person plays is covered, and in a row it is one. */
  const isElsewhere = $derived(saved && !uncovered.always ? isCovered(saved) : () => false);
  const steps = (all: readonly SavedMessage[]) => inSteps(all, isElsewhere);
  function uncover(id: string, open: boolean) {
    const others = [...openedSteps].filter((one) => one !== id);
    openedSteps = new Set(open ? [...others, id] : others);
  }

  /** Goes to a message. On stage, unless it is not part of what is played. */
  function show({ id, out_of_character }: SavedMessage) {
    active = id;
    // At the newest it stays there while the story goes on.
    where = beats[newest]?.lines.some((line) => line.id === id) ? undefined : id;
    reading ||= out_of_character !== null;
    const its = steps(lines).find((one) => one.lines.some((line) => line.id === id));
    spot = reading ? { key: its?.id ?? id } : undefined;
  }

  const cast = $derived(story.stage.map((piece) => shown({ character: piece })));
  $effect(() => pictures.want([saved?.picture, ...[...story.pieces.values()].map(({ picture }) => picture)]));

  // The page takes the colours of the story's picture, as the host's does, and gives them back after it.
  $effect(() => void showPicture(pictures.src(saved?.picture)));
  onDestroy(() => void showPicture(undefined));

  const lines = $derived(story.branch.filter((line) => !isDeleted(line)));
  /** Where the story goes on, by what this person was sent of it. */
  const headed = $derived(
    reading && saved ? headings(saved, story.branch, steps(lines)) : new Map<string, string>(),
  );
  /** Whether a question out of character waits. The host's AI is asked only by the host. */
  const isAsked = $derived.by(() => {
    const last = lines.findLast((line) => !isElsewhere(line));
    return !isOver && !!last?.out_of_character && isPerson(last.from);
  });
  const told = $derived(lines.findLastIndex((line) => !line.out_of_character));
  const beats = $derived(steps(lines.filter((line, index) => !line.out_of_character || index > told)));
  /** The newest that whom they play was there for. What happens elsewhere stays one step
   * on, so that nobody is taken away from what they are answering. */
  const newest = $derived(Math.max(beats.findLastIndex(({ covered }) => !covered), 0));
  const at = $derived.by(() => {
    const found = where ? beats.findIndex(({ lines }) => lines.some(({ id }) => id === where)) : -1;
    return found < 0 ? newest : found;
  });
  function turnTo(index: number) {
    where = index === newest ? undefined : beats[index]?.id;
  }
  const step = $derived(beats[at]);
  const beat = $derived(step && !step.covered ? step.lines[0] : undefined);
  const lit = $derived.by(() => {
    const last = reading ? steps(lines.slice(-1))[0] : step;
    const line = last?.covered ? undefined : last?.lines[0];
    return line && !isMine(line) ? speakerId(line.from) : undefined;
  });
  $effect(() => {
    if (story.state !== "open") return;
    const last = story.branch.at(-1);
    const isOut = isElsewhere;
    untrack(() => aloud.came(last, isOut));
  });
  const openedLines = $derived(
    new Set(
      steps(lines)
        .filter(({ id }) => openedSteps.has(id))
        .flatMap((one) => one.lines.map(({ id }) => id)),
    ),
  );
  /** Whether a message is covered on the screen right now. */
  const isHidden = (line: SavedMessage) => isElsewhere(line) && !openedLines.has(line.id);
  const troublesAfter = (id: string | null) => table.troubles.filter(({ after }) => after === id);

  const readers = $derived([
    { value: "everyone", label: "Everyone" },
    ...(hasNarrator ? [{ value: "narrator", label: "The narrator" }] : []),
  ]);
  const reads = (line: SavedMessage) =>
    line.out_of_character?.reader === "everyone" ? "everyone reads it" : "everybody who plays reads it, and the narrator too";

  async function send() {
    const typed = draft;
    if (!typed.trim() || !saved || sending) return;
    sending = true;
    const marked = typedOutOfCharacter(typed);
    const only: MessageReader = reader === "narrator" ? { only: "narrator" } : "everyone";
    const message = story.message({
      from: { persona: saved.playing },
      name: story.persona?.name ?? "",
      text: marked ?? typed.trim(),
      out_of_character: aside || marked !== undefined ? { reader: only, standing: false } : null,
    });
    // Nobody goes anywhere by what is said about the story.
    store.goes(message.id, message.out_of_character ? null : trip.way);
    const isSaved = await story.trySave([message], (now) => ({ ...now, newest: message.id }));
    if (isSaved) {
      if (!message.out_of_character) trip.sent();
      draft = draft.startsWith(typed) ? draft.slice(typed.length) : draft;
      where = undefined;
      table.stopTyping();
    }
    sending = false;
  }
  function stayHere(message: string) {
    if (table.waiting === "host away") return toast(`${company.host} is away. Try again when they are back.`);
    trip.refuse(message);
    void wish({ stay: message }, `${company.self.name} stays where they were`);
  }
  async function wish(what: Wish, said: string) {
    if (table.waiting === "host away") return toast(`${company.host} is away. The characters answer when they are back.`);
    try {
      await table.wish(what);
      toast(said);
    } catch (error) {
      toast(why(error));
    }
  }
  function call(id: string) {
    everybody = false;
    const player = playedBy.get(id);
    if (player) return toast(`${player} writes for ${story.nameOf({ persona: id })}`);
    void wish({ reply: id === "narrator" ? id : { character: id } }, `${story.nameOf(id === "narrator" ? id : { character: id })} is asked to answer`);
  }
  function edit(line: SavedMessage, text: string) {
    if (!text.trim()) deleting = line;
    else void story.edit(line.id, text.trim());
  }
  async function remove(line: SavedMessage) {
    deleting = undefined;
    try {
      await store.remove(line.id);
    } catch (error) {
      toast(why(error));
    }
  }
  async function copy(words: string) {
    await navigator.clipboard.writeText(words);
    toast("Copied");
  }
  const pictureOf = ({ picture }: SavedMessage) => {
    const src = picture && pictures.show(picture.picture);
    return src ? { src, alt: picture.description || "no description" } : undefined;
  };
</script>

{#snippet stamp()}<Stamp {...story.stamp!} />{/snippet}
{#snippet menu()}
  <IconButton icon="people" label="Who plays, {company.players.length}" aria-haspopup="dialog" onclick={() => (who = true)} />
  <IconButton icon="search" label="Search this story" aria-haspopup="dialog" onclick={() => (searching = true)} />
  {#if saved && saved.ledger.runs !== "off"}
    <IconButton icon="book" label="Ledger" aria-haspopup="dialog" onclick={() => (keeping = true)} />
  {/if}
  {#if saved?.map.on}
    <IconButton icon="place" label="Map" onclick={() => (location.hash = address.seatMap(place))} />
  {/if}
{/snippet}

{#snippet notes(id: string | null)}
  {#each troublesAfter(id) as one, index (index)}
    <StoryNote text={one.what === "unreadable" && one.name ? wroteWhat(one.name) : MISSING[one.what]} />
  {/each}
{/snippet}
{#snippet passed()}
  {#if isAsked}<StoryNote text="Waiting for {company.host} to ask for a reply." />{/if}
  {#each trip.news as { who, what } (who)}
    <StoryNote text="{story.nameOf({ character: who })} {what === 'left' ? 'leaves' : 'is here'}." />
  {/each}
  {#if trip.taken}
    {const { message, place, before } = $derived(trip.taken)}
    <StoryNote
      text="You went along to {placeInWords(place)}."
      action={mayWrite ? { label: `Stay at ${placeInWords(before)}`, onclick: () => stayHere(message) } : undefined}
    />
  {/if}
{/snippet}
{#snippet after()}
  <AloudNote {aloud} />
  {#if step}{@render notes(step.lines.at(-1)!.id)}{/if}
  {#if at >= newest}{@render passed()}{/if}
  {#if story.unsaved}<Notice look="problem">{story.unsaved}</Notice>{/if}
{/snippet}

{#snippet write()}
  {#if isOver}
    <HereNow icon="stop" text="{company.host} has ended this story." more="You can still read it, and keep a copy.">
      <Button small look="main" href={address.joined(place)}>Keep a copy</Button>
    </HereNow>
  {:else}
    <NowLine {company} owed={told >= 0 && isPerson(lines[told]!.from)} />
    {#if trip.going && !aside}
      <GoingTo
        place={placeInWords(trip.going.place)}
        people={trip.company.map(({ id, comes }) => ({ ...shown({ character: id }), comes }))}
        onchange={(who, comes) => (trip.maySplit ? trip.take(who, comes) : toast(`${company.host} keeps the group together in this story.`))}
        onstay={() => (draft = trip.stay(draft))}
      />
    {/if}
    {#if mayWrite || draft.trim()}
      <Compose
        bind:text={draft}
        bind:aside
        bind:reader
        {readers}
        asker={company.host}
        onanyone={() => {}}
        onsend={() => void send()}
        ontalk={table.goesOn ? undefined : () => void wish("talk", "They talk among themselves until somebody writes")}
        onstop={table.goesOn ? () => void wish("stop", "They are asked to stop") : undefined}
        narrator={hasNarrator && saved?.narrator.style !== "voices_everyone"
          ? { name: "narrator", next: false, onclick: () => call("narrator") }
          : undefined}
        playing={{
          ...company.self,
          onclick: () => toast(`You play ${company.self.name}. Everybody brings one person to a shared story.`),
        }}
      />
    {/if}
  {/if}
{/snippet}

{#snippet elsewhere(id: string, inside: readonly SavedMessage[])}
  <Covered
    persona={company.self.name}
    count={inside.length}
    bind:open={() => openedSteps.has(id), (open) => uncover(id, open)}
  >
    {#each inside as line (line.id)}{@render message(line)}{/each}
  </Covered>
{/snippet}

{#snippet message(line: SavedMessage)}
  <Message
    who={writer(line)}
    name={line.name || undefined}
    text={line.text}
    aside={line.out_of_character ? { readers: reads(line) } : undefined}
    picture={pictureOf(line)}
    active={line.id === (active ?? lines.at(-1)?.id)}
    onpick={() => (active = line.id)}
    onedit={isMine(line) && mayWrite ? (text) => edit(line, text) : undefined}
    oncopy={copy}
  >
    {#snippet tools()}
      <ReadAloud {aloud} line={lineOf(line)} />
      {#if isMine(line) && !isOver}
        <IconButton icon="remove" label="Delete" onclick={() => (deleting = line)} />
      {/if}
      {#if line.id === lines.at(-1)?.id && mayWrite}
        <IconButton icon="idea" label="Nudge the next reply" aria-haspopup="dialog" onclick={() => (nudging = true)} />
      {/if}
    {/snippet}
  </Message>
{/snippet}

{#if map}
  <StoryMap
    data={records}
    {vault}
    story={store.id}
    {others}
    back={address.seat(place)}
    ongo={mayWrite
      ? (name, to) => {
          draft = trip.goTo(name, to, draft);
          location.hash = address.seat(place);
        }
      : undefined}
  />
{/if}
<div class="table" hidden={map}>
{#await opened}
  <p class="quiet" role="status">Opening…</p>
{:then}
  {#if story.state === "open" && saved && reading}
    <ReadBack
      title={saved.name}
      {back}
      src={pictures.src(saved.picture)}
      stamp={saved.stamps === "shown" && story.stamp ? stamp : undefined}
      cast={hasNarrator ? [...cast, shown("narrator")] : cast}
      {menu}
      {lit}
      oncall={call}
      onbring={() => (everybody = true)}
      onscene={() => {
        reading = false;
        spot = undefined;
      }}
      {write}
    >
      <StoryLog items={steps(lines)} key={({ id }) => id} at={spot}>
        {#snippet top()}
          {#if saved.sections.length}
            {#each saved.sections as one (one.id)}<StoryNote text="{one.title ? `${one.title}: ` : ''}{one.text}" />{/each}
          {/if}
          {@render notes(null)}
        {/snippet}
        {#snippet row({ id, lines: inside, covered })}
          {#if covered}
            {@render elsewhere(id, inside)}
          {:else}
            {const said = $derived(headed.get(id))}
            {#if said}<StoryNote text={said} />{/if}
            {@render message(inside[0])}
          {/if}
          {#each inside as line (line.id)}
            {#if line.id !== lines.at(-1)?.id}{@render notes(line.id)}{/if}
          {/each}
        {/snippet}
        {#snippet end()}
          <div role="status">
            {@render notes(lines.at(-1)?.id ?? null)}
            {@render passed()}
            {#if story.unsaved}<Notice look="problem">{story.unsaved}</Notice>{/if}
          </div>
        {/snippet}
      </StoryLog>
    </ReadBack>
  {:else if story.state === "open" && saved}
    <Stage
      title={saved.name}
      {back}
      src={pictures.src(saved.picture)}
      stamp={saved.stamps === "shown" && story.stamp ? stamp : undefined}
      {cast}
      {menu}
      {lit}
      oncall={call}
      onmore={() => (everybody = true)}
      {write}
    >
      {#if step?.covered}
        <div class="cover">
          {@render elsewhere(step.id, step.lines)}
          <div class="below">
            <div class="steps">
              <Button small icon="list" onclick={() => (reading = true)}>Read back</Button>
              <IconButton icon="back" label="Earlier" disabled={at === 0} onclick={() => turnTo(at - 1)} />
              <span>{at + 1} of {beats.length}</span>
              <IconButton icon="next" label="Later" disabled={at === beats.length - 1} onclick={() => turnTo(at + 1)} />
            </div>
            {@render after()}
          </div>
        </div>
      {:else if beat}
        <Said
          who={writer(beat)}
          text={beat.text}
          aside={beat.out_of_character ? reads(beat) : undefined}
          at={at + 1}
          count={beats.length}
          onat={(to) => turnTo(to - 1)}
          onread={() => (reading = true)}
          oncopy={copy}
          after={at >= newest || troublesAfter(beat.id).length ? after : undefined}
          tools={spoken}
        />
      {:else}
        <div class="begins">
          {#each saved.sections as one (one.id)}<StoryNote text="{one.title ? `${one.title}: ` : ''}{one.text}" />{/each}
          <StoryNote text="Nothing has been said yet. Write the first line, or wait for the others." />
          {@render notes(null)}
          {@render after()}
        </div>
      {/if}
    </Stage>
  {:else if story.state !== "closed"}
    <!-- The host's browser hands over the story once it is there. -->
    <div class="quiet">
      <h1>{book.now.name || "A story"}</h1>
      <Notice title="The story is on its way">
        {table.waiting === "host away" || table.waiting === "new key"
          ? `It comes from ${company.host}’s browser, and they are away now. It opens by itself once they are back.`
          : `It comes from ${company.host}’s browser and opens by itself.`}
      </Notice>
      <div><Button href={address.start}>Your stories</Button></div>
    </div>
  {/if}
{:catch}
  <div class="quiet">
    <Notice look="problem" title="This story could not be opened">Reload the page to try again.</Notice>
  </div>
{/await}
</div>

{#snippet spoken()}
  {#if beat}<ReadAloud {aloud} line={lineOf(beat)} />{/if}
  {#if at === newest && mayWrite}{@render nudge()}{/if}
{/snippet}
{#snippet nudge()}
  <IconButton icon="idea" label="Nudge the next reply" aria-haspopup="dialog" onclick={() => (nudging = true)} />
{/snippet}

<WhoPlays {data} {company} covered={(id) => lines.some((line) => line.id === id && isHidden(line))} bind:open={who} />
<VoicesPage {aloud} shared="guest" />
<SearchStory data={records} {story} bind:open={searching} onshow={show} covered={isHidden} />
<Dialog title="Ledger" bind:open={keeping}>
  {#if keeping}<LedgerSeen {story} face={(id) => (id === saved?.playing ? { ...shown({ persona: id }), name: "You" } : shown({ character: id }))} />{/if}
</Dialog>
<Dialog title="Nudge the next reply" side bind:open={nudging}>
  <p>It counts for one reply. Whoever speaks next is told, and you see only what comes of it.</p>
  <div class="all">
    {#each nudges as { nudge, label } (nudge)}
      <Button
        small
        onclick={() => {
          nudging = false;
          void wish({ nudge }, `For the next reply: ${label}`);
        }}>{label}</Button
      >
    {/each}
  </div>
</Dialog>
<Dialog title="Everyone in the scene" side bind:open={everybody}>
  <WholeCast {cast} {lit} oncall={call} />
</Dialog>
<Dialog title="Delete this message?" bind:open={() => deleting !== undefined, (open) => open || (deleting = undefined)}>
  <p>It goes away for everybody. Copies that somebody has made, and what the AI remembered, keep it.</p>
  {#snippet actions()}
    <Button onclick={() => (deleting = undefined)}>Cancel</Button>
    <Button look="danger" onclick={() => void remove(deleting!)}>Delete it</Button>
  {/snippet}
</Dialog>

<style>
  .table:not([hidden]) {
    display: contents;
  }
  .quiet {
    display: grid;
    gap: 14px;
    max-width: 620px;
    margin: 0 auto;
    padding: 30px 20px;
  }
  .cover {
    display: grid;
    gap: 10px;
    width: min(820px, 100% - 44px);
    max-height: 60dvh;
    margin: 0 auto 8px;
    overflow-y: auto;
  }
  .below {
    padding: 6px 14px;
    border-radius: var(--r);
    background: var(--glass);
  }
  .steps {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
  }
  .all {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 14px;
  }
  @media (max-width: 640px) {
    .begins {
      padding: 0 16px;
    }
    .cover {
      width: auto;
      margin: 0 8px;
    }
  }
</style>
