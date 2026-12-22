<script lang="ts">
  import { tick } from "svelte";
  import type { LibraryItem } from "../../protocol/LibraryItem";
  import Button from "../../ui/Button.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Portrait from "../../ui/Portrait.svelte";
  import Switch from "../../ui/Switch.svelte";
  import Shown from "../characters/Shown.svelte";
  import { address } from "../shell/address";
  import { screens } from "../shell/screens";
  import { type Copy, copyItem, NotCopied } from "./copy";
  import type { Library } from "./library.svelte";
  import { partsOf } from "./lines";
  import ReportDialog from "./ReportDialog.svelte";
  import StoryView from "./StoryView.svelte";
  import { dayOf, kindNames, levelNames } from "./words";

  let { library, id }: { library: Library; id: string } = $props();

  let item = $state.raw<LibraryItem>();
  let failed = $state("");
  /** The reader pressed once more, to see something that their choices hide. */
  let anyway = $state(false);
  let spoilers = $state(false);
  let reporting = $state(false);

  const known = $derived(library.entry(id));
  // The item itself may have a higher level than the list had.
  const entry = $derived(item?.entry ?? known);
  const gated = $derived(entry !== undefined && !anyway && !library.isShown(entry));
  const gone = $derived(library.ready && !library.loading && !library.problem && !known);

  // Nothing is fetched for something hidden.
  const wanted = $derived(known !== undefined && !gated ? known.revision : undefined);
  $effect(() => {
    if (wanted === undefined || item?.entry.revision === wanted) return;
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

  const parts = $derived(item && !gated ? partsOf(item.story) : []);
  const hasSecrets = $derived(parts.some(({ secret, lines }) => secret || lines.some((one) => one.secret)));
  const isMine = $derived(library.notes.links.some((link) => link.item === id));

  // Copying

  const taken = $derived(library.notes.taken.find((one) => one.item === id));
  const isUpdate = $derived(taken !== undefined && item !== undefined && item.entry.revision > taken.revision);
  const news = $derived(
    item?.revisions.filter(({ number, note }) => number > (taken?.revision ?? 0) && note) ?? [],
  );
  let busy = $state(false);
  let copied = $state.raw<Copy & { update: boolean }>();
  let done = $state<HTMLElement>();

  async function copy() {
    if (!item) return;
    busy = true;
    failed = "";
    const update = taken !== undefined;
    try {
      copied = { ...(await copyItem(library.api, library.data, item)), update };
      await tick();
      done?.focus();
    } catch (error) {
      failed =
        error instanceof NotCopied
          ? "Something in it breaks the rules of this app, so nothing was copied."
          : library.say(error);
    } finally {
      busy = false;
    }
  }
</script>

<div class="page">
  <div><Button small icon="back" href={address.library}>Library</Button></div>

  {#if !entry}
    <h1>{gone ? "No longer here" : "Library"}</h1>
    {#if gone}
      <p>Whoever made it has withdrawn it, or it was taken down. Copies that people have stay theirs.</p>
    {:else if library.problem}
      <Notice look="problem">{library.problem}</Notice>
    {:else}<p role="status">Opening…</p>{/if}
  {:else if gated}
    <h1>Hidden by what you chose to see</h1>
    <p>
      This is marked {levelNames[entry.level]}{#if entry.themes.length}, with these themes:
        <strong><Shown text={entry.themes.join(", ")} /></strong>{/if}.
    </p>
    <div class="buttons">
      <Button look="main" href={address.library}>Back to the library</Button>
      <Button onclick={() => (anyway = true)}>Open it anyway</Button>
    </div>
  {:else}
    <div class="front" {@attach () => library.want(entry.picture)}>
      {#if entry.kind === "character"}
        <Portrait name={entry.name} src={library.picture(entry.picture)} size="large" />
      {:else if library.picture(entry.picture)}
        <img src={library.picture(entry.picture)} alt="" />
      {/if}
      <div class="about">
        <h1><Shown text={entry.name} /></h1>
        <p class="quiet">
          {kindNames[entry.kind]} by
          <a href={address.libraryCreator(entry.creator.id)}><Shown text={entry.creator.name} /></a>
        </p>
        <p><strong class="level">{levelNames[entry.level]}</strong>
          {#if entry.themes.length}<span>Themes: <Shown text={entry.themes.join(", ")} /></span>{/if}</p>
        {#if entry.summary}<p><Shown text={entry.summary} /></p>{/if}
        {#if entry.tags.length}<p class="quiet"><Shown text={entry.tags.join(", ")} /></p>{/if}
      </div>
    </div>

    {#if isUpdate && !copied}
      <Notice title="There is an update of your copy">
        {#each news as { number, note } (number)}<p class="note"><Shown text={note} /></p>{/each}
        <p class="note">
          Taking it makes a second copy. Your first one stays as it is, with your changes and in your
          stories.
        </p>
      </Notice>
    {/if}
    {#if copied}
      <div bind:this={done} tabindex="-1" role="status">
        <Notice title="It is in your collection">
          <p class="note">
            {copied.update
              ? "The update stands beside your older copy, which you can keep or delete."
              : "It is yours now, to play and to change."}
            {#if copied.missing}
              {copied.missing === 1 ? "One picture" : `${copied.missing} pictures`} could not be brought
              along.
            {/if}
          </p>
          <div class="buttons">
            {#if entry.kind === "scene" && screens.begin}
              <Button look="main" icon="play" href={address.begin(copied.record)}>Begin a story</Button>
            {/if}
            <Button href={address.collection}>Open your collection</Button>
          </div>
        </Notice>
      </div>
    {/if}
    {#if failed}<Notice look="problem">{failed}</Notice>{/if}

    <div class="buttons">
      {#if !copied && (!taken || isUpdate)}
        <Button look="main" icon="copy" {busy} disabled={!item} onclick={copy}>
          {isUpdate ? "Take the update" : "Copy to your collection"}
        </Button>
        {#if isUpdate && taken && taken.passed < entry.revision}
          <Button onclick={() => library.pass(taken, entry.revision)}>Not this one</Button>
        {/if}
      {:else if !copied}
        <Button icon="copy" {busy} disabled={!item} onclick={copy}>Copy it once more</Button>
      {/if}
      {#if isMine}
        <Button icon="edit" href={address.libraryPublish(id)}>Update it</Button>
      {:else}
        <Button icon="warning" onclick={() => (reporting = true)}>Report</Button>
      {/if}
    </div>

    {#if item}
      <section aria-labelledby="inside">
        <h2 id="inside">What is in it</h2>
        {#if hasSecrets}
          <Switch
            label="Show what would spoil it"
            hint="Some of it is meant for the narrator only, and better left alone if you want to play it."
            bind:checked={spoilers}
          />
        {/if}
        <StoryView
          {parts}
          {spoilers}
          picture={(number) => library.picture(item!.pictures[number])}
          want={(number) => library.want(item!.pictures[number])}
        />
      </section>
      <section aria-labelledby="versions">
        <h2 id="versions">Versions</h2>
        <ol>
          {#each item.revisions.toReversed() as { number, note, day } (number)}
            <li>
              <span class="quiet">Version {number}, {dayOf(day)}</span>
              {#if note}<br /><Shown text={note} />{/if}
            </li>
          {/each}
        </ol>
      </section>
    {:else if !failed}<p role="status">Opening…</p>{/if}
  {/if}
</div>

{#if reporting && entry}<ReportDialog {library} {entry} onclose={() => (reporting = false)} />{/if}

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
    max-width: 860px;
  }
  h1,
  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .front {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 22px;
  }
  .front img {
    max-width: min(100%, 340px);
    max-height: 240px;
    border-radius: 6px;
  }
  .about {
    display: grid;
    flex: 1 1 260px;
    gap: 8px;
  }
  .quiet {
    color: var(--mut);
    font-size: 14px;
  }
  .level {
    margin-right: 8px;
    padding: 1px 9px;
    border: 1px solid var(--edge);
    border-radius: 5px;
    font-size: 14px;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .note {
    margin: 0 0 8px;
  }
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    margin-top: 10px;
  }
  ol {
    display: grid;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-wrap: anywhere;
  }
</style>
