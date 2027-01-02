<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";
  import type { Kind } from "../../../protocol/Kind";
  import type { KindRef } from "../../../protocol/KindRef";
  import type { Piece } from "../../../protocol/Piece";
  import Button from "../../../ui/Button.svelte";
  import Dialog from "../../../ui/Dialog.svelte";
  import Front from "../../../ui/Front.svelte";
  import Icon from "../../../ui/Icon.svelte";
  import Notice from "../../../ui/Notice.svelte";
  import PieceList, { type PieceLine } from "../../../ui/PieceList.svelte";
  import SavedNote from "../../../ui/SavedNote.svelte";
  import SearchField from "../../../ui/SearchField.svelte";
  import SideBlock from "../../../ui/SideBlock.svelte";
  import TextField from "../../../ui/TextField.svelte";
  import { voiceClass } from "../../../ui/theme";
  import UndoButton from "../../../ui/UndoButton.svelte";
  import WordsField from "../../../ui/WordsField.svelte";
  import { Models } from "../../ai/mine.svelte";
  import { address } from "../../shell/address";
  import { opener } from "../../assistant/opener.svelte";
  import { type Inside } from "../../shell/screens";
  import KindChooser from "../kinds/KindChooser.svelte";
  import KindForm from "../kinds/KindForm.svelte";
  import { sortOf } from "../kinds/values";
  import PageNotices from "../PageNotices.svelte";
  import Paint, { type Subject } from "../Paint.svelte";
  import { Pictures } from "../pictures.svelte";
  import AskAi from "../story/AskAi.svelte";
  import { Assistant } from "../story/assistant.svelte";
  import FromCollection from "../story/FromCollection.svelte";
  import GoesTo from "../story/GoesTo.svelte";
  import OpenThing from "../story/OpenThing.svelte";
  import { Beyond } from "../beyond.svelte";
  import { isSurprise } from "../ties";
  import { isPerson, linkableOf, peopleIn, rowOf } from "../story/values";
  import { standsIn, whereItStands } from "../homes";
  import Losing from "../Losing.svelte";
  import LosingActions from "../LosingActions.svelte";
  import { type Closed, StoriesClosed, whyNotRemoved } from "../removing";
  import ForGood from "../trash/ForGood.svelte";
  import { NO_ROOM, NoRoom } from "../trash/throwing";
  import Shown from "../Shown.svelte";
  import { ThingPage } from "../thing.svelte";
  import Look from "./Look.svelte";
  import { Shelf } from "./shelf.svelte";

  let { data, thing: id }: Inside & { thing: string } = $props();

  // The shell makes a new screen for another thing.
  // svelte-ignore state_referenced_locally
  const page = new ThingPage(data, id);
  /** What can be linked, and the names of lorebooks. */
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
    void shelf.follow();
    return data.subscribe(() => (problem = data.problem));
  });
  onDestroy(() => {
    assistant.close();
    models.close();
    void page.leave(location.hash === address.likes(id));
    shelf.close();
    pictures.close();
  });

  // What was just typed goes into the store before the page can be closed.
  const hidden = () => document.visibilityState === "hidden" && void page.flush();
  const leaving = (event: BeforeUnloadEvent) => {
    if (!page.isAtRisk()) return;
    event.preventDefault();
    void page.flush();
  };

  const person = $derived(page.person);
  const book = $derived(page.book);
  const persona = $derived(page.collection === "persona");
  const what = $derived(book ? "lorebook" : "character");
  const linkable = $derived(
    [...shelf.characters, ...shelf.lore].map((piece) => linkableOf(piece, page.kinds)),
  );
  const around = $derived({
    pieces: [...shelf.characters, ...shelf.personas, ...shelf.lore],
    kinds: page.kinds,
    pictures,
    yours: shelf.personas.map(({ id }) => id),
    // Its name is a surprise everywhere but on its own page.
    covers: (one: string) => {
      const piece = page.piece(one) ?? shelf.get<Piece>(one);
      return one !== id && (piece ? isSurprise(piece) : beyond.covers(one));
    },
  });
  // svelte-ignore state_referenced_locally
  const beyond = new Beyond(data, () => around.pieces);
  $effect(() => pictures.want(person?.picture ?? null));
  const visit = (id: string) => (location.hash = address.change(id));
  const lineOf = (piece: Piece): PieceLine =>
    rowOf(piece, page.kinds, pictures.get(piece.picture));

  // Lore

  // An address can be that of one entry.
  // svelte-ignore state_referenced_locally
  let open = $state<string | undefined>(id);
  $effect(() => {
    opener.entry = open;
    return () => (opener.entry = undefined);
  });
  let query = $state("");
  let choosing = $state(false);
  let making = $state(false);

  const MOST = 60;
  /** What is open keeps its place while its name is typed. */
  const called = $derived.by(() => {
    const id = page.state === "open" ? open : undefined;
    return untrack(() => id && page.piece(id)?.name);
  });
  const sorted = $derived.by(() => {
    const name = (one: Piece) => (one.id === open ? (called ?? one.name) : one.name);
    return [...page.lore].sort((a, b) => name(a).localeCompare(name(b), undefined, { numeric: true }));
  });
  const found = $derived.by(() => {
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return sorted.filter((one) => {
      const text = [one.name, one.summary, ...one.usage.words.any].join("\n").toLocaleLowerCase();
      // What is open stays where it is, whatever it is called now.
      return one.id === open || words.every((word) => text.includes(word));
    });
  });
  const shown = $derived.by(() => {
    const first = found.slice(0, MOST);
    const opened = found.find((one) => one.id === open);
    return opened && !first.includes(opened) ? [opened, ...first] : first;
  });
  const lines = $derived(
    shown.map((piece) => ({ ...lineOf(piece), on: piece.usage.enabled })),
  );

  function add(kind: KindRef, name: string) {
    query = "";
    open = page.addLore("lore", kind, name);
  }
  const addOwn = ({ id, name }: Kind) => add({ own: id }, `New ${name}`);

  function use(id: string, enabled: boolean) {
    const usage = page.piece(id)?.usage;
    if (usage) page.editPiece(id, "lore", { usage: { ...usage, enabled } });
  }

  /** The entry that is about to be deleted. */
  let deleting = $state<Piece>();
  let asking = $state(false);
  /** Not into the trash can. */
  let forGood = $state(false);
  let busy = $state(false);
  let failed = $state("");
  /** Stories that would lose it, because they do not open. */
  let closed = $state.raw<readonly Closed[]>([]);

  async function remove() {
    const gone = deleting!.id;
    busy = true;
    failed = "";
    try {
      // The address of the entry would lead nowhere.
      const home = gone === id ? page.book?.id : undefined;
      // Only those that the window names.
      await page.remove(gone, closed.map(({ id }) => id), forGood);
      if (home) location.replace(address.change(home));
      asking = false;
    } catch (error) {
      if (error instanceof StoriesClosed) closed = [...closed, ...error.stories];
      else failed = error instanceof NoRoom ? NO_ROOM : whyNotRemoved(error);
    } finally {
      busy = false;
    }
  }

  // Lorebooks of a character

  let bringing = $state(false);
  const books = $derived(person?.voice?.books ?? []);

  function setBooks(books: string[]) {
    if (person?.voice) page.editPiece(id, `${id}/books`, { voice: { ...person.voice, books } });
  }

  let looking = $state(false);

  /** Among the templates, or with the stories that it was made for. */
  const homes = $derived(shelf.homes ?? []);
  const whereNow = $derived(`${whereItStands(page.book?.id ?? id, shelf.homes)}. Not among your templates.`);
  const stands = $derived.by(() => {
    const template = !page.isForStory(id);
    if (!person || persona || (template && !standsIn(id, homes).length)) return undefined;
    return { template, line: whereNow, onmove: () => page.standAs(!template, id) };
  });
  const keepIt = (id: string) => void page.standAs(true, id).catch(() => (page.failed = true));

  /** What was just typed goes along too. */
  async function begin() {
    await page.flush();
    location.hash = address.newStory(id);
  }

  // Pictures

  let painting = $state<string>();

  const people = $derived(
    peopleIn([...shelf.characters, ...shelf.personas, ...shelf.lore], page.kinds),
  );

  function subjectOf(of: string): Subject {
    const piece = page.piece(of);
    const person = !!piece && (piece.voice !== null || isPerson(piece, page.kinds));
    return {
      title: `A picture for ${piece?.name || "this"}`,
      shape: person ? "arch" : "wide",
      now: pictures.get(piece?.picture ?? null),
      describe: async (signal) => {
        // Before that it is not known who has to stay out of it.
        await shelved;
        return assistant.describe(of, people, signal);
      },
      people,
    };
  }

  async function keep(of: string, picture: Uint8Array) {
    await page.savePicture(of, picture);
    pictures.want(page.piece(of)?.picture ?? null);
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
      {persona}
      {linkable}
      {around}
      mindmap={address.mindmap(piece.id)}
      onpicture={(id) => (painting = id)}
      onvisit={visit}
      onopen={person ? undefined : (id) => (open = id)}
    >
      {#snippet more()}
        {#if !person}
          <SideBlock title="In this lorebook">
            <Button
              small
              icon="remove"
              onclick={() => {
                deleting = piece;
                forGood = false;
                failed = "";
                closed = [];
                asking = true;
              }}>Delete this entry</Button
            >
          </SideBlock>
        {:else if !persona}
          <SideBlock title="Tags">
            {#snippet undo()}{@render back(`${line.id}/tags`, "the tags")}{/snippet}
            <WordsField
              label="Tags"
              placeholder="Add a tag"
              hint="To find them in your collection. No AI reads these."
              words={piece.tags}
              onchange={(tags) => page.editPiece(piece.id, `${piece.id}/tags`, { tags })}
            />
          </SideBlock>
          {#if piece.voice}
            <SideBlock title="Their lorebooks">
              {#snippet undo()}{@render back(`${line.id}/books`, "their lorebooks")}{/snippet}
              <p class="mut">They come along into every story that this character is in.</p>
              <ul>
                {#each books as one (one)}
                  {const name = $derived(shelf.whole(one)?.book.name || "A lorebook")}
                  <li>
                    <a href={address.change(one)}>{name}</a>
                    <Button
                      small
                      aria-label="Take away: {name}"
                      onclick={() => setBooks(books.filter((other) => other !== one))}>Take away</Button
                    >
                  </li>
                {/each}
              </ul>
              <Button small icon="book" onclick={() => (bringing = true)}>Give them a lorebook</Button>
            </SideBlock>
          {/if}
        {/if}
      {/snippet}
    </OpenThing>
  {/if}
{/snippet}

{#snippet kept(id: string)}
  {#if page.isForStory(id)}
    <div class="row">
      <p class="mut"><Shown text={whereNow} /></p>
      <Button small icon="pin" onclick={() => keepIt(id)}>Keep in Yours</Button>
    </div>
  {/if}
{/snippet}

{#if page.state === "opening"}
  <p class="unseen" role="status">Opening it…</p>
{:else if page.state === "open" && (person || book)}
  <div class="page">
    {#if person}
      {const line = $derived(lineOf(person))}
      <div class="who">
        <Front
          title={person.name || "No name"}
          line={persona ? "Whom you play" : person.summary}
          src={line.src}
          tall
          back={{ label: "Yours", href: address.collection }}
        >
          {#if person.voice && !persona}
            <Button look="main" icon="play" onclick={begin}>Begin a story</Button>
          {/if}
          <Button onclick={() => (opener.open = true)}>Ask Keeper</Button>
          <Button onclick={() => (looking = true)}>{persona ? "Read or delete" : "Share, save or delete"}</Button>
        </Front>
        <div class="about">
          <PageNotices {data} {page} {problem} {id} {what} />
          {@render kept(id)}
          <h2 class="unseen">About them</h2>
          <div class={["sheet", voiceClass(line.accent)]}>{@render unfold(line)}</div>
        </div>
      </div>
    {:else if book}
      <a class="back" href={address.collection}><Icon name="back" size={16} />Yours</a>
      <div class="top">
        <h1>{book.name || "No name"}</h1>
        <SavedNote waiting={page.waiting()} />
      </div>
      <PageNotices {data} {page} {problem} id={book.id} {what} />
      {@render kept(book.id)}
      {const stories = $derived(page.storiesWith(book.id))}
      {#if stories}
        <Notice>
          {stories === 1 ? "One story uses this. Changes show there too." : `Used in ${stories} stories. Changes show in all of them.`}
        </Notice>
      {/if}
      <div class="book">
        <TextField
          label="Name of the lorebook"
          bind:value={() => book.name, (name) => page.editBook("book", { name }, true)}
        />
        <TextField
          label="In one line"
          hint="For you, to find it again."
          bind:value={() => book.summary, (summary) => page.editBook("book", { summary }, true)}
        />
        {@render back("book", "the name and the line")}
      </div>
      <h2>What is in it</h2>
      <div class="row">
        <Button small icon="add" onclick={() => add({ built_in: "place" }, "New place")}>New place</Button>
        <Button small icon="add" onclick={() => add({ built_in: "event" }, "New event")}>New event</Button>
        <Button small icon="add" onclick={() => add({ built_in: "rule" }, "New rule")}>New rule</Button>
        <Button small icon="add" onclick={() => (choosing = true)}>Something else</Button>
        {@render back("lore", "the last change to this list")}
      </div>
      {#if page.lore.length > 8}
        <SearchField label="Search this lorebook" bind:value={query} />
      {/if}
      <p class="mut" role="status">
        {#if !page.lore.length}Nothing yet.
        {:else if found.length > MOST}
          {found.length.toLocaleString()} found. Showing the first {MOST}. Type more to narrow it.
        {:else if query.trim()}{found.length} of {page.lore.length} found{/if}
      </p>
      <PieceList
        label="In this lorebook"
        items={lines}
        bind:open
        onnear={(id) => pictures.want(page.piece(id)?.picture ?? null)}
        onswitch={use}
        opened={unfold}
      />
    {/if}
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
    >
      {#snippet writes()}<GoesTo {assistant} />{/snippet}
    </Paint>
  {/if}
  <AskAi {assistant} {page} />
  {#if looking && person}
    {const theirs = $derived(books.flatMap((one) => shelf.whole(one) ?? []))}
    <Look
      {data}
      piece={person}
      book={theirs[0]}
      moreBooks={theirs.length > 1}
      {persona}
      src={pictures.get(person.picture)}
      known={[...shelf.characters, ...shelf.personas, ...shelf.lore]}
      uses={() => shelf.uses(id)}
      {stands}
      whole
      onclose={() => (looking = false)}
    />
  {/if}
  {#if bringing}
    <FromCollection
      {data}
      what="lorebook"
      have={books}
      onclose={() => (bringing = false)}
      onpick={async (ids) => setBooks([...books, ...ids])}
    />
  {/if}
  {#if choosing}
    <KindChooser
      kinds={page.kinds.filter(({ starts_with }) => sortOf(starts_with) !== "speaks")}
      onclose={() => (choosing = false)}
      onpick={(kind, name) => add({ built_in: kind }, name)}
      onown={addOwn}
      onnew={() => (making = true)}
    />
  {/if}
  {#if making}
    <KindForm
      kinds={page.own}
      onclose={() => (making = false)}
      onmade={(kind) => sortOf(kind.starts_with) !== "speaks" && addOwn(kind)}
    />
  {/if}
  {#if deleting}
    <Dialog bind:open={asking} title="Delete {deleting.name || 'this entry'}?" onclose={() => (deleting = undefined)}>
      <p>Stories that use it keep a copy of their own, and no other can use it any more.</p>
      <ForGood bind:checked={forGood} disabled={busy} />
      {#if closed.length}<Losing stories={closed} name={deleting.name || "this entry"} />{/if}
      {#if failed}<Notice look="problem">{failed}</Notice>{/if}
      {#snippet actions()}
        {#if closed.length}
          {#key closed}<LosingActions {busy} onkeep={() => (asking = false)} ondelete={remove} />{/key}
        {:else}
          <Button onclick={() => (asking = false)}>Keep it</Button>
          <Button look="danger" {busy} onclick={remove}>{forGood ? "Delete for good" : "Delete it"}</Button>
        {/if}
      {/snippet}
    </Dialog>
  {/if}
{:else if page.state !== "closed"}
  <div class="page">
    <h1>
      {#if page.state === "gone"}This is gone
      {:else if page.state === "absent"}This is not on this device yet
      {:else}This does not open{/if}
    </h1>
    <p>
      {#if page.state === "gone"}It was deleted, or the link is from another account.
      {:else if page.state === "absent"}
        The server does not answer. It opens here by itself once it arrives.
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
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    max-width: 1080px;
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    justify-self: start;
  }
  .top,
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
  }
  h1 {
    overflow-wrap: anywhere;
  }
  .who,
  .about {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 16px;
  }
  /* On a computer the picture stands beside what is written. */
  @media (min-width: 1000px) {
    .who {
      grid-template-columns: 280px minmax(0, 1fr);
      align-items: start;
      gap: 32px;
    }
    .who :global(.front.front) {
      --side: 0px;
      --above: 0px;
      --into: 0px;
      --veil: none;
      position: sticky;
      top: 0;
      align-content: start;
    }
    .who :global(.front .art) {
      height: min(420px, 50vh);
      border-radius: var(--r-pic);
    }
    .who :global(.front .name) {
      margin-top: 14px;
    }
  }
  .book {
    display: grid;
    gap: 16px;
    max-width: 620px;
  }
  .mut {
    margin: 0;
    color: var(--mut);
    font-size: 14px;
  }
  ul {
    display: grid;
    margin: 8px 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 0;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
    overflow-wrap: anywhere;
  }
</style>
