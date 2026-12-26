<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Piece } from "../../protocol/Piece";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import Banner from "../../ui/Banner.svelte";
  import Button from "../../ui/Button.svelte";
  import Code from "../../ui/Code.svelte";
  import Icon from "../../ui/Icon.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Parcel from "../../ui/Parcel.svelte";
  import Portrait from "../../ui/Portrait.svelte";
  import { showPicture } from "../../ui/picture";
  import hall from "../../ui/scenes/hall.webp";
  import { toast } from "../../ui/toasts.svelte";
  import WayBack from "../../ui/WayBack.svelte";
  import { Pictures } from "../chat/pictures.svelte";
  import { ApiError, type Data } from "../data";
  import { dayText } from "../share/days";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import { togetherApi } from "./api";
  import { type Bookmark, bookmarks, type PlayerBook } from "./book";
  import { Waiting } from "./door.svelte";
  import { codeFor } from "./join";
  import { keepOwn } from "./keep";
  import { openAsPlayer, type PlayerRoom } from "./room.svelte";
  import { why } from "./words";

  let { data, vault, place }: Inside & { place: string } = $props();

  const server = untrack(() => togetherApi(vault));
  const own = untrack(() => new Pictures(data));
  let book = $state.raw<Bookmark<PlayerBook>>();
  let waiting = $state.raw<Waiting>();
  let code = $state("");
  let busy = $state(false);
  let problem = $state("");
  /** The story, once it has ended and can still be read. */
  let room = $state.raw<PlayerRoom>();
  let shown = $state.raw<{ story: SavedRoleplay; people: Piece[]; count: number; pictures: Pictures }>();
  let gone = false;
  onDestroy(() => {
    gone = true;
    waiting?.close();
    room?.close();
    own.close();
    shown?.pictures.close();
  });

  // Once it has ended, its picture is here to give the page its colours.
  $effect(() => void showPicture(shown?.pictures.src(shown.story.picture)));
  onDestroy(() => void showPicture(undefined));

  const at = $derived(waiting?.now);
  const isOver = $derived(at?.at === "in" && at.state === "ended");
  const persona = $derived(book?.now.persona);
  const host = $derived(book?.now.by || "the host");
  const title = $derived(book?.now.name || "A story");

  async function open() {
    book = (await bookmarks(data)).find((one) => one.id === place) as Bookmark<PlayerBook> | undefined;
    if (!book || gone) return;
    own.want([book.now.persona.picture]);
    if (book.now.state === "asking") code = await codeFor(book.now);
    waiting = new Waiting(server, book);
    await waiting.look();
    if (isOver) await read();
  }
  const opening = open().catch((error: unknown) => {
    if (data.problem !== "closed") problem = why(error);
  });

  async function read() {
    const opened = await openAsPlayer({ data, vault }, book!);
    if (gone) return opened.close();
    opened.table.stopFollowing();
    room = opened;
    const { store } = opened;
    const item = await store.get<SavedRoleplay>(store.id);
    if (item?.state !== "open") return;
    const found = await Promise.all(item.content.cast.map(({ piece }) => store.get<Piece>(piece)));
    const people = found.flatMap((one) => (one?.state === "open" ? [one.content] : []));
    const count = (await store.list<SavedMessage>("message", store.id)).length;
    const pictures = new Pictures(store as unknown as Data);
    pictures.want([item.content.picture, ...people.map(({ picture }) => picture)]);
    shown = { story: item.content, people, count, pictures };
  }

  async function act(what: () => Promise<void>) {
    busy = true;
    problem = "";
    try {
      await what();
    } catch (error) {
      problem = why(error);
    } finally {
      busy = false;
    }
  }
  const keep = () =>
    act(async () => {
      const { lost } = await keepOwn(data, room!.store, book!);
      book = book;
      kept = book!.now.kept;
      if (lost) toast(lost === 1 ? "One picture could not be saved" : `${lost} pictures could not be saved`);
    });
  let kept = $state<string | null>(null);
  const copy = $derived(kept ?? book?.now.kept ?? null);

  const takeBack = () =>
    act(async () => {
      const { story, me } = book!.now;
      try {
        await server.refuse({ story, player: me.player });
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "not_found") throw error;
        // Answered in the meantime. The page shows how.
        return waiting!.look();
      }
      await data.remove(place);
      toast(`You no longer ask to join ${title}`);
      location.hash = address.start;
    });
  const forget = () =>
    act(async () => {
      await data.remove(place);
      location.hash = address.start;
    });
  const erase = () =>
    act(async () => {
      const { story, me } = book!.now;
      await server.erase({ story, player: me.player });
      toast("What you wrote is deleted");
      await waiting!.look();
      erased = true;
    });
  let erased = $state(false);
</script>

{#snippet away()}
  <Button {busy} onclick={forget}>Take it off my stories</Button>
{/snippet}

<div class="page">
  {#if book}<WayBack label="Your stories" href={address.start} />{/if}
  {#await opening}
    <p role="status">Opening…</p>
  {:then}
    {#if !book}
      <h1>A story with others</h1>
      {#if problem}<Notice look="problem">{problem}</Notice>
      {:else}<Notice title="This is not here">You are not in this story, or it was taken off your stories.</Notice>{/if}
      <div class="row"><Button look="main" href={address.start}>Your stories</Button></div>
    {:else if copy}
      <Banner kind="Played with {host}" {title} src={hall} />
      <p class="ok">
        <Icon name="done" size={19} />
        Your copy is with your stories. Nobody else is in it. The others stand by, until you let an AI play them.
      </p>
      <div class="row">
        <Button look="main" href={address.play(copy)}>Open my copy</Button>
        {#if at?.at !== "in" || isOver}{@render away()}{/if}
      </div>
    {:else if at?.at === "in" && !isOver}
      <Banner kind="Played with {host}" {title} src={hall} line="You play {persona?.name}." />
      <p class="lead">You are in.</p>
      <div class="row"><Button look="main" icon="play" href={address.seat(place)}>Play</Button></div>
    {:else if at?.at === "in"}
      <Banner
        kind="Played with {host}"
        {title}
        src={shown && !shown.story.picture ? hall : shown?.pictures.src(shown.story.picture)}
        line="{host} has ended this story."
      />
      {#if at.last_day !== null}
        <p class="lead">
          You can still read it, and keep a copy as a story of your own <b>until {dayText(at.last_day)}</b>.
          After that it is gone from here.
        </p>
      {/if}
      {#if shown}
        <Parcel
          kind="Your copy"
          {title}
          cast={shown.people.map((one) => ({ name: one.name, src: shown!.pictures.src(one.picture), accent: one.accent ?? undefined }))}
          lines={[
            { text: shown.count === 1 ? "One message" : `All ${shown.count} messages, as you could read them`, on: true },
            { text: "The characters as everyone knows them", on: true },
            { text: `The Ledger, as ${persona?.name} knows it`, on: true },
            { text: "The characters’ secrets, and what the AI remembered", on: false },
          ]}
        />
      {/if}
      <div class="row">
        <Button look="main" icon="copy" {busy} disabled={!shown} onclick={keep}>Keep a copy</Button>
        <Button href={address.seat(place)}>Read it</Button>
        {@render away()}
      </div>
    {:else if at?.at === "waiting" || (!at && book.now.state === "asking")}
      <Banner kind="{host} invites you to play" {title} src={hall} />
      <div class="wait">
        <Portrait name={persona!.name} src={own.src(persona!.picture)} accent={persona!.accent ?? undefined} size="large" />
        <div>
          <h2>Waiting for {host} to let you in</h2>
          <p>
            {host} sees that <b>{book.now.called}</b> would like to play. Tell {host} this code, by phone or
            in person. It shows them that it is you.
          </p>
          <Code letters={code.replaceAll("-", "")} />
          <p class="mut">You can close this page. The story stays under Home, and opens once you are in.</p>
          <Button {busy} onclick={takeBack}>Take it back</Button>
        </div>
      </div>
    {:else if at?.at === "gone"}
      <Banner {title} src={hall} />
      {#if book.now.state === "asking"}
        <p class="lead">
          Nobody waits at this door any more. {host} did not let you in, or the link ran out. Ask for a new
          link if you would still like to join.
        </p>
      {:else}
        <p class="lead">You are no longer in this story. Coming back takes a new link.</p>
        {#if at.erase_until !== null && !erased}
          <p>
            What you wrote stays in it under {persona?.name}’s name. You can delete it until
            {dayText(at.erase_until)}. Copies, and what the AI remembered, keep it.
          </p>
        {/if}
      {/if}
      <div class="row">
        {#if book.now.state !== "asking" && at.erase_until !== null && !erased}
          <Button look="danger" {busy} onclick={erase}>Delete what I wrote</Button>
        {/if}
        {@render away()}
      </div>
    {/if}
    {#if waiting?.alone}<Notice look="warning">There is no connection to the server. This page looks again by itself.</Notice>{/if}
    {#if book && problem}<Notice look="problem">{problem}</Notice>{/if}
  {/await}
</div>

<style>
  .page {
    display: grid;
    gap: 18px;
    max-width: 760px;
  }
  .page > * {
    margin: 0;
  }
  .lead {
    font-size: 17px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .ok {
    display: flex;
    gap: 9px;
    font-size: 17px;
  }
  .ok :global(svg) {
    flex: none;
    margin-top: 4px;
    color: var(--ok);
  }
  .wait {
    display: flex;
    gap: 20px;
    padding: 8px 2px;
  }
  .wait > div {
    flex: 1;
    min-width: 0;
  }
  h2 {
    margin: 0 0 6px;
    font-size: 27px;
  }
  .mut {
    margin: 8px 0 14px;
    color: var(--mut);
    font-size: 15px;
  }
  @media (max-width: 640px) {
    .wait {
      flex-direction: column;
    }
  }
</style>
