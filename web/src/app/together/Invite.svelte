<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { openRoleplay } from "../../engine/saved";
  import type { Piece } from "../../protocol/Piece";
  import type { SavedMessage } from "../../protocol/SavedMessage";
  import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Icon from "../../ui/Icon.svelte";
  import ModelTag from "../../ui/ModelTag.svelte";
  import Notice from "../../ui/Notice.svelte";
  import OptionCards from "../../ui/OptionCards.svelte";
  import Panel from "../../ui/Panel.svelte";
  import TextArea from "../../ui/TextArea.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { showPicture } from "../../ui/picture";
  import { toast } from "../../ui/toasts.svelte";
  import WayBack from "../../ui/WayBack.svelte";
  import { Models } from "../ai/mine.svelte";
  import Drafted from "../characters/Drafted.svelte";
  import { marked } from "../characters/drafted";
  import Shown from "../characters/Shown.svelte";
  import { Pictures } from "../chat/pictures.svelte";
  import { changedHere } from "../chat/sources";
  import { Tree } from "../chat/tree";
  import { ApiError } from "../data";
  import { address } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import Adults from "./Adults.svelte";
  import { togetherApi } from "./api";
  import type { HostBook, OpenLink } from "./book";
  import { MOST_REPLIES, openTable } from "./desk";
  import Door from "./Door.svelte";
  import { takeBack } from "./keep";
  import Links from "./Links.svelte";
  import { finish, type HostRoom, openAsHost, sharedAs } from "./room.svelte";
  import Sexual from "./Sexual.svelte";
  import { type Described, describe, servicesFor } from "./services";
  import WhoIsIn from "./WhoIsIn.svelte";
  import { ADMIN, LONGEST_NAME, LONGEST_SO_FAR, why } from "./words";

  let { data, vault, story: id }: Inside & { story: string } = $props();

  const models = untrack(() => new Models(data));
  const pictures = untrack(() => new Pictures(data));
  let room = $state.raw<HostRoom>();
  let book = $state.raw<HostBook>();
  let story = $state.raw<SavedRoleplay>();
  let people = $state.raw<{ collection: "character" | "persona"; piece: Piece }[]>([]);
  let messages = $state.raw<SavedMessage[]>([]);
  let problem = $state("");
  let busy = $state(false);
  let gone = false;
  onDestroy(() => {
    gone = true;
    room?.close();
    models.close();
    pictures.close();
  });

  async function read() {
    const item = await data.get<SavedRoleplay>(id);
    if (item?.state !== "open") throw new ApiError("not_found");
    const { newest } = item.content;
    if (newest) await data.fetchPage("message", id).catch(() => null);
    // As they are in this story, because that is what the others get.
    const here = await changedHere(data, openRoleplay(JSON.stringify(item.content)), true);
    const { cast, personas } = here?.roleplay ?? item.content;
    // Those whom somebody else brought have said their own age.
    const own = personas.filter(({ kind }) => kind !== "player").map((one) => one.id);
    const others = cast.map(({ piece }) => piece).filter((one) => !personas.some((persona) => persona.id === one));
    const found = await Promise.all(
      [...own, ...others].map(async (one) => {
        const item = here ? undefined : await data.get<Piece>(one);
        return { piece: here?.pieces.get(one) ?? (item?.state === "open" ? item.content : undefined), isOwn: own.includes(one) };
      }),
    );
    const all = (await data.list<SavedMessage>("message", id)).flatMap((one) => (one.state === "open" ? [one.content] : []));
    if (gone) return;
    people = found.flatMap(({ piece, isOwn }) =>
      piece ? [{ collection: isOwn ? ("persona" as const) : ("character" as const), piece }] : [],
    );
    messages = new Tree(all).branch(newest).messages.filter((one) => !one.hidden && !one.out_of_character);
    story = item.content;
    pictures.want([story.picture, ...people.slice(0, 3).map(({ piece }) => piece.picture)]);
  }

  async function open() {
    const mark = await sharedAs(data, id);
    if (!mark || gone) return;
    try {
      const opened = await openAsHost({ data, vault }, mark, models);
      if (gone) return opened.close();
      if (opened.shared.state === "ended") {
        await finish(data, opened);
        return;
      }
      room = opened;
      opened.store.onchange(look);
      look();
    } catch (error) {
      if (!(error instanceof ApiError && error.code === "not_found")) throw error;
      // The server no longer has it, so the story is theirs alone again.
      await takeBack(data, mark);
    }
  }
  const look = () => (book = room?.book.now);

  // The page belongs to the story, so it keeps the colours of its picture.
  $effect(() => void showPicture(pictures.src(story?.picture), story?.colours));
  onDestroy(() => void showPicture(undefined));

  /** It is still shared, and could not be opened or closed. */
  let isStuck = $state(false);
  const reading = read()
    .then(open)
    .catch((error: unknown) => {
      isStuck = true;
      if (data.problem !== "closed") problem = why(error);
    });

  // Opening it

  let called = $state("");
  let sexual = $state<"yes" | "no" | "">("");
  let past = $state<"now" | "all">("now");
  let soFar = $state("");
  let label = $state("");
  let adults = $state<Adults>();
  /** What the assistant wrote after it had read something private. Nobody gets it before
   * the host has read it over. */
  const unread = $derived(
    marked([
      ...(story ? [{ collection: "chat" as const, parent: null, content: story }] : []),
      ...people.map(({ collection, piece }) => ({ collection, parent: null, content: piece, story: id })),
    ]),
  );
  const isReady = $derived((called.trim() !== "" && adults?.isReady()) || room !== undefined);

  /** What would read what the others write, as they are told. */
  const services = $derived.by(() => {
    void models.ready;
    const shown = (story ? servicesFor(story, models) : []).map((one) => describe(models, one));
    return shown.every((one) => one !== undefined) ? (shown as Described[]) : undefined;
  });

  const readers = $derived([...new Set(services?.map(({ name }) => name))]);

  async function makeLink() {
    if (!story) return;
    busy = true;
    problem = "";
    try {
      if (!room) {
        await adults!.saveAges();
        // Somebody may have written in it in another window.
        await read();
        const isAll = past === "all";
        await openTable(data, togetherApi(vault), vault, {
          chat: id,
          called: called.trim(),
          from: isAll ? null : story.newest,
          opened: story.newest,
          so_far: isAll ? "" : soFar.trim(),
          explicit: sexual === "yes",
        });
        await open();
      }
      const { desk, store } = room!;
      const its = await Promise.all(servicesFor(story, models).map((one) => store.show(one)));
      const { called: host, wants_explicit: explicit } = room!.book.now;
      await desk.invite(label.trim(), { name: story.name, host, services: its, explicit });
      label = "";
      look();
    } catch (error) {
      problem = why(error);
    } finally {
      busy = false;
    }
  }

  let seeing = $state(false);

  // Ending it

  let ending = $state(false);
  let endProblem = $state("");
  async function end() {
    busy = true;
    endProblem = "";
    try {
      // What was written a moment ago goes along.
      const ended = room!;
      await ended.store.meet();
      await ended.desk.end();
      room = book = undefined;
      isStuck = true;
      await finish(data, ended);
      isStuck = false;
      ending = false;
      sexual = "";
      await read();
      toast("Ended. The story is yours alone.");
    } catch (error) {
      endProblem = why(error);
      // It has ended for the others, and only the rest here is left to do.
      if (!room) {
        problem = endProblem;
        ending = false;
      }
    } finally {
      busy = false;
    }
  }

  const links = $derived<readonly OpenLink[]>(book?.links ?? []);
  const cast = $derived(
    people
      .filter(({ collection }) => collection === "character")
      .slice(0, 3)
      .map(({ piece }) => ({ name: piece.name, src: pictures.src(piece.picture), accent: piece.accent ?? undefined })),
  );
  const nameOf = (one: SavedMessage) => one.name || (one.from === "narrator" ? "The narrator" : "Somebody");
</script>

<div class="page">
  <WayBack label={story?.name || "The story"} href={address.play(id)} />
  <header>
    <h1>Play it with others</h1>
    <p class="mut">You stay the host</p>
  </header>
  <Notice>
    The characters answer through your AI, and wait while you are away. Up to five people can join you,
    each with somebody of their own.
  </Notice>

  {#await reading}
    <p role="status">Opening…</p>
  {:then}
    {#if story}
      {#if room && book}
        <Door {room} onchange={look} />
        <section>
          <h2>Who plays</h2>
          <WhoIsIn {room} />
        </section>
      {/if}

      <section class="invite">
        <h2>Invite somebody</h2>
        <p>One link for each person. It opens once and ends after 7 days.</p>
        {#if room && book}
          <Links {room} {links} title={story.name} src={pictures.src(story.picture)} {cast} onchange={look} />
        {:else}
          <div class="questions">
            <div>
              <TextField
                label="What the others call you"
                hint="Only in this story. Your sign-in name is not shown to them."
                autocomplete="off"
                maxlength={LONGEST_NAME}
                bind:value={called}
              />
            </div>
            <div><Adults bind:this={adults} {data} story={id} {people} bind:sexual /></div>
            <div>
              <h3>What do they see of the past?</h3>
              <OptionCards
                label="What do they see of the past?"
                options={[
                  { value: "now", label: "From here on", about: "With a few lines on what happened so far, which you write or read over first." },
                  {
                    value: "all",
                    label: "Everything",
                    about: `${messages.length === 1 ? "The one message" : `All ${messages.length} messages`} until now. You see them here before anything goes.`,
                  },
                ]}
                bind:value={past}
              />
            </div>
            {#if past === "now"}
              <TextArea
                label="What happened so far"
                hint="Everybody who joins reads this. Leave out what they should not know yet."
                rows={4}
                maxlength={LONGEST_SO_FAR}
                bind:value={soFar}
              />
            {:else}
              <details>
                <summary>Read over what they get</summary>
                <!-- A keyboard can scroll it too. -->
                <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                <ol tabindex="0">
                  {#each messages as one (one.id)}
                    <li><b>{nameOf(one)}</b> <Shown text={one.text} /></li>
                  {/each}
                </ol>
                <p class="mut">
                  Scenes with nobody whom you play and with somebody they have not met stay with you, and so
                  does what you hid or said out of character.
                </p>
              </details>
            {/if}
            <p class="mut">
              Your AI answers everybody, so at most {MOST_REPLIES} characters answer each message to begin with.
              “Turns and settings” in the story changes that.
            </p>
          </div>
        {/if}
        <Drafted {data} {unread} onread={read} />
        <div class="make">
          <TextField
            label="Who is it for?"
            hint="Only you see this. You need no more than a word."
            autocomplete="off"
            maxlength={LONGEST_NAME}
            bind:value={label}
          />
          <div class="do">
            <Button
              look={links.length ? "plain" : "main"}
              icon="add"
              {busy}
              disabled={!isReady || isStuck || !services?.length || unread.length > 0}
              onclick={makeLink}
            >
              {links.length ? "A link for somebody else" : "Make a link"}
            </Button>
            <Button aria-haspopup="dialog" onclick={() => (seeing = true)}>What they may see</Button>
          </div>
          {#if services && !services.length}
            <Notice look="warning">
              No AI can answer in this story yet. <a href={address.services}>Add an AI service</a> first.
            </Notice>
          {:else if !services}
            <p class="mut">The AI service of this story cannot be looked up now. Try again once you are connected.</p>
          {/if}
        </div>
        {#if problem}<Notice look="problem">{problem}</Notice>{/if}
        {#if services?.length}
          <p class="reads">
            What they write is read by
            {#each readers as name, at (name)}<span><ModelTag model={name} who="The story" />{at < readers.length - 1 ? "," : "."}</span>{" "}{/each}
            They agree to it first.
          </p>
        {/if}
        <Notice>{ADMIN}</Notice>
      </section>

      {#if room && book}
        <Panel title="Sexual content" icon="shield">
          <Sexual {data} {room} {book} {people} onchange={async () => { await read(); look(); }} />
        </Panel>
        <div><Button icon="stop" onclick={() => ((endProblem = ""), (ending = true))}>End it for everyone</Button></div>
      {/if}
    {:else if problem}<Notice look="problem">{problem}</Notice>{/if}
  {/await}
</div>

<Dialog title="What they may see" side bind:open={seeing}>
  <ul class="sees">
    <li><Icon name="done" size={18} /><span>The story, the time and place, and the Ledger as their own person knows it</span></li>
    <li><Icon name="done" size={18} /><span>Scenes without their person are covered. A tap opens them</span></li>
    <li class="off">
      <Icon name="lock" size={18} />
      <span>The characters’ secrets, the narrator’s plans, all memories and your notes stay with you. The AI knows the secrets and may let one slip</span>
    </li>
  </ul>
</Dialog>

<Dialog title="End it for everyone?" bind:open={ending}>
  <p>
    Nobody can write in it any more. You keep the story as your own, and the others have 30 days to keep
    a copy of what they could read.
  </p>
  {#if endProblem}<Notice look="problem">{endProblem}</Notice>{/if}
  {#snippet actions()}
    <Button onclick={() => (ending = false)}>Cancel</Button>
    <Button look="danger" {busy} onclick={end}>End it</Button>
  {/snippet}
</Dialog>

<style>
  .page {
    display: grid;
    gap: 22px;
    max-width: 760px;
  }
  .page > * {
    min-width: 0;
  }
  header > *,
  h2,
  .invite > p {
    margin: 0;
  }
  .invite {
    display: grid;
    gap: 14px;
  }
  .invite > :global(*) {
    min-width: 0;
  }
  .do {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  h3 {
    margin: 0 0 8px;
    font: 700 19px/1.3 var(--head);
  }
  .mut {
    margin: 0;
    color: var(--mut);
    font-size: 15px;
  }
  .questions,
  .make {
    display: grid;
    gap: 18px;
  }
  .make {
    justify-items: start;
  }
  .reads span {
    /* The point stays with the name. */
    white-space: nowrap;
  }
  .sees {
    display: grid;
    gap: 9px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .sees li {
    display: flex;
    gap: 10px;
  }
  .sees :global(svg) {
    flex: none;
    margin-top: 3px;
    color: var(--ok);
  }
  .sees .off :global(svg) {
    color: var(--mut);
  }
  summary {
    min-height: 44px;
    align-content: center;
    font-weight: 600;
    cursor: pointer;
  }
  ol {
    display: grid;
    gap: 10px;
    max-height: 50dvh;
    margin: 0 0 10px;
    padding: 0 0 0 26px;
    overflow-y: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>
