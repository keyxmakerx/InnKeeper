<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import { checkPublish, EngineError } from "../../engine";
  import type { LibraryItem } from "../../protocol/LibraryItem";
  import type { LibraryLevel } from "../../protocol/LibraryLevel";
  import Button from "../../ui/Button.svelte";
  import LongList from "../../ui/LongList.svelte";
  import Notice from "../../ui/Notice.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import SearchField from "../../ui/SearchField.svelte";
  import Segments from "../../ui/Segments.svelte";
  import Select from "../../ui/Select.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import WordsField from "../../ui/WordsField.svelte";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import { common } from "./catalogue";
  import Differences from "./Differences.svelte";
  import { Own as Owned } from "./holdings.svelte";
  import Labels from "./Labels.svelte";
  import type { Library } from "./library.svelte";
  import { differences, partsOf, withoutAdultAge } from "./lines";
  import { type Link, saveLink } from "./notes";
  import PenNames from "./PenNames.svelte";
  import { findPrivate, type Found } from "./private";
  import {
    asPublish,
    booksOf,
    type Draft,
    draft,
    find,
    frontOf,
    makersOf,
    type Own,
    PictureProblem,
    published,
    type Ready,
    redrawAll,
    Sender,
    sourceOf,
    tidy,
  } from "./publish";
  import StoryView from "./StoryView.svelte";
  import { isAbove, levelNames, levels, levelsAbout, whyNotPublished } from "./words";

  type Props = {
    library: Library;
    email: string;
    /** The item to update. Without it, a new one is published. */
    update?: string | undefined;
  };
  let { library, email, update }: Props = $props();

  // One page for one item and one store.
  // svelte-ignore state_referenced_locally
  const owned = new Owned(library.data);
  // svelte-ignore state_referenced_locally
  const sender = new Sender(library.api);
  onDestroy(() => {
    owned.close();
    letGo();
    void sender.discard();
  });

  let failed = $state("");
  let before = $state.raw<LibraryItem>();
  let link = $state.raw<Link>();
  let opened = $state(false);

  async function open() {
    failed = "";
    try {
      await Promise.all([owned.open(), library.refreshMine()]);
      if (update) {
        before = await library.api.item(update);
        link = library.notes.links.find(({ item }) => item === update);
        const source = link && find(link.source, owned.all);
        if (source) choose(source);
      }
      opened = true;
    } catch (error) {
      failed = library.say(error);
    }
  }
  onMount(open);

  const mine = $derived(library.mine);
  const correction = $derived(mine?.corrections.find(({ id }) => id === update));

  // What to publish

  let own = $state.raw<Own>();
  let part = $state<Own["kind"]>("character");
  let query = $state("");
  const places = [
    { value: "character", label: "Characters" },
    { value: "story", label: "Stories" },
    { value: "scene", label: "Scenes" },
    { value: "lorebook", label: "Lorebooks" },
  ] as const;
  /** An item stays what it is. A story becomes a scene. */
  const offered = $derived(
    places.filter(({ value }) => !before || (value === "story" ? "scene" : value) === before.entry.kind),
  );
  const from = $derived(offered.some(({ value }) => value === part) ? part : offered[0]!.value);
  const nameOf = (one: Own) => (one.kind === "lorebook" ? one.content.book : one.content).name;
  const aboutOf = (one: Own) => (one.kind === "lorebook" ? one.content.book : one.content).summary;
  const choices = $derived.by((): Own[] => {
    const { characters, scenes, stories, books } = owned.all;
    const all: Own[] =
      from === "character"
        ? characters.map((content) => ({ kind: from, content }))
        : from === "scene"
          ? scenes.map((content) => ({ kind: from, content }))
          : from === "story"
            ? stories.map((content) => ({ kind: from, content }))
            : books.map((content) => ({ kind: from, content }));
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((one) => {
      const text = `${nameOf(one)}\n${aboutOf(one)}`.toLocaleLowerCase();
      return words.every((word) => text.includes(word));
    });
  });

  // How it stands in the library

  let creator = $state("");
  let naming = $state(false);
  /** Nothing is chosen for the creator. */
  let level = $state<LibraryLevel | "">("");
  let themes = $state<string[]>([]);
  let adults = $state(false);
  let name = $state("");
  let summary = $state("");
  let tags = $state<string[]>([]);
  let books = $state<string[]>([]);
  let note = $state("");
  /** The words that the item has without a change here. */
  let plain = { name: "", summary: "", tags: [] as string[] };
  let tagsLeftOut = $state<string[]>([]);

  function choose(next: Own) {
    problem = "";
    let made: Draft;
    try {
      made = draft(next, owned.all, [], {});
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      problem = whyNotPublished(error.problem);
      return;
    }
    const front = frontOf(made.story);
    plain = { name: front.name, summary: front.summary, tags: front.tags };
    tagsLeftOut = made.tagsLeftOut;
    const words = link?.words ?? {};
    name = words.name ?? plain.name;
    summary = words.summary ?? plain.summary;
    tags = [...(words.tags ?? plain.tags)];
    const offered = booksOf(next, owned.all).map(({ book }) => book.id);
    books = (link?.books ?? []).filter((id) => offered.includes(id));
    creator = before?.entry.creator.id ?? (mine?.creators.length === 1 ? mine.creators[0]!.id : "");
    if (before) {
      const { entry } = before;
      level = entry.level;
      const theirs = entry.themes.filter((theme) => !correction?.themes.includes(theme));
      // The rule for Edge counts the creator's own.
      themes = theirs.length ? theirs : [...entry.themes];
    }
    own = next;
  }

  const attached = $derived(own ? booksOf(own, owned.all) : []);
  const makers = $derived(
    own
      ? makersOf(own, owned.all, books).filter((one) => !mine?.creators.some(({ name }) => name === one))
      : [],
  );
  const highest = $derived(mine?.highest_level ?? "edge");
  const levelOptions = $derived(
    levels
      .filter((one) => !isAbove(one, highest))
      .map((value) => ({ value, label: levelNames[value], about: levelsAbout[value] })),
  );
  const explicit = $derived(level === "nsfw" || level === "edge");
  /** What others at this level wrote, as far as the reader's own choices show it. */
  const suggested = $derived(
    common(library.shown.filter((one) => one.level === level).map((one) => one.themes))
      .filter((one) => !themes.includes(one))
      .slice(0, 12),
  );
  const missing = $derived(
    !creator
      ? "Pick a pen name first."
      : !level
        ? "Pick who it is for first."
        : level === "edge" && !themes.length
          ? "Name at least one theme first."
          : explicit && !adults
            ? "Say that everyone in it is an adult first."
            : "",
  );

  const changedWords = (): Link["words"] => ({
    ...(name.trim() !== plain.name && { name: name.trim() }),
    ...(summary.trim() !== plain.summary && { summary: summary.trim() }),
    ...(tags.join("\n") !== plain.tags.join("\n") && { tags: [...tags] }),
  });

  // The last look

  let ready = $state.raw<Ready>();
  let urls = $state.raw<string[]>([]);
  let busy = $state(false);
  let problem = $state("");
  let found = $state.raw<Found[]>();
  let couldNotLook = $state(false);
  let evenSo = $state(false);
  let top = $state<HTMLElement>();

  const parts = $derived(ready ? partsOf(ready.draft.story) : []);
  const changes = $derived.by(() => {
    if (!ready?.before) return undefined;
    const { story, pictures } = ready.before;
    const current = ready;
    return differences(
      { parts: partsOf(story), pictures },
      { parts, pictures: current.draft.pictures.map((id) => published(current, id) ?? id) },
    );
  });
  const labels = (one: { level: LibraryLevel; themes: string[] }) =>
    [levelNames[one.level], ...one.themes].join(", ");

  function letGo() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls = [];
  }

  async function lookOver() {
    if (!own || !level || missing) return;
    problem = "";
    busy = true;
    try {
      const made = draft(own, owned.all, books, changedWords(), link?.numbers);
      const next: Ready = {
        creator,
        level,
        themes: level === "sfw" ? [] : [...themes],
        note: note.trim(),
        draft: made,
        drawn: new Map(),
        known: link?.pictures ?? {},
        ...(before && { before }),
      };
      // The rule holds for the level that readers will see.
      if (explicit || (correction?.level && correction.level !== "sfw")) {
        const young = withoutAdultAge(made.story);
        if (young.length) {
          problem = `At this level everyone needs an age of 18 or over. Write it down for: ${young.join(", ")}.`;
          return;
        }
      }
      checkPublish(asPublish(next));
      const drawn = await redrawAll(library.data, made.pictures);
      letGo();
      urls = made.pictures.map((id) => URL.createObjectURL(new Blob([drawn.get(id)!])));
      ready = { ...next, drawn };
      evenSo = false;
      found = undefined;
      couldNotLook = false;
      const looking = ready;
      findPrivate(library.data, email, partsOf(made.story)).then(
        (all) => {
          if (ready === looking) found = all;
        },
        () => {
          if (ready === looking) couldNotLook = true;
        },
      );
      await tick();
      document.querySelector("main")?.scrollTo(0, 0);
      top?.focus();
    } catch (error) {
      if (error instanceof EngineError) problem = whyNotPublished(error.problem);
      else if (error instanceof PictureProblem) {
        problem = {
          offline: "A picture could not be fetched. Try again when you have a connection.",
          unreadable: "One of the pictures cannot be read. Replace it or take it out.",
          too_large: "One of the pictures is too large. Use a smaller one.",
        }[error.code];
      } else throw error;
    } finally {
      busy = false;
    }
  }

  function back() {
    ready = undefined;
    letGo();
  }

  async function send() {
    if (!ready || !own) return;
    busy = true;
    problem = "";
    const sent = ready;
    try {
      const { id, pictures } = await sender.send(sent);
      // Kept with the user's encrypted data, and never sent.
      await saveLink(library.data, {
        item: id,
        source: sourceOf(own),
        books,
        numbers: sent.draft.numbers,
        pictures,
        words: changedWords(),
      });
      toast(sent.before ? "The update is in the library." : "It is in the library.");
      await library.refresh();
      location.hash = address.libraryItem(id);
    } catch (error) {
      problem = library.say(error, {
        bad_request: "The server did not take it. Go back, look at the level and themes, and try again.",
        forbidden: `Whoever runs this server has stopped you from publishing, or takes nothing above ${levelNames[highest]}.`,
        conflict: "It was updated from somewhere else in the meantime. Leave this page and start again.",
        too_large: "There is no room for it. You can have 500 things and 512 MB in the library.",
        rate_limited: "That was a lot for one day. Try again tomorrow.",
        not_found: before
          ? "It is no longer in the library, so it cannot be updated."
          : "The pen name is gone. Go back and pick another.",
      });
    } finally {
      busy = false;
    }
  }

  const foundWords = {
    email: "Your email address, or a part of it",
    persona: "The name of someone you play",
    chat: "A passage that also stands in one of your chats",
  };
</script>

<div class="page">
  <div>
    {#if ready}<Button small icon="back" onclick={back}>Change something</Button>
    {:else if own && !(link && before)}
      <Button small icon="back" onclick={() => (own = undefined)}>Pick something else</Button>
    {:else}<Button small icon="back" href={address.libraryYours}>What you published</Button>{/if}
  </div>
  <h1 bind:this={top} tabindex="-1">
    {#if ready}Look it over{:else if update}Update{#if before}
        <Shown text={before.entry.name} />{/if}{:else}Publish{/if}
  </h1>

  {#if failed}
    <Notice look="problem">{failed} <Button small onclick={open}>Try again</Button></Notice>
  {:else if !opened || !mine}<p role="status">Opening…</p>
  {:else if mine.stopped}
    <Notice look="warning" title="You cannot publish">
      Whoever runs this server has stopped you from publishing.
    </Notice>
  {:else if before && isAbove(before.entry.level, highest)}
    <Notice look="warning" title="This cannot be updated">
      This server now takes nothing above {levelNames[highest]}, and this is marked
      {levelNames[before.entry.level]}. It can stay as it is or be withdrawn.
    </Notice>
  {:else if !own}
    <p>
      {#if before}
        This browser does not know what it was made from, or that was deleted. Pick what the new
        version should be made from.
      {:else}
        Pick something you made. You see all of it before anything is sent, and everyone with an
        account here can read it afterwards.
      {/if}
    </p>
    <div class="find">
      {#if offered.length > 1}
        <Segments label="What to publish" options={offered} bind:value={() => from, (value) => (part = value)} />
      {/if}
      <div class="search"><SearchField label="Search what you have" bind:value={query} /></div>
    </div>
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    {#if from === "story"}
      <p class="quiet">
        A story is published as a scene for others to begin. What was written while playing it, whom
        you play and your AI settings stay with you.
      </p>
    {/if}
    {#if choices.length}
      <LongList label="What you have" items={choices} key={(one) => sourceOf(one).id} rowHeight={68}>
        {#snippet row(one)}
          <button class="pick" type="button" onclick={() => choose(one)}>
            <span class="name">{nameOf(one) || "Untitled"}</span>
            <span class="line">{aboutOf(one)}</span>
          </button>
        {/snippet}
      </LongList>
    {:else}<p role="status">Nothing here{query ? " with these words" : ""}.</p>{/if}
  {:else if !ready}
    <form
      onsubmit={(event) => {
        event.preventDefault();
        void lookOver();
      }}
    >
      {#if makers.length}
        <Notice look="warning" title="Someone else had a hand in it">
          It says that it was made by <Shown text={makers.join(", ")} />. Publish it only if they agree.
          Their name is not shown in the library.
        </Notice>
      {/if}

      <section aria-labelledby="who">
        <h2 id="who">Who it is from</h2>
        {#if before}
          <p><Shown text={before.entry.creator.name} /></p>
        {:else}
          {#if mine.creators.length}
            <Select
              label="Pen name"
              options={[
                ...(creator ? [] : [{ value: "", label: "Pick a name", disabled: true }]),
                ...mine.creators.map(({ id, name }) => ({ value: id, label: name })),
              ]}
              bind:value={creator}
            />
          {/if}
          {#if !naming && mine.creators.length && mine.creators.length < 5}
            <div><Button small icon="add" onclick={() => (naming = true)}>New pen name</Button></div>
          {/if}
        {/if}
      </section>

      <section aria-labelledby="level">
        <h2 id="level">Who it is for</h2>
        {#if correction?.level}
          <Notice>
            Whoever runs this server marked it {levelNames[correction.level]}. Readers see at least that
            level, whatever you pick.
          </Notice>
        {/if}
        <OptionCards
          label="Who it is for"
          options={levelOptions}
          bind:value={level as LibraryLevel}
          onchange={() => (adults = false)}
        />
        {#if highest !== "edge"}
          <p class="quiet">This server takes nothing above {levelNames[highest]}.</p>
        {/if}
        {#if explicit}
          <WordsField
            label={level === "edge" ? "Themes, at least one" : "Themes, if there are any to warn about"}
            hint="What it is about, in your own words, so that people can avoid it. Press Enter after each one."
            placeholder="Add a theme"
            words={themes}
            onchange={(words) => (themes = tidy(words).slice(0, 12))}
          />
          <Labels
            label="Used by others. The same word lets people hide it:"
            words={suggested}
            onpick={(word) => (themes = tidy([...themes, word]).slice(0, 12))}
          />
          <Switch look="box" label="Everyone in it is 18 or older" bind:checked={adults} />
        {/if}
      </section>

      <section aria-labelledby="front">
        <h2 id="front">What people see first</h2>
        <p class="quiet">Changes here are for the library only. What you have stays as it is.</p>
        <TextField label="Name" maxlength={100} autocomplete="off" bind:value={name} />
        <TextField label="In one line" maxlength={300} autocomplete="off" bind:value={summary} />
        <WordsField
          label="Tags"
          placeholder="Add a tag"
          words={tags}
          onchange={(words) => (tags = tidy(words).slice(0, 12))}
        />
        {#if tagsLeftOut.length}
          <p class="quiet">
            The library has no spelling or no room for these tags: <Shown text={tagsLeftOut.join(", ")} />.
          </p>
        {/if}
      </section>

      {#if attached.length}
        <section aria-labelledby="lore">
          <h2 id="lore">Lorebooks to put in</h2>
          {#each attached as { book, pieces } (book.id)}
            <Switch
              look="box"
              label={book.name || "Untitled"}
              hint={pieces.length === 1 ? "1 entry of lore" : `${pieces.length} entries of lore`}
              bind:checked={
                () => books.includes(book.id),
                (on) => (books = on ? [...books, book.id] : books.filter((id) => id !== book.id))
              }
            />
          {/each}
        </section>
      {/if}

      {#if before}
        <TextArea
          label="What is new"
          hint="People who took a copy see this. It can stay empty."
          maxlength={500}
          rows={3}
          bind:value={note}
        />
      {/if}

      {#if problem}<Notice look="problem">{problem}</Notice>{/if}
      <div class="buttons">
        <Button type="submit" look="main" {busy} disabled={missing !== ""}>Look it over</Button>
        {#if missing}<span class="quiet">{missing}</span>{/if}
      </div>
    </form>
    {#if naming || (!before && !mine.creators.length)}
      <section aria-label="New pen name">
        <PenNames
          {library}
          ondone={({ id }) => {
            creator = id;
            naming = false;
          }}
          {...naming && { oncancel: () => (naming = false) }}
        />
      </section>
    {/if}
  {:else}
    <p>
      This is all that will be sent, and nothing has been sent yet. Afterwards everyone with an account
      here can read and copy it, and so can whoever runs this server.
    </p>

    {#if !found && !couldNotLook}
      <p role="status">Looking for your private things in it…</p>
    {:else if couldNotLook}
      <Notice look="warning">
        Your chats could not be searched, so look for private things yourself.
      </Notice>
    {:else if found?.length}
      <Notice look="warning" title="Is this meant to be in it?">
        <ul class="found">
          {#each found.slice(0, 50) as { what, words, at }, n (n)}
            <li>
              <strong>{foundWords[what]}</strong>, in <Shown text={at} />:
              <q><Shown text={words.length > 300 ? `${words.slice(0, 300)}…` : words} /></q>
            </li>
          {/each}
        </ul>
        {#if found.length > 50}<p>And {found.length - 50} more.</p>{/if}
      </Notice>
    {:else}
      <p role="status" class="quiet">
        Your email, the names you play under and passages from your chats were not found in it.
      </p>
    {/if}
    {#if ready.draft.leftOut.length}
      <Notice>
        These stay with you, because no AI may read them: <Shown text={ready.draft.leftOut.join(", ")} />.
      </Notice>
    {/if}

    <dl>
      <div><dt>From</dt><dd><Shown
            text={before?.entry.creator.name ?? mine.creators.find(({ id }) => id === creator)?.name ?? ""}
          /></dd></div>
      <div>
        <dt>Marked as</dt>
        <dd>{levelNames[ready.level]}</dd>
      </div>
      {#if ready.themes.length}
        <div><dt>Themes</dt><dd><Shown text={ready.themes.join(", ")} /></dd></div>
      {/if}
      {#if ready.before && ready.note}
        <div><dt>What is new</dt><dd><Shown text={ready.note} /></dd></div>
      {/if}
    </dl>

    {#if changes && ready.before}
      <section aria-labelledby="changes">
        <h2 id="changes">What changes</h2>
        {#if labels(ready.before.entry) !== labels(ready)}
          <p>
            Was marked <Shown text={labels(ready.before.entry)} />. Becomes <Shown text={labels(ready)} />.
          </p>
        {/if}
        {#if changes.length}<Differences all={changes} />
        {:else}<p>Nothing in the texts, the settings or the pictures.</p>{/if}
      </section>
    {/if}

    <section aria-labelledby="all">
      <h2 id="all">All of it</h2>
      <StoryView {parts} whole picture={(number) => urls[number]} />
    </section>

    {#if found?.length || couldNotLook}
      <Switch look="box" label="I have looked, and it can be public" bind:checked={evenSo} />
    {/if}
    {#if problem}<Notice look="problem">{problem}</Notice>{/if}
    <div class="buttons">
      <Button onclick={back}>Change something</Button>
      <Button
        look="main"
        icon="share"
        {busy}
        disabled={(!found && !couldNotLook) || ((couldNotLook || found!.length > 0) && !evenSo)}
        onclick={send}
      >
        {ready.before ? "Publish the update" : "Publish"}
      </Button>
    </div>
    <p class="quiet">
      You can withdraw it later. Copies that people took by then stay theirs.
    </p>
  {/if}
</div>

<style>
  .page,
  form,
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  .page {
    max-width: 760px;
  }
  form {
    gap: 30px;
  }
  h1,
  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  h1:focus {
    outline: none;
  }
  .find,
  .buttons {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }
  .search {
    flex: 1 1 240px;
  }
  .quiet {
    max-width: 68ch;
    color: var(--mut);
    font-size: 14px;
  }
  .pick {
    display: grid;
    align-content: center;
    width: 100%;
    height: 62px;
    padding: 0 12px;
    border-bottom: 1px solid var(--edge);
    text-align: left;
  }
  .pick:hover {
    background: var(--soft);
  }
  .name {
    font: 700 18px/1.2 var(--head);
  }
  .name,
  .line {
    overflow: hidden;
    max-width: 100%;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .line {
    color: var(--mut);
    font-size: 14px;
  }
  .found {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-wrap: anywhere;
  }
  dl {
    display: grid;
    gap: 6px;
    margin: 0;
  }
  dl div {
    display: flex;
    gap: 10px;
  }
  dt {
    flex: 0 0 100px;
    color: var(--mut);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
