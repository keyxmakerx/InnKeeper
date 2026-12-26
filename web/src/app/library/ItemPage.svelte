<script lang="ts">
  import { tick, untrack } from "svelte";
  import type { LibraryItem } from "../../protocol/LibraryItem";
  import Button from "../../ui/Button.svelte";
  import CharacterCard from "../../ui/CharacterCard.svelte";
  import Dialog from "../../ui/Dialog.svelte";
  import Fold from "../../ui/Fold.svelte";
  import Icon from "../../ui/Icon.svelte";
  import LevelBadge from "../../ui/LevelBadge.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import { screens } from "../shell/screens";
  import Back from "./Back.svelte";
  import { checkItem, type Copy, copyItem, copyMap, NotCopied } from "./copy";
  import Differences from "./Differences.svelte";
  import { Own } from "./holdings.svelte";
  import type { Into } from "./into";
  import IntoStory from "./IntoStory.svelte";
  import type { Library } from "./library.svelte";
  import { type Difference, differences, type Part, piecesOf, secretsIn } from "./lines";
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
    if (item?.entry.kind !== "map" || gated) return false;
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
  let busy = $state(false);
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

  async function copy() {
    if (!item) return;
    if (isMap) {
      asking = false;
      placing = true;
      return;
    }
    busy = true;
    failed = "";
    const update = taken !== undefined;
    try {
      copied = { ...(await copyItem(library.api, library.data, item)), update };
      asking = false;
      await tick();
      done?.focus();
    } catch (error) {
      asking = false;
      failed =
        error instanceof NotCopied
          ? "Something in it breaks the rules of this app, so nothing was copied."
          : library.say(error);
    } finally {
      busy = false;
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
        { parts: readableParts(item.story), pictures: [] },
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
    <Back href={address.library}>Library</Back>
    <h1>{gone ? "No longer here" : "Library"}</h1>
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
      <Button look="main" href={address.library}>Back to the library</Button>
      <Button onclick={() => (anyway = true)}>Open it this once</Button>
    </div>
  </div>
{:else}
  <article>
    {const top = $derived(isMap ? undefined : library.picture(entry.picture))}
    <header class={["darkroom", { face: entry.kind === "character" && top }]}>
      <!-- A map is drawn right below, so its small picture would only say it twice. -->
      <div class={["view", "melts", top ? "shaded" : "unlit"]}>
        {#if top}<img src={top} alt="" class={entry.kind} />{/if}
      </div>
      <div class="over">
        <a class="back" href={address.library}><Icon name="back" size={18} />Library</a>
        <div class="badge"><LevelBadge level={entry.level} large /></div>
        <h1><Shown text={entry.name} /></h1>
        {#if entry.summary}<p class="line"><Shown text={readable(entry.summary, entry.kind === "character" ? entry.name : "")} /></p>{/if}
        <p class="by">
          {kindNames[entry.kind]} by
          <a href={address.libraryCreator(entry.creator.id)}><Shown text={entry.creator.name} /></a>
        </p>
        <div class="row">
          {#if isMap && (copied ?? taken)}
            {const mine = $derived((copied ?? taken)!)}
            {#if isOld && !copied}<Button look="main" onclick={whatIsNew}>See what is new</Button>{/if}
            <Button look={isOld && !copied ? "plain" : "main"} icon="map" href={mapOf(mine)}>Open your copy</Button>
            {#if !isOld || copied}
              <Button icon="copy" disabled={!item || refused} onclick={copy}>Use it in one more story</Button>
            {/if}
          {:else if copied}
            {#if entry.kind === "scene" && screens.begin}
              <Button look="main" icon="play" href={address.begin(copied.record)}>Begin a story</Button>
            {/if}
            <Button look={entry.kind === "scene" && screens.begin ? "plain" : "main"} href={address.collection}>
              Open your collection
            </Button>
          {:else if isOld}
            <Button look="main" onclick={whatIsNew}>See what is new</Button>
            <Button href={address.collection}>Open your collection</Button>
          {:else if taken}
            <Button look="main" href={address.collection}>Open your collection</Button>
            <Button icon="copy" {busy} disabled={!item || refused} onclick={copy}>Copy it once more</Button>
          {:else}
            <Button look="main" icon="copy" {busy} disabled={!item || refused} onclick={copy}>Make it mine</Button>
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
          <Notice look="problem">Something in this map breaks the rules of this app, so it is not shown.</Notice>
        {:else if item}
          {#if isMap}<PublicMap story={item.story} spoilers={spoiled} {picture} {want} />{/if}
          <StoryView parts={front} plain level={2} spoilers={spoiled} {picture} {want} />
          {#if cast.length}
            <h2>Who you will meet</h2>
            <ul class="cast">
              {#each cast as part (part.key)}
                {const piece = $derived(pieces.get(part.key))}
                {const src = $derived(typeof piece?.picture === "number" ? picture(piece.picture) : undefined)}
                <li>
                  <CharacterCard
                    name={part.title}
                    line={readable(piece?.summary ?? "", piece?.voice?.called || part.title)}
                    accent={piece?.accent ?? "gray"}
                    {...src && { src }}
                    onclick={() => {
                      met = part;
                      meeting = true;
                    }}
                  />
                </li>
              {/each}
            </ul>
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
            <Icon name="banner" size={16} />Report this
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
    {:else if changes}<p>The texts are the same as in your copy. Pictures or settings may differ.</p>{/if}
    {#snippet actions()}
      <Button onclick={notNow}>Not this one</Button>
      <Button look="main" icon="copy" {busy} onclick={copy}>Take the new version</Button>
    {/snippet}
  </Dialog>
  {#if placing && item}
    <IntoStory
      data={library.data}
      story={item.story}
      onput={place}
      say={(error) =>
        error instanceof NotCopied
          ? "Something in it breaks the rules of this app, so nothing was copied."
          : library.say(error)}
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
    display: grid;
    min-height: 380px;
    margin: -24px -28px 0;
    color: var(--ink);
  }
  .view {
    --melt: 64px;
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  .shaded {
    background: var(--wine);
  }
  .shaded::after {
    position: absolute;
    inset: 0;
    background: linear-gradient(78deg, color-mix(in srgb, var(--night) 94%, #0000) 5%, color-mix(in srgb, var(--night) 75%, #0000) 48%, #0000 80%);
    content: "";
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  img.character {
    inset: 24px 8% 0 auto;
    width: 300px;
    height: calc(100% - 24px);
    border-radius: var(--r-pic);
    object-position: 50% 0;
  }
  .over {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 8px;
    min-width: 0;
    padding: 60px 30px 74px;
    overflow-wrap: anywhere;
  }
  .back {
    position: absolute;
    top: 12px;
    left: 22px;
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    color: inherit;
    font-weight: 600;
    text-decoration: none;
  }
  .over h1 {
    max-width: 620px;
    font-size: 46px;
    line-height: 1;
  }
  .line {
    max-width: 480px;
    font-size: 17px;
  }
  .by a {
    font-weight: 600;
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
  .cast {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: 18px;
    padding: 0;
    list-style: none;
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
    gap: 7px;
    min-height: 44px;
    margin-top: 18px;
    color: var(--mut);
    font-size: 14px;
    text-decoration: underline;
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
  @media (max-width: 640px) {
    header {
      min-height: 420px;
      margin: -18px -16px 0;
    }
    .over {
      padding: 170px 16px 70px;
    }
    .face .over {
      padding-top: 230px;
    }
    .view::after {
      background: linear-gradient(color-mix(in srgb, var(--night) 56%, #0000), #0000 18%, #0000 30%, color-mix(in srgb, var(--night) 91%, #0000) 62%);
    }
    img,
    img.character {
      inset: 0;
      width: 100%;
      height: 78%;
      border-radius: 0;
      mask-image: linear-gradient(#000 60%, #0000);
    }
    .back {
      top: 4px;
      left: 10px;
    }
    .over h1 {
      font-size: 36px;
    }
    .cols {
      grid-template-columns: minmax(0, 1fr);
      gap: 28px;
    }
    .cast {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }
  }
</style>
