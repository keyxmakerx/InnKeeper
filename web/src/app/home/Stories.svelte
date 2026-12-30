<script lang="ts">
  import Button from "../../ui/Button.svelte";
  import Deleting from "../characters/Deleting.svelte";
  import type { Going } from "../characters/clearing";
  import { SvelteSet } from "svelte/reactivity";
  import Pick from "../../ui/Pick.svelte";
  import PickBar from "../../ui/PickBar.svelte";
  import IconButton from "../../ui/IconButton.svelte";
  import Segments from "../../ui/Segments.svelte";
  import Tile from "../../ui/Tile.svelte";
  import ChangeStory from "../chat/ChangeStory.svelte";
  import type { Pictures } from "../chat/pictures.svelte";
  import { foldersOf } from "../chat/shelf";
  import { whenPlayed } from "../chat/when";
  import inn from "../../ui/scenes/inn.webp";
  import type { Data } from "../data";
  import { address } from "../shell/address";
  import type { OwnStories, Row } from "./own-stories.svelte";

  type Props = { data: Data; stories: OwnStories; pictures: Pictures };
  let { data, stories, pictures }: Props = $props();

  /** As many as fit on a phone's screen. */
  const FIRST = 8;

  let all = $state(false);
  let changing = $state.raw<Row>();
  /** "all", "archive", or the number of a folder. */
  let wanted = $state("all");
  const { rows, unreadable } = $derived(stories);
  const folders = $derived(foldersOf(rows.filter(({ place }) => !place.archived).map(({ place }) => place)));
  const views = $derived([
    { value: "all", label: "All" },
    ...folders.map((label, at) => ({ value: String(at), label })),
    ...(rows.some(({ place }) => place.archived) ? [{ value: "archive", label: "Archive" }] : []),
  ]);
  // The last story can leave a folder.
  const view = $derived(views.some(({ value }) => value === wanted) ? wanted : "all");
  const inView = $derived(
    rows.filter(({ place }) => {
      if (view === "archive" || place.archived) return view === "archive" && place.archived;
      return view === "all" || place.folder === folders[Number(view)];
    }),
  );
  const shown = $derived(all ? inView : inView.slice(0, FIRST));

  // Several at once

  let picking = $state(false);
  const chosen = new SvelteSet<string>();
  /** What was chosen may be gone since. */
  const picks = $derived(
    rows.flatMap(({ id, name }): Going[] => (chosen.has(id) ? [{ id, name, what: "story" }] : [])),
  );
  let deleting = $state.raw<readonly Going[]>();
  /** Also those further down, which then show, so that nothing is chosen out of sight. */
  function chooseAll(on: boolean) {
    if (!on) return chosen.clear();
    all = true;
    for (const { id } of inView) chosen.add(id);
  }
  function stop() {
    picking = false;
    chosen.clear();
  }

  $effect(() => pictures.want(shown.map(({ cover }) => cover)));
</script>

{#if views.length > 1}
  <div class="views"><Segments label="Which stories" options={views} bind:value={() => view, (to) => (wanted = to)} /></div>
{/if}
{#if shown.length > 0}
  <ul>
    {#each shown as row (row.id)}
      {const { id, name, cover, level, played, place } = $derived(row)}
      <li>
        <Pick
          {picking}
          name={name || "No name"}
          chosen={chosen.has(id)}
          onchange={(on) => void (on ? chosen.add(id) : chosen.delete(id))}
        >
          <Tile
            title={name}
            line={whenPlayed(played, Date.now())}
            pinned={place.pinned}
            src={cover ? pictures.src(cover) : inn}
            level={level ?? undefined}
            href={address.play(id)}
          >
            {#snippet corner()}
              <IconButton
                icon="more"
                label="Change {name}"
                aria-haspopup="dialog"
                onclick={() => (changing = row)}
              />
            {/snippet}
          </Tile>
        </Pick>
      </li>
    {/each}
  </ul>
{/if}
{#if shown.length < inView.length || (rows.length > 1 && !picking)}
  <div class="more">
    {#if shown.length < inView.length}
      <Button small onclick={() => (all = true)}>Show all {inView.length}</Button>
    {/if}
    {#if rows.length > 1 && !picking}
      <Button small onclick={() => (picking = true)}>Choose several</Button>
    {/if}
  </div>
{/if}
{#if picking}
  <PickBar
    count={picks.length}
    of={inView.length}
    all={inView.every(({ id }) => chosen.has(id))}
    onall={chooseAll}
    ondone={stop}
  >
    <Button small look="danger" disabled={!picks.length} onclick={() => (deleting = picks)}>
      Delete{picks.length ? ` ${picks.length}` : ""}
    </Button>
  </PickBar>
{/if}
{#if deleting}
  <Deleting
    {data}
    going={deleting}
    ongone={(id) => chosen.delete(id)}
    onclose={() => (deleting = undefined)}
    ondone={stop}
  />
{/if}
{#if unreadable > 0}
  <p>{unreadable === 1 ? "One story" : `${unreadable} stories`} could not be opened. Reloading the page may help.</p>
{/if}
{#if changing}
  <ChangeStory
    {data}
    story={changing}
    folders={foldersOf(rows.map(({ place }) => place))}
    onclose={() => (changing = undefined)}
  />
{/if}

<style>
  .views {
    overflow-x: auto;
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(210px, var(--tile-least, 100%)), 1fr));
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  p {
    color: var(--mut);
  }
</style>
