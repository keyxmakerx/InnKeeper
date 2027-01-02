<script lang="ts">
  import { tick, untrack } from "svelte";
  import type { LibraryItem } from "../../protocol/LibraryItem";
  import Button from "../../ui/Button.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Fold from "../../ui/Fold.svelte";
  import Icon from "../../ui/Icon.svelte";
  import LevelBadge from "../../ui/LevelBadge.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Portrait from "../../ui/Portrait.svelte";
  import inn from "../../ui/scenes/inn.webp";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import Back from "./Back.svelte";
  import { checkItem, type Copy, copyItem, copyMap, NotCopied } from "./copy";
  import Differences from "./Differences.svelte";
  import { Own } from "./holdings.svelte";
  import FollowButton from "./FollowButton.svelte";
  import type { Into } from "./into";
  import IntoStory from "./IntoStory.svelte";
  import type { Library } from "./library.svelte";
  import { type Difference, differences, mapsOf, type Part, piecesOf, secretsIn } from "./lines";
  import { copyAndPlay, isPlayable, play, whyNotCopied } from "./play";
  import PublicMap from "./PublicMap.svelte";
  import { booksOf, draft, find } from "./publish";
  import { readable } from "../characters/filled-in";
  import { readableParts } from "./reading";
  import ReportDialog from "./ReportDialog.svelte";
  import StoryView from "./StoryView.svelte";
  import { dayOf, kindNames } from "./words";

  let { library, id }: { library: Library; id: string } = $props();

  let item = $state.raw<LibraryItem>();
  let failed = $state("");
  /** The reader pressed once more, to see something that their choices hide. */
  let anyway = $state(false);
  let spoiled = $state(false);
  let reporting = $state(false);

  const known = $derived(library.entry(id));
  // The item itself may have a higher level than the list had.
  const entry = $derived(item?.entry ?? known);
  const gated = $derived(entry !== undefined && !anyway && !library.isShown(entry));
  $effect(() => {
    if (item && !gated) library.saw([item.entry]);
  });
  const gone = $derived(library.ready && !library.loading && !library.problem && !known);

  // Nothing is fetched for something hidden.
  const wanted = $derived(known !== undefined && !gated ? known.revision : undefined);
  $effect(() => {
    // Once for each version in the list. The item may be newer than the list by now.
    if (wanted === undefined || untrack(() => item?.entry.revision) === wanted) return;
    failed = "";
    let left = false;
    library.api.item(id).then(
      (found) => {
        if (!left) item = found;
      },
      (error) => {
        if (!left) failed = library.say(error);
      },
    );
    return () => (left = true);
  });
  $effect(() => {
    if (entry && !gated) library.want(entry.picture);
  });

  // What is in it

  /** A map that breaks a rule, such as how much may be on it, is not even drawn. */
  const refused = $derived.by(() => {
    if (!item || !mapsOf(item.story) || gated) return false;
    try {
      checkItem(item);
      return false;
    } catch (error) {
      if (error instanceof NotCopied) return true;
      throw error;
    }
  });
  const parts = $derived(item && !gated && !refused ? readableParts(item.story) : []);
  /** What the top of the page already says. */
  const SAID = ["In one line", "Tags", "Portrait", "Picture"];
  /** What the drawn map shows. */
  const DRAWN = ["Place", "Name of the map", "Lies in", "Floor", "Written on the ground"];
  const isMap = $derived(entry?.kind === "map");
  const front = $derived(
    parts
      .filter(({ group }) => group === "front")
      .map((part) => ({ ...part, lines: part.lines.filter(({ key, label }) => !SAID.includes(key) && !(isMap && DRAWN.includes(label))) })),
  );
  const cast = $derived(parts.filter(({ group, secret }) => group === "cast" && (spoiled || !secret)));
  const books = $derived(parts.filter(({ group }) => group === "book"));
  const loreOf = (book: Part) =>
    parts.filter((one) => one.group === "lore" && one.book === book.book && (spoiled || !one.secret));
  const pieces = $derived(new Map(item ? piecesOf(item.story).map((one) => [`piece ${one.number}`, one]) : []));
  const secrets = $derived(secretsIn(parts));
  const picture = (number: number) => library.picture(item?.pictures[number]);
  const want = (number: number) => library.want(item?.pictures[number]);
  $effect(() => {
    for (const { key } of cast) {
      const portrait = pieces.get(key)?.picture;
      if (typeof portrait === "number") want(portrait);
    }
  });
  let met = $state.raw<Part>();
  let meeting = $state(false);

  // Copying

  const isMine = $derived(library.notes.links.some((link) => link.item === id));
  const taken = $derived(library.notes.taken.find((one) => one.item === id));
  const isOld = $derived(taken !== undefined && item !== undefined && item.entry.revision > taken.revision);
  const newest = $derived(item?.revisions.at(-1));
  const news = $derived(
    item?.revisions.filter(({ number, note }) => number > (taken?.revision ?? 0) && note).toReversed() ?? [],
  );
  let busy = $state<"play" | "keep">();
  let copied = $state.raw<Copy & { update: boolean }>();
  let done = $state<HTMLElement>();

  /** A map goes into a story, which the reader picks. */
  let placing = $state(false);
  async function place(into: Into) {
    if (!item) return;
    const update = taken !== undefined;
    copied = { ...(await copyMap(library.api, library.data, item, into)), update };
    await tick();
    done?.focus();
  }
  const mapOf = ({ story, record }: { story?: string; record: string }) =>
    story ? address.map(story, record) : address.start;

  async function copy(andPlay = false) {
    if (!item || busy) return;
    if (isMap) {
      asking = false;
      placing = true;
      return;
    }
    busy = andPlay ? "play" : "keep";
    failed = "";
    const update = taken !== undefined;
    try {
      if (andPlay) return void (await copyAndPlay(library, item));
      copied = { ...(await copyItem(library.api, library.data, item)), update };
      asking = false;
      await tick();
      done?.focus();
    } catch (error) {
      asking = false;
      failed = whyNotCopied(library, error);
    } finally {
      busy = undefined;
    }
  }

  let asking = $state(false);
  /** Undefined while it is being found out, and null if it cannot be. */
  let changes = $state.raw<Difference[] | null>();
  let hiddenToo = $state(false);
  const secretChanges = $derived(changes?.filter(({ secret }) => secret).length ?? 0);

  /** The user's copy as it is now, beside the newest version. */
  async function whatIsNew() {
    asking = true;
    hiddenToo = false;
    changes = undefined;
    if (!item || !taken) return;
    // What became of a map in its story is no longer one thing to compare.
    if (item.entry.kind === "map") return void (changes = null);
    const own = new Own(library.data);
    try {
      await own.open();
      const source = find({ kind: item.entry.kind, id: taken.record }, own.all);
      if (!source) throw new Error("gone");
      const ticked = booksOf(source, own.all).map(({ book }) => book.id);
      const { story } = draft(source, own.all, ticked, {}, taken.numbers);
      // A copy has pictures with ids of its own, so only their places compare.
      changes = differences(
        { parts: readableParts(story), pictures: [] },
        // What became of a map since then is no longer one thing to compare.
        { parts: readableParts(item.story).filter(({ group }) => group !== "map"), pictures: [] },
      ).filter(({ setting }) => !setting);
    } catch {
      changes = null;
    } finally {
      own.close();
    }
  }

  async function notNow() {
    asking = false;
    if (taken && entry) await library.pass(taken, entry.revision);
  }
</script>

{#if !entry}
  <div class="plainly">
    <Back />
    <h1>{gone ? "No longer here" : "Find"}</h1>
    {#if gone}
      <p>Whoever made it has withdrawn it, or it was taken down. Copies that people have stay theirs.</p>
    {:else if library.problem}
      <Notice look="problem">{library.problem}</Notice>
    {:else}<p role="status">Opening…</p>{/if}
  </div>
{:else if gated}
  <div class="gate">
    <div class="badge"><LevelBadge level={entry.level} large /></div>
    <h1><Shown text={entry.name} /></h1>
    <p>
      You chose not to see things like this{#if entry.themes.length}, with these themes:{:else}.{/if}
    </p>
    <ul class="tags">
      {#each entry.themes as theme (theme)}<li><Shown text={theme} /></li>{/each}
    </ul>
    <div class="row">
      <Button look="main" href={address.library}>Back to Find</Button>
      <Button onclick={() => (anyway = true)}>Open it this once</Button>
    </div>
  </div>
{:else}
  <article>
    <!-- A scene without a picture shows what stands behind it while it is played. -->
    {const plain = $derived(entry.kind === "scene" && !entry.picture)}
    {const top = $derived(isMap ? undefined : plain ? inn : library.picture(entry.picture))}
    {const mine = $derived(copied ?? taken)}
    <header class={{ face: entry.kind === "character", bare: (!entry.picture && !plain) || isMap }}>
      <!-- A map is drawn right below, so its small picture would only say it twice. -->
      {#if (entry.picture || plain) && !isMap}
        <div class={["view", "melts", { unlit: !top }]}>{#if top}<img src={top} alt="" />{/if}</div>
      {/if}
      <a class="back" href={address.library} aria-label="Back to Find"><Icon name="back" /></a>
      <div class="over">
        <h1><Shown text={entry.name} /></h1>
        <p class="by">
          {kindNames[entry.kind]} by
          <a href={address.libraryCreator(entry.creator.id)}><Shown text={entry.creator.name} /></a>{#if entry.kind === "scene" && cast.length}{cast.length === 1 ? ". One person" : `. ${cast.length} people`}{/if}
        </p>
        <div class="marks">
          <LevelBadge level={entry.level} large />
          {#if !isMine}<FollowButton {library} creator={entry.creator.id} name={entry.creator.name} />{/if}
        </div>
        {#if entry.summary}<p class="line"><Shown text={readable(entry.summary, entry.kind === "character" ? entry.name : "")} /></p>{/if}
        <div class="row">
          {#if isMap}
            {#if mine}
              {#if isOld && !copied}<Button look="main" onclick={whatIsNew}>See what is new</Button>{/if}
              <Button look={isOld && !copied ? "plain" : "main"} icon="map" href={mapOf(mine)}>Open your copy</Button>
              {#if !isOld || copied}
                <Button icon="copy" disabled={!item || refused} onclick={() => copy()}>Use it in one more story</Button>
              {/if}
            {:else}
              <Button look="main" icon="map" disabled={!item || refused} onclick={() => copy()}>Put it in a story</Button>
            {/if}
          {:else}
            {const plays = $derived(isPlayable(entry.kind))}
            {const news = $derived(isOld && !copied)}
            {#if news}<Button look="main" onclick={whatIsNew}>See what is new</Button>{/if}
            {#if plays}
              <Button
                look={news ? "plain" : "main"}
                icon="play"
                busy={busy === "play"}
                disabled={busy === "keep" || (!mine && (!item || refused))}
                onclick={() => (mine ? play(mine.record) : copy(true))}>Play</Button
              >
            {/if}
            {#if mine}
              <Button look={news || plays ? "plain" : "main"} href={address.collection}>Open your collection</Button>
              {#if !news && !copied}
                <Button icon="copy" busy={busy === "keep"} disabled={busy === "play" || !item || refused} onclick={() => copy()}>Copy it once more</Button>
              {/if}
            {:else}
              <Button look={plays ? "plain" : "main"} busy={busy === "keep"} disabled={busy === "play" || !item || refused} onclick={() => copy()}>
                Keep for later
              </Button>
            {/if}
          {/if}
          {#if isMine}
            <Button icon="edit" href={address.libraryPublish(id)}>Publish a new version</Button>
          {/if}
        </div>
      </div>
    </header>

    <div class="cols">
      <div class="main">
        {#if copied}
          <div bind:this={done} tabindex="-1" role="status">
            <Notice title={isMap ? "It is in your story" : "It is in your collection"}>
              {isMap
                ? "The map is yours now, to play on and to change. You find it under “Other maps of this story” too."
                : copied.update
                ? "The new version stands beside your older copy. Your stories go on with the older one."
                : "It is yours now, to play and to change."}
              {#if copied.missing}
                {copied.missing === 1 ? "One picture" : `${copied.missing} pictures`} could not be brought along.
              {/if}
              {#if !copied.noted}
                Your browser could not note where it came from, so you will not be told about new versions.
              {/if}
            </Notice>
          </div>
        {/if}
        {#if failed}<Notice look="problem">{failed}</Notice>{/if}

        {#if refused}
          <Notice look="problem">Something in {isMap ? "this map" : "it"} breaks the rules of this app, so it is not shown.</Notice>
        {:else if item}
          {#if isMap}<PublicMap story={item.story} spoilers={spoiled} {picture} {want} />{/if}
          {#if cast.length}
            <h2>Who you meet</h2>
            <ul class="cast">
              {#each cast as part (part.key)}
                {const piece = $derived(pieces.get(part.key))}
                {const src = $derived(typeof piece?.picture === "number" ? picture(piece.picture) : undefined)}
                <li>
                  <button
                    type="button"
                    onclick={() => {
                      met = part;
                      meeting = true;
                    }}
                  >
                    <Portrait name={part.title} accent={piece?.accent ?? "gray"} {...src && { src }} size="full" />
                    <b><Shown text={part.title} /></b>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
          <StoryView parts={front} plain level={2} spoilers={spoiled} {picture} {want} />
          {#if !isMap && mapsOf(item.story)}
            <h2>The map</h2>
            <PublicMap story={item.story} spoilers={spoiled} {picture} {want} />
          {/if}
          {#if books.length}
            <h2>What comes with it</h2>
            {#each books as book (book.key)}
              {const lore = $derived(loreOf(book))}
              <Fold title={book.title} count={lore.length}>
                <StoryView parts={[book]} plain {picture} {want} />
                <StoryView parts={lore} spoilers={spoiled} {picture} {want} />
              </Fold>
            {/each}
          {/if}
          {#if secrets}
            <div class="spoiler">
              <p>
                <b>Kept from whoever plays.</b>
                {secrets === 1 ? "One part" : `${secrets} parts`} that would spoil it for you{!spoiled
                  ? ""
                  : secrets === 1
                    ? " now shows in its place"
                    : " now show in their places"}.
              </p>
              <Button small icon={spoiled ? "hide" : "show"} onclick={() => (spoiled = !spoiled)}>
                {spoiled ? "Hide them" : "Show anyway"}
              </Button>
            </div>
          {/if}
        {:else if !failed}<p role="status">Opening…</p>{/if}
      </div>
      <aside>
        <dl>
          {#if entry.themes.length}
            <dt>Themes</dt>
            <dd><Shown text={entry.themes.join(", ")} /></dd>
          {/if}
          {#if entry.tags.length}
            <dt>Tags</dt>
            <dd>
              <ul class="tags">{#each entry.tags as tag (tag)}<li><Shown text={tag} /></li>{/each}</ul>
            </dd>
          {/if}
          {#if newest}
            <dt>Newest version</dt>
            <dd>
              Version {newest.number}, {dayOf(newest.day)}
              {#if newest.note}<p class="mut"><Shown text={newest.note} /></p>{/if}
            </dd>
          {/if}
        </dl>
        {#if !isMine}
          <button class="report" type="button" onclick={() => (reporting = true)}>
            <Icon name="banner" size={20} />
            <span><b>Something wrong with it?</b><span class="mut">Tell whoever runs this server</span></span>
            <Icon name="next" size={18} />
          </button>
        {/if}
      </aside>
    </div>
  </article>

  <Dialog bind:open={meeting} wide title={met?.title ?? ""}>
    {#if met}<StoryView parts={[met]} plain spoilers={spoiled} {picture} {want} />{/if}
    {#snippet actions()}<Button look="main" onclick={() => (meeting = false)}>Done</Button>{/snippet}
  </Dialog>
  <Dialog bind:open={asking} wide title="What is new in version {entry.revision}">
    <p class="mut">
      You get it as a second copy. The one you have stays as it is, with what you changed and in the
      stories you are playing.
    </p>
    {#each news as { number, note } (number)}
      <p class="said"><b>Version {number}</b> <Shown text={note} /></p>
    {/each}
    {#if changes === undefined}<p role="status">Comparing it with your copy…</p>
    {:else if changes?.length}
      <h3>Beside your copy as it is now</h3>
      <Differences all={changes.filter(({ secret }) => hiddenToo || spoiled || !secret)} />
      {#if secretChanges && !hiddenToo && !spoiled}
        <div class="spoiler">
          <p>{secretChanges === 1 ? "One more change" : `${secretChanges} more changes`} would spoil it.</p>
          <Button small icon="show" onclick={() => (hiddenToo = true)}>Show anyway</Button>
        </div>
      {/if}
    {:else if changes}<p>The texts are the same as in your copy. Pictures, settings or the map may differ.</p>{/if}
    {#snippet actions()}
      <Button onclick={notNow}>Not this one</Button>
      <Button look="main" icon="copy" busy={busy === "keep"} onclick={() => copy()}>Take the new version</Button>
    {/snippet}
  </Dialog>
  {#if placing && item}
    <IntoStory
      data={library.data}
      story={item.story}
      onput={place}
      say={(error) => whyNotCopied(library, error)}
      onclose={() => (placing = false)}
    />
  {/if}
  {#if reporting}<ReportDialog {library} {entry} onclose={() => (reporting = false)} />{/if}
{/if}

<style>
  .badge {
    margin-bottom: 8px;
  }
  .plainly {
    display: grid;
    gap: 16px;
    max-width: 760px;
  }
  header {
    position: relative;
    margin: -24px -28px 0;
    padding: 0 28px;
  }
  .view {
    --melt: 120px;
    height: 330px;
    margin: 0 -28px;
    overflow: hidden;
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .face img {
    object-position: 50% 12%;
  }
  .back {
    position: absolute;
    top: 12px;
    left: 18px;
    display: grid;
    place-items: center;
    width: 46px;
    height: 46px;
    border-radius: var(--r);
    background: var(--panel);
    color: var(--ink);
  }
  /* The ring lies on its own ground, since any colour can be in the picture. */
  .back:focus-visible {
    outline: 2px solid var(--ink);
    outline-offset: -4px;
  }
  :is(.back, .cast button, .report):active {
    opacity: 0.7;
  }
  .over {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    min-width: 0;
    padding: 12px 0 22px;
    overflow-wrap: anywhere;
  }
  .bare .over {
    padding-top: 72px;
  }
  .over h1 {
    max-width: 720px;
  }
  .line {
    max-width: 62ch;
    font-size: 17px;
  }
  .by {
    color: var(--mut);
  }
  .by a {
    font-weight: 600;
  }
  .marks {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 8px;
  }
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 260px;
    gap: 44px;
    max-width: 1040px;
    padding-top: 6px;
  }
  .main {
    min-width: 0;
  }
  h2 {
    margin: 32px 0 10px;
  }
  .main > h2:first-child {
    margin-top: 0;
  }
  /* Faces beside each other, and more of them under the finger. */
  .cast {
    display: flex;
    gap: 12px;
    margin: 0 -28px;
    padding: 6px 28px 10px;
    overflow-x: auto;
    list-style: none;
    scrollbar-width: thin;
  }
  .cast li {
    flex: none;
    width: 104px;
  }
  .cast button {
    display: grid;
    align-content: start;
    gap: 6px;
    width: 100%;
    font-size: 15px;
    line-height: 1.2;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .cast button:hover b {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .spoiler {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 18px;
    padding: 12px 14px;
    border-radius: var(--r);
    background: var(--soft);
  }
  dt {
    margin-top: 18px;
    color: var(--mut);
    font-size: 14px;
  }
  dt:first-child {
    margin-top: 0;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .mut {
    color: var(--mut);
  }
  .said {
    margin: 10px 0;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }
  .tags li {
    padding: 5px 11px;
    border-radius: var(--r);
    background: var(--soft);
    font-size: 14px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .report {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 60px;
    margin-top: 18px;
    padding: 8px 4px;
    border-bottom: 1px solid var(--line);
    border-image: var(--rule) 1;
    text-align: left;
  }
  .report > :global(svg:first-child) {
    flex: none;
    color: var(--acc);
  }
  .report > span {
    display: grid;
    flex: 1;
    font-size: 15px;
    line-height: 1.3;
  }
  .report:hover b {
    text-decoration: underline 1px;
    text-underline-offset: 3px;
  }
  .gate {
    max-width: 520px;
    margin: 10vh auto 0;
    overflow-wrap: anywhere;
  }
  .gate h1 {
    margin-bottom: 14px;
  }
  .gate .tags {
    margin: 12px 0 20px;
  }
  /* A portrait is tall, so that it stands beside the words where there is room. */
  @media (min-width: 641px) {
    header.face:not(.bare) {
      display: grid;
      grid-template-columns: 300px minmax(0, 1fr);
      gap: 30px;
      padding-left: 0;
    }
    .face .view {
      --melt: 60px;
      height: 360px;
      margin: 0;
    }
    .face:not(.bare) .over {
      padding-top: 40px;
    }
  }
  @media (max-width: 640px) {
    header {
      margin: -16px -16px 0;
      padding: 0 16px;
    }
    .view {
      --melt: 90px;
      height: 250px;
      margin: 0 -16px;
    }
    .face .view {
      height: 320px;
    }
    .back {
      top: 10px;
      left: 10px;
    }
    .cols {
      grid-template-columns: minmax(0, 1fr);
      gap: 28px;
    }
    .cast {
      margin: 0 -16px;
      padding-inline: 16px;
    }
    .cast li {
      width: 84px;
    }
  }
</style>
