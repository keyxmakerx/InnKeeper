<script lang="ts">
  import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
  import type { WallItem } from "../../ui/library";
  import LibraryWall from "../../ui/LibraryWall.svelte";
  import inn from "../../ui/scenes/inn.webp";
  import { accents } from "../../ui/theme";
  import { address } from "../shell/address";
  import type { Library } from "./library.svelte";
  import { readable } from "../characters/filled-in";

  type Props = {
    library: Library;
    /** Only what the reader's choices show. */
    entries: readonly CatalogueEntry[];
  };
  let { library, entries }: Props = $props();

  /** So many at a time, because a library can hold thousands. */
  const STEP = 40;
  const some = $derived(entries.slice(0, library.steps * STEP));
  $effect(() => {
    for (const { picture } of some) library.want(picture);
  });

  const kinds = { character: "person", scene: "scene", lorebook: "lore", map: "map" } as const;
  /** The catalogue names no colour, so each thing keeps one by its id. */
  const accentOf = (id: string) => accents[parseInt(id.slice(0, 4), 16) % accents.length] ?? "gray";
  const taken = $derived(new Map(library.notes.taken.map((one) => [one.item, one.revision])));

  const items = $derived(
    some.map((entry): WallItem => {
      // Without a picture, what stands behind it while it is played.
      const src = entry.kind === "scene" && !entry.picture ? inn : library.picture(entry.picture);
      const mine = taken.get(entry.id);
      return {
        id: entry.id,
        kind: kinds[entry.kind],
        title: entry.name,
        line: readable(entry.summary, entry.kind === "character" ? entry.name : ""),
        by: entry.creator.name,
        href: address.libraryItem(entry.id),
        accent: accentOf(entry.id),
        level: entry.level,
        ...(src && { src }),
        ...(mine !== undefined && { mine: entry.revision > mine ? "old" : "copy" }),
      };
    }),
  );

  /** Brings more in before the end is reached. */
  function nearEnd(end: HTMLElement) {
    const watcher = new IntersectionObserver(
      (seen) => {
        if (seen.some(({ isIntersecting }) => isIntersecting)) library.steps += 1;
      },
      { rootMargin: "600px" },
    );
    watcher.observe(end);
    return () => watcher.disconnect();
  }
</script>

<LibraryWall {items} />
{#if some.length < entries.length}
  <!-- A new one each time, so that it is noticed when it is still in sight. -->
  {#key some.length}<div class="end" {@attach nearEnd}></div>{/key}
{/if}

<style>
  .end {
    height: 1px;
  }
</style>
