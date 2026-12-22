<script lang="ts">
  import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
  import type { LibraryKind } from "../../protocol/LibraryKind";
  import CharacterCard from "../../ui/CharacterCard.svelte";
  import LongList from "../../ui/LongList.svelte";
  import SceneCard from "../../ui/SceneCard.svelte";
  import { address } from "../shell/address";
  import type { Library } from "./library.svelte";
  import { levelNames } from "./words";

  type Props = {
    library: Library;
    label: string;
    kind: LibraryKind;
    /** Only what the reader's choices show. */
    entries: readonly CatalogueEntry[];
  };
  let { library, label, kind, entries }: Props = $props();

  const lineOf = ({ level, summary }: CatalogueEntry) =>
    [...(level === "sfw" ? [] : [levelNames[level]]), summary].filter(Boolean).join(" · ");

  // As tall as a card gets at this width: its arch, then two lines each for the
  // name and what sums them up.
  const NARROWEST = 148;
  let width = $state(0);
  const rowHeight = $derived.by(() => {
    const column = width / Math.max(1, Math.floor(width / NARROWEST));
    return Math.round((column - 14) * 1.09) + 104;
  });
</script>

<div bind:clientWidth={width}>
  {#if kind === "character"}
    <LongList {label} items={entries} key={({ id }) => id} {rowHeight} columnWidth={NARROWEST}>
      {#snippet row(entry)}
        <div class="card" {@attach () => library.want(entry.picture)}>
          <CharacterCard
            name={entry.name}
            line={lineOf(entry)}
            src={library.picture(entry.picture)}
            href={address.libraryItem(entry.id)}
          />
        </div>
      {/snippet}
    </LongList>
  {:else}
    <LongList {label} items={entries} key={({ id }) => id} rowHeight={270} columnWidth={250}>
      {#snippet row(entry)}
        <div class="card" {@attach () => library.want(entry.picture)}>
          <SceneCard
            title={entry.name}
            line={lineOf(entry)}
            src={library.picture(entry.picture)}
            href={address.libraryItem(entry.id)}
          />
        </div>
      {/snippet}
    </LongList>
  {/if}
</div>

<style>
  .card {
    height: 100%;
    padding: 0 14px 14px 0;
    overflow: hidden;
  }
</style>
