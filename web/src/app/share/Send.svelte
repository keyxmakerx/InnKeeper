<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import type { Shared } from "../../engine/types/Shared";
  import type { KeptShare } from "../../protocol/KeptShare";
  import type { Share } from "../../protocol/Share";
  import type { ShareInfo } from "../../protocol/ShareInfo";
  import AgesField from "../../ui/AgesField.svelte";
  import Button from "../../ui/Button.svelte";
  import Icon from "../../ui/Icon.svelte";
  import { grown } from "../../ui/library";
  import LinkTicket from "../../ui/LinkTicket.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Panel from "../../ui/Panel.svelte";
  import Parcel from "../../ui/Parcel.svelte";
  import Segments from "../../ui/Segments.svelte";
  import Switch from "../../ui/Switch.svelte";
  import TextField from "../../ui/TextField.svelte";
  import { toast } from "../../ui/toasts.svelte.ts";
  import WayBack from "../../ui/WayBack.svelte";
  import Drafted from "../characters/Drafted.svelte";
  import { Pictures } from "../characters/pictures.svelte";
  import Shown from "../characters/Shown.svelte";
  import { saveAge } from "../chat/change";
  import { isCovered } from "../chat/groups";
  import { thingsWaiting } from "../chat/waiting";
  import { ApiError } from "../data";
  import PickMap from "../library/PickMap.svelte";
  import { address, type Shareable } from "../shell/address";
  import type { Inside } from "../shell/screens";
  import { type SealedShare, shareLink } from "../vault";
  import { ShareApi } from "./api";
  import { around, contentsOf, placeAt } from "./contents";
  import Contents from "./Contents.svelte";
  import { dayText } from "./days";
  import { type Chosen, gather, type Gathered, pack, peopleIn, put, sealAgain, someoneIsGone, toRead, writtenAs } from "./gather";
  import Made from "./Made.svelte";
  import { SharedMap } from "./map.svelte";
  import { SharePictures } from "./pictures.svelte";
  import { why } from "./words";
  import { behind } from "../characters/ties";
  import TieTicks from "../characters/TieTicks.svelte";

  let { data, what, id }: Inside & { what: Shareable; id: string } = $props();

  const api = new ShareApi();
  // svelte-ignore state_referenced_locally
  const faces = new Pictures(data);
  let step = $state<"choose" | "look" | "link">("choose");
  let all = $state.raw<Gathered>();
  let busy = $state(false);
  let problem = $state("");
  const back = $derived(what === "story" ? address.write(id) : address.collection);

  // What goes along

  let books = $state<string[]>([]);
  let ties = $state<string[]>([]);
  let messages = $state(false);
  let withoutName = $state(true);
  // svelte-ignore state_referenced_locally
  const map = what === "story" ? new SharedMap(data, id) : undefined;
  onDestroy(() => map?.close());
  /** The note and the instructions. */
  let notes = $state(false);
  let sexual = $state<"no" | "yes" | "">("");
  const explicit = $derived(sexual === "yes");
  let adults = $state(false);
  let unanswered = $state(false);
  /** Typed here, by the id of the person. */
  let ages = $state<Record<string, number | undefined>>({});

  const story = $derived(all && typeof all.what === "object" && "story" in all.what ? all.what.story : undefined);
  const me = $derived(all?.personas.find(({ piece }) => piece.id === story?.playing)?.piece.name);
  /** The story has a map, which goes along or stays. */
  const hasMap = $derived(!!story?.map.on);
  const offered = $derived(all && all.what !== "lorebook" ? all.books : []);
  const chosen = $derived<Chosen>({
    books,
    ties,
    messages,
    map: map?.own,
    without_my_name: withoutName,
    note: notes,
    instructions: notes,
    explicit,
    adults_in_messages: adults,
  });
  const people = $derived(
    (all && explicit ? peopleIn(all, chosen) : []).map((kept) => {
      const { id, name, accent, age, picture } = kept.piece;
      return {
        kept,
        id,
        name: name || "No name",
        src: faces.get(picture),
        accent: accent ?? undefined,
        age: id in ages ? ages[id] : (age ?? undefined),
      };
    }),
  );
  /** The faces that stand for all of it. */
  const shown = $derived((all?.pieces.length ? all.pieces : (all?.cast ?? [])).map(({ piece }) => piece));
  $effect(() => {
    for (const { picture } of shown.slice(0, 4)) faces.want(picture);
    for (const { kept } of people) faces.want(kept.piece.picture);
  });
  const count = (many: number, one: string, more: string) => (many === 1 ? `1 ${one}` : `${many} ${more}`);
  const names = { story: "The story", character: "The character", lorebook: "The lorebook" };
  const kinds = { story: "A story", character: "A character", lorebook: "A lorebook" };
  $effect(() => faces.want(story?.picture ?? null));
  /** What no switch can leave out. */
  const always = $derived.by(() => {
    if (!all) return undefined;
    if (!story) return { name: all.name || names[what], line: "The next step shows all that goes along." };
    const people = count(all.cast.length, "character", "characters");
    return {
      name: "The story, its people and how it begins",
      line: `${people}, ${count(story.openings.length, "way to begin", "ways to begin")}, and all you wrote about the story, also for the narrator`,
    };
  });
  /** What the copy holds as things stand, and what stays behind. */
  const lines = $derived.by(() => {
    if (!all) return [];
    const lore = (pieces: readonly unknown[]) => count(pieces.length, "entry of lore", "entries of lore");
    const its: { text: string; on: boolean }[] = [];
    if (story) its.push({ text: count(all.cast.length, "character", "characters"), on: true });
    if (what === "lorebook") its.push({ text: lore(all.pieces), on: true });
    for (const { book, pieces } of offered) {
      its.push({ text: `${book.name || "A lorebook"}, ${lore(pieces)}`, on: books.includes(book.id) });
    }
    if (hasMap) {
      const places = map?.own?.pick.places.length;
      its.push({ text: places ? `The map, ${count(places, "place", "places")}` : "The map", on: !!map?.own });
    }
    if (story) {
      its.push({ text: count(story.openings.length, "way to begin", "ways to begin"), on: true });
      // As many as the copy would hold: not the hidden ones, and nothing said out of character.
      const told = all.messages.filter((one) => !one.hidden && one.out_of_character === null);
      if (told.length) {
        its.push({ text: count(told.length, "message so far", "messages so far"), on: messages });
        // They are covered while playing, and it is easy to forget that they are there.
        const covered = told.filter(isCovered(story)).length;
        if (covered) {
          its.push({ text: `${covered} of them happened while your character was elsewhere`, on: messages });
        }
        const { others, played } = writtenAs(all);
        const as = (all: string[]) => new Intl.ListFormat("en").format(all);
        if (others.length) {
          its.push({ text: `Also what ${count(others.length, "other person", "other people")} wrote, as ${as(others)}`, on: messages });
        }
        if (played.length) its.push({ text: `Also everything written as ${as(played)}`, on: messages });
      }
      if (story.note?.text || story.instructions || story.closing) {
        its.push({ text: "Your notes to the AI", on: notes });
      }
      // Taking the name out finds the name, its parts and the nicknames on the page, not
      // others. So the ticket never says that the name stays behind, only what happens to it.
      if (all.waiting) its.push({ text: thingsWaiting(all.waiting), on: false });
      if (me && !withoutName) its.push({ text: `The name you play, ${me}`, on: true });
      else if (me && places.length) {
        its.push({ text: `The name you play, in ${count(places.length, "place", "places")}`, on: true });
      } else if (me) its.push({ text: `${me} becomes the reader's name`, on: true });
    }
    return its;
  });

  async function read() {
    all = await gather(data, what, id);
  }
  read().then(
    () => (books = all!.books.map(({ book }) => book.id)),
    (error: unknown) => (problem = why(error)),
  );

  // What it looks like

  let shared = $state.raw<Shared>();
  let packed = $state.raw<{ share: Share; sealed: SealedShare }>();
  let pictures = $state.raw<SharePictures>();
  let made = $state.raw<ShareInfo>();
  onDestroy(() => {
    pictures?.close();
    faces.close();
  });

  /** Saves the ages that were typed, with the characters themselves. */
  async function saveAges() {
    for (const { kept, age } of people) {
      const { piece } = kept;
      if (age === (piece.age ?? undefined)) continue;
      await saveAge(data, what === "story" ? id : undefined, piece.id, age ?? null);
    }
  }

  async function go(to: typeof step) {
    step = to;
    problem = "";
    await tick();
    top?.closest("main")?.scrollTo(0, 0);
    top?.focus({ preventScroll: true });
  }

  /** With everything as it is now. */
  async function packUp() {
    await read();
    shared = put(all!, chosen);
    packed = await pack(data, shared);
    pictures?.close();
    pictures = new SharePictures(packed.share);
  }

  /** What was read over may have changed, so the copy of before must not go. */
  async function packAgain() {
    busy = true;
    try {
      await packUp();
    } catch (error) {
      await go("choose");
      problem = why(error);
    } finally {
      busy = false;
    }
  }

  async function lookOver() {
    problem = "";
    unanswered = !sexual;
    if (unanswered || !people.every(({ age }) => grown(age))) {
      const at = unanswered ? "[data-explicit] input" : "[aria-invalid=true]";
      form?.querySelector<HTMLElement>(at)?.focus();
      return;
    }
    if (explicit && messages && !adults) {
      problem = "Say that everyone in the messages is an adult too, or leave the messages out.";
      return;
    }
    if (explicit && someoneIsGone(all!, chosen)) {
      problem = "Somebody you played in the messages was deleted, so nobody can say their age. Leave out the messages.";
      return;
    }
    busy = true;
    try {
      await saveAges();
      await packUp();
      await go("look");
    } catch (error) {
      problem = why(error);
    } finally {
      busy = false;
    }
  }

  const allPieces = $derived(
    all ? [...[...all.pieces, ...all.cast].map(({ piece }) => piece), ...all.books.flatMap((one) => one.pieces)] : [],
  );
  const known = $derived(all ? [...all.characters, ...all.personas.map(({ piece }) => piece), ...all.tied] : []);
  /** The titles of what stays behind. */
  const leftOut = $derived.by(() => {
    if (!shared) return [];
    const ids = new Set(shared.left_out);
    const sections = [
      ...(story?.sections ?? []).map(({ id, title }) => ({ id, title, of: "" })),
      ...allPieces.flatMap((one) => one.sections.map(({ id, title }) => ({ id, title, of: one.name }))),
    ];
    const titles = sections.flatMap(({ id, title, of }) =>
      ids.has(id) ? [[title || "Untitled", of].filter(Boolean).join(", ")] : [],
    );
    return [...titles, ...behind(allPieces, shared.left_out, known).map(({ label }) => label)];
  });
  const tiesLeftOut = $derived(shared ? behind(allPieces, shared.ties_left_out, known) : []);
  /** To choose from, before the copy is made. */
  const others = $derived.by(() => {
    if (!all || !allPieces.some(({ ties }) => ties?.length)) return [];
    const plain = put(all, { ...chosen, ties: [], map: undefined, messages: false, explicit: false });
    return behind(allPieces, plain.ties_left_out, known);
  });
  /** Someone in the copy has a starting page in the Ledger, which no copy takes along. */
  const beginWith = $derived(
    [...(all?.pieces ?? []), ...(all?.cast ?? [])].some(
      ({ piece: { voice } }) => voice && (voice.ledger.lines.length || voice.ledger.outfits.length),
    ),
  );
  const places = $derived(
    packed && shared
      ? shared.name_left.map((pointer) => {
          const { where, text } = placeAt(packed!.share, pointer);
          return { where, text: around(text, shared!.my_names) };
        })
      : [],
  );

  /** Written by the assistant after it read private things, and not read over yet. */
  const unread = $derived.by(() => {
    if (!all) return [];
    return toRead(all, chosen, what === "story" ? id : undefined);
  });

  // The link

  const secret = $derived(packed?.sealed.secret ?? "");
  const link = $derived(shareLink(location.origin, secret));
  const cover = $derived(packed && contentsOf(packed.share).groups[0]?.pictures[0]);
  let copied = $state(false);
  /** The browser would not copy it. */
  let byHand = $state(false);
  let stopped = $state(false);

  async function send() {
    if (!packed || !all) return;
    busy = true;
    problem = "";
    try {
      const { findHash, blob } = packed.sealed;
      made = await api.make(findHash, blob);
      const { id, last_day } = made;
      const content: KeptShare = { sent: { id, name: all.name, last_day } };
      // Only a name for the list of links. The list works without it.
      await data.save({ collection: "share", parent: null, content }).catch(() => {});
      await go("link");
    } catch (error) {
      problem = why(error);
      if (error instanceof ApiError && error.code === "conflict") {
        packed = { ...packed, sealed: await sealAgain(packed.share) };
      }
    } finally {
      busy = false;
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
      toast("Link copied");
    } catch {
      byHand = true;
      await tick();
      field?.querySelector("input")?.focus();
    }
  }

  async function stop() {
    busy = true;
    problem = "";
    try {
      await api.stop(made!.id);
      stopped = true;
    } catch (error) {
      problem =
        error instanceof ApiError && error.code === "conflict"
          ? "Somebody opened it in the meantime, so it cannot be stopped any more."
          : why(error);
    } finally {
      busy = false;
    }
  }

  let form = $state<HTMLElement>();
  let top = $state<HTMLElement>();
  let field = $state<HTMLElement>();
  const change = (id: string, on: boolean) =>
    (books = on ? [...books, id] : books.filter((one) => one !== id));
</script>

{#snippet parcel(again = false)}
  {#if all}
    <aside class={["side", { again }]} aria-label="The copy as it stands">
      <Parcel
        kind={kinds[what]}
        title={all.name || "No name"}
        src={faces.get(story?.picture ?? null)}
        cast={shown.map(({ name, picture, accent }) => ({
          name: name || "No name",
          src: faces.get(picture),
          accent: accent ?? undefined,
        }))}
        {lines}
        facts={["Opens once", "Ends after 7 days"]}
      />
    </aside>
  {/if}
{/snippet}

<div class="page" bind:this={form}>
  {#if step === "look"}<WayBack label="Share with one person" onclick={() => go("choose")} />
  {:else}<WayBack label={what === "story" ? all?.name || "The story" : "Yours"} href={back} />{/if}
  {#if step === "choose"}
    <h1 tabindex="-1" bind:this={top}>Share with one person</h1>
    <p class="lead">
      They get a copy of their own, and need an account on this server. Nothing is published, and
      what either of you changes later stays separate.
    </p>
    {#if all}
      <div class="two">
        <div class="what">
          <Panel title="What goes along" icon="box">
            <div class="ticks">
              {#if always}
                <div class="always">
                  <div>
                    <strong>{always.name}</strong>
                    <p>{always.line}</p>
                  </div>
                  <span><Icon name="done" size={18} />Always</span>
                </div>
              {/if}
              {#each offered as { book, pieces } (book.id)}
                <Switch
                  label="The lorebook {book.name}"
                  hint={count(pieces.length, "entry of lore", "entries of lore")}
                  bind:checked={() => books.includes(book.id), (on) => change(book.id, on)}
                />
              {/each}
              {#if all.messages.length}
                <Switch
                  label="What happened so far"
                  hint="{count(all.messages.length, 'message', 'messages')}, as you see them now. Not the ones you hid, and nothing said out of character."
                  bind:checked={messages}
                />
              {/if}
              {#if story && (story.note?.text || story.instructions || story.closing)}
                <Switch
                  label="My notes to the AI"
                  hint="Your note for this story and your own instructions."
                  bind:checked={notes}
                />
              {/if}
              {#if map && hasMap}
                <Switch
                  label="The map"
                  hint="What you pick of its places and how they lie. Not who is where, and not who lives where."
                  bind:checked={() => map.on, (on) => void map.put(on)}
                />
                {#if map.opening}<p role="status">Opening the map…</p>{/if}
                {#if map.problem}<Notice look="problem">{map.problem}</Notice>{/if}
              {/if}
              {#if me}
                <Switch
                  label="Without the name you play"
                  hint="“{me}” becomes the name of whoever reads it."
                  bind:checked={withoutName}
                />
              {/if}
              {#if others.length}<TieTicks ties={others} bind:ticked={ties} />{/if}
            </div>
          </Panel>
          {#if map?.on && map.offer && map.pick}
            <Panel title="Its map" icon="map" line="You see it drawn in the next step.">
              <PickMap offer={map.offer} bind:pick={() => map.pick!, (pick) => (map.pick = pick)} secret={map.secret} along="story" />
            </Panel>
          {/if}
        </div>
        {@render parcel()}
        <div class="main">
          <Panel
            title="Is anything in it sexual?"
            icon="eye"
            line="They are told before they see any of it. Nobody else is."
          >
            <div data-explicit>
              <Segments
                label="Is anything in it sexual?"
                options={[{ value: "no", label: "No" }, { value: "yes", label: "Yes" }]}
                bind:value={sexual}
              />
            </div>
            <p class="missing" role="status">{unanswered && !sexual ? "Please answer this one." : ""}</p>
            {#if explicit}
              <div class="ages">
                {#if people.length}
                  <AgesField
                    label="Then everyone has to be 18 or over"
                    {people}
                    onchange={(id, age) => (ages[id] = age)}
                  />
                  <p class="mut">What you type is saved with them, so you are asked only once.</p>
                {/if}
                {#if messages}
                  <Switch
                    look="box"
                    label="So is everyone who appears only in the messages"
                    bind:checked={adults}
                  />
                {/if}
              </div>
            {/if}
          </Panel>
          <Notice>
            The link works once and ends after 7 days. The person who gets the copy can report it for
            90 days. If they do, whoever runs this server can read this one copy, and see that
            it came from you.
          </Notice>
          {#if problem}<Notice look="problem">{problem}</Notice>{/if}
          <div class="row">
            <Button look="main" busy={busy || !!map?.opening} onclick={lookOver}>Look it over</Button>
            <Button href={back}>Cancel</Button>
          </div>
        </div>
      </div>
    {:else if problem}<Notice look="problem">{problem}</Notice>
    {:else}<p role="status">Putting it together…</p>{/if}
  {:else if step === "look" && packed && shared}
    <h1 tabindex="-1" bind:this={top}>This is what they get</h1>
    <p class="lead">
      Read it over. Everything here goes into the copy, and nothing else does.
      {#if story}<code>{"{{user}}"}</code> becomes the name of whoever opens it.{/if}
    </p>
    <div class="two">
      {@render parcel(true)}
      <div class="main">
        <Panel title="Before you make the link" icon="share">
          {#if places.length}
            <Notice look="warning" title="Your name may still be in it">
              <p>
                InnKeeper looks for the name, its parts and the nicknames on your page, not for others.
                Go back to change a text, or share it as it is.
              </p>
              <ul class="dots">
                {#each places as { where, text }}
                  <li><strong><Shown text={where} /></strong> <Shown {text} /></li>
                {/each}
              </ul>
            </Notice>
          {:else if story && messages && withoutName && !shared.my_names.length}
            <Notice look="warning">
              InnKeeper does not know a name of yours in this story, so it took none out.
            </Notice>
          {/if}
          {#if leftOut.length}
            <Notice title="These of yours stay behind, because no AI reads them">
              <ul class="dots">{#each leftOut as one}<li><Shown text={one} /></li>{/each}</ul>
            </Notice>
          {/if}
          {#if tiesLeftOut.length}
            <Notice title="These connections stay behind, because they lead to somebody who doesn’t come along">
              <ul class="dots">{#each tiesLeftOut as one (one.id)}<li><Shown text={one.label} /></li>{/each}</ul>
            </Notice>
          {/if}
          {#if beginWith}
            <Notice title="Stays with you">
              What characters begin a new story with in the Ledger, and their outfits. The copy does not hold it.
            </Notice>
          {/if}
          {#if all?.waiting}
            <Notice title="{thingsWaiting(all.waiting)} {all.waiting === 1 ? 'stays' : 'stay'} with you">
              What you wished for in this story, and secrets that would come out, until they have.
            </Notice>
          {/if}
          {#if hasMap && !map?.own}
            <Notice title="The map stays with you">What you placed and drew on it is not in the copy.</Notice>
          {:else if map?.offer?.maps.some(({ pictures }) => pictures.length)}
            <Notice title="The picture under the map stays with you">The copy has the drawn map.</Notice>
          {/if}
          <Drafted {data} {unread} onread={packAgain} />
          <p>Whoever uses the link first gets the copy, and can pass on what they got.</p>
          {#if problem}<Notice look="problem">{problem}</Notice>{/if}
          <div class="row">
            <Button look="main" icon="share" {busy} disabled={unread.length > 0} onclick={send}>
              Make the link
            </Button>
            <Button disabled={busy} onclick={() => go("choose")}>Change something</Button>
          </div>
        </Panel>
        <Panel title="Everything in it" icon="list">
          <Contents share={packed.share} src={(number) => pictures?.get(number)} />
        </Panel>
      </div>
    </div>
  {:else if made}
    <h1 tabindex="-1" bind:this={top}>Pass this on</h1>
    <div class="last">
      <LinkTicket
        title={all?.name || names[what]}
        src={cover === undefined ? undefined : pictures?.get(cover)}
        link="{location.host}/#share={secret.slice(0, 4)}…{secret.slice(-4)}"
        ends="Ends on {dayText(made.last_day)}"
        cast={shown.map(({ name, picture, accent }) => ({
          name: name || "No name",
          src: faces.get(picture),
          accent: accent ?? undefined,
        }))}
        {stopped}
      >
        <Button look="main" icon={copied ? "done" : "copy"} onclick={copy}>{copied ? "Copied" : "Copy link"}</Button>
        <Button {busy} onclick={stop}>Stop it</Button>
      </LinkTicket>
      {#if byHand && !stopped}
        <div bind:this={field}>
          <TextField
            label="The link"
            hint="Your browser did not let InnKeeper copy it. Copy it from here."
            readonly
            value={link}
            onfocus={(event) => event.currentTarget.select()}
          />
        </div>
      {/if}
      {#if problem}<Notice look="problem">{problem}</Notice>{/if}
      {#if !stopped}
        <p>
          Copy it now, because InnKeeper does not show it again. Send it only to the person it is for,
          in a way you trust. Whoever opens it first gets the copy. Nobody who runs this server can
          read it, unless the person who gets it reports it.
        </p>
      {/if}
      <Panel title="What you have shared" icon="list">
        {#key stopped}<Made {data} {api} />{/key}
      </Panel>
    </div>
  {/if}
</div>

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    justify-items: start;
    max-width: 1080px;
  }
  h1:focus-visible {
    outline: 0;
  }
  .lead {
    max-width: 62ch;
  }
  /* The choices, and beside them the copy as it stands. */
  .two {
    display: grid;
    grid-template: auto 1fr / minmax(0, 1fr) minmax(280px, 360px);
    gap: 16px 28px;
    align-items: start;
    width: 100%;
    margin-top: 12px;
  }
  .what,
  .main,
  .last {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    justify-items: start;
    width: 100%;
  }
  .main > :global(.notice),
  .last > :global(.notice),
  .last > :global(.ticket) {
    width: 100%;
  }
  .last {
    max-width: 720px;
    margin-top: 6px;
  }
  .side {
    position: sticky;
    top: 0;
    grid-column: 2;
    grid-row: 1 / span 2;
  }
  .ticks {
    display: grid;
    gap: 8px;
  }
  .always {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 9px 0;
  }
  .always div {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .always strong {
    font: 600 var(--label-size) / 26px var(--knob-font);
  }
  .always p {
    color: var(--mut);
    font-size: 13.5px;
    line-height: 1.38;
  }
  .always span {
    display: flex;
    flex: none;
    align-items: center;
    align-self: start;
    gap: 6px;
    min-height: 26px;
    color: var(--mut);
    font-size: 13.5px;
  }
  .always :global(svg) {
    color: var(--ok);
  }
  .ages {
    display: grid;
    gap: 10px;
  }
  .mut {
    color: var(--mut);
    font-size: 15px;
  }
  .missing {
    color: var(--bad);
    font-weight: 600;
  }
  /* It stays on the page, to be read aloud when it is filled. */
  .missing:empty {
    margin-top: -12px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .dots {
    display: grid;
    gap: 6px;
    margin: 6px 0 0;
    padding-left: 20px;
    list-style: disc;
    overflow-wrap: anywhere;
  }
  code {
    font-size: 0.95em;
  }
  @media (max-width: 1020px) {
    .two {
      grid-template: none / minmax(0, 1fr);
      gap: 16px;
    }
    /* Below the choices, where it shows what they change. */
    .side {
      position: static;
      grid-area: auto;
      max-width: 440px;
    }
    /* Seen a moment ago, and the button comes first on a small screen. */
    .again {
      display: none;
    }
  }
</style>
