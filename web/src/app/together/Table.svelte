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
  import { nudges } from "../chat/nudges";
  import { placeInWords } from "../chat/places.svelte";
  import { Pictures } from "../chat/pictures.svelte";
  import { isDeleted, isPerson, speakerId, Story } from "../chat/story.svelte";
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
  import type { OpenVault } from "../vault";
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
  const others = new PlayersMap(store);
  // Nobody here has said yes to a service of this person's own, so only the device itself reads.
  const aloud = untrack(
    () =>
      new Aloud({
        records: data,
        models: () => ({ speakers: [] }),
        tale: () => {
          const find = (id: string) => story.branch.find((line) => line.id === id);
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
  /** Covered messages that this person has opened. They are covered again next time. */
  let uncovered = $state.raw<ReadonlySet<string>>(new Set());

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
  /** Whether it happened without whom this person plays. */
  const isCovered = (line: SavedMessage) =>
    !line.out_of_character && !isMine(line) && line.present !== "unknown" && !line.present.known.includes(saved?.playing ?? "");
  function cover(id: string, open: boolean) {
    const next = new Set(uncovered);
    if (open) next.add(id);
    else next.delete(id);
    if (!open && aloud.now === id) aloud.stop();
    uncovered = next;
  }

  /** Goes to a message. On stage, unless it is not part of what is played. */
  function show({ id, out_of_character }: SavedMessage) {
    active = id;
    // At the newest it stays there while the story goes on.
    where = id === beats.at(-1)?.id ? undefined : id;
    reading ||= out_of_character !== null;
    spot = reading ? { key: id } : undefined;
  }

  const cast = $derived(story.stage.map((piece) => shown({ character: piece })));
  $effect(() => pictures.want([saved?.picture, ...[...story.pieces.values()].map(({ picture }) => picture)]));

  const lines = $derived(story.branch.filter((line) => !isDeleted(line)));
  const told = $derived(lines.findLastIndex((line) => !line.out_of_character));
  const beats = $derived(lines.filter((line, index) => !line.out_of_character || index > told));
  const at = $derived.by(() => {
    const found = where ? beats.findIndex((line) => line.id === where) : -1;
    return found < 0 ? beats.length - 1 : found;
  });
  const beat = $derived(beats[at]);
  const isHidden = $derived(!!beat && isCovered(beat) && !uncovered.has(beat.id));
  const lit = $derived.by(() => {
    const line = reading ? lines.at(-1) : beat;
    return line && !isMine(line) && !(isCovered(line) && !uncovered.has(line.id)) ? speakerId(line.from) : undefined;
  });
  $effect(() => {
    if (story.state !== "open") return;
    const last = story.branch.at(-1);
    untrack(() => aloud.came(last, isCovered));
  });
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
    const isSaved = await story.trySave([message], (now) => ({ ...now, newest: message.id }));
    if (isSaved) {
      draft = draft.startsWith(typed) ? draft.slice(typed.length) : draft;
      where = undefined;
      table.stopTyping();
    }
    sending = false;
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
{#snippet after()}
  <AloudNote {aloud} />
  {#if beat}{@render notes(beat.id)}{/if}
  {#if story.unsaved}<Notice look="problem">{story.unsaved}</Notice>{/if}
{/snippet}

{#snippet write()}
  {#if isOver}
    <HereNow icon="stop" text="{company.host} has ended this story." more="You can still read it, and keep a copy.">
      <Button small look="main" href={address.joined(place)}>Keep a copy</Button>
    </HereNow>
  {:else}
    <NowLine {company} owed={told >= 0 && isPerson(lines[told]!.from)} />
    {#if mayWrite || draft.trim()}
      <Compose
        bind:text={draft}
        bind:aside
        bind:reader
        {readers}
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
      ? (to) => {
          const words = `I go to ${placeInWords(to)}.`;
          draft = draft.trim() ? `${draft.trimEnd()}\n\n${words}` : words;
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
      onscene={() => (reading = false)}
      {write}
    >
      <StoryLog items={lines} key={(line) => line.id} at={spot}>
        {#snippet top()}
          {#if saved.sections.length}
            {#each saved.sections as one (one.id)}<StoryNote text="{one.title ? `${one.title}: ` : ''}{one.text}" />{/each}
          {/if}
          {@render notes(null)}
        {/snippet}
        {#snippet row(line)}
          {#if isCovered(line)}
            <Covered persona={company.self.name} bind:open={() => uncovered.has(line.id), (open) => cover(line.id, open)}>
              {@render message(line)}
            </Covered>
          {:else}{@render message(line)}{/if}
          {#if line.id !== lines.at(-1)?.id}{@render notes(line.id)}{/if}
        {/snippet}
        {#snippet end()}
          <div role="status">
            {@render notes(lines.at(-1)?.id ?? null)}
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
      {#if beat && isHidden}
        <div class="cover">
          <Covered persona={company.self.name} bind:open={() => false, (open) => cover(beat.id, open)}>{""}</Covered>
          <div class="steps">
            <IconButton icon="back" label="Earlier" disabled={at === 0} onclick={() => (where = beats[at - 1]!.id)} />
            <span>{at + 1} of {beats.length}</span>
            <IconButton icon="next" label="Later" disabled={at === beats.length - 1} onclick={() => (where = beats[at + 2] && beats[at + 1]!.id)} />
          </div>
        </div>
      {:else if beat}
        <Said
          who={writer(beat)}
          text={beat.text}
          aside={beat.out_of_character ? reads(beat) : undefined}
          at={at + 1}
          count={beats.length}
          onat={(to) => (where = to === beats.length ? undefined : beats[to - 1]!.id)}
          onread={() => (reading = true)}
          oncopy={copy}
          after={at === beats.length - 1 || troublesAfter(beat.id).length ? after : undefined}
          tools={spoken}
        />
      {:else}
        {#each saved.sections as one (one.id)}<StoryNote text="{one.title ? `${one.title}: ` : ''}{one.text}" />{/each}
        <StoryNote text="Nothing has been said yet. Write the first line, or wait for the others." />
        {@render notes(null)}
        {@render after()}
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
  {#if at === beats.length - 1 && mayWrite}{@render nudge()}{/if}
{/snippet}
{#snippet nudge()}
  <IconButton icon="idea" label="Nudge the next reply" aria-haspopup="dialog" onclick={() => (nudging = true)} />
{/snippet}

<WhoPlays {data} {company} covered={(id) => lines.some((line) => line.id === id && isCovered(line) && !uncovered.has(id))} bind:open={who} />
<VoicesPage {aloud} shared="guest" />
<SearchStory data={records} {story} bind:open={searching} onshow={show} covered={(line) => isCovered(line) && !uncovered.has(line.id)} />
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
    width: min(820px, 100% - 44px);
    max-height: 46dvh;
    margin: 0 auto;
    overflow-y: auto;
  }
  .steps {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: fit-content;
    margin: 6px auto 0;
    padding: 0 6px;
    border-radius: 6px;
    background: var(--glass);
    font-size: 14px;
  }
  .all {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 14px;
  }
  @media (max-width: 640px) {
    .cover {
      width: auto;
      margin: 0 8px;
    }
  }
</style>
