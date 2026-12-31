<script lang="ts">
  import type { Snippet } from "svelte";
  import type { LedgerStart } from "../../protocol/LedgerStart";
  import type { Speaker } from "../../ui/cast";
  import type { LedgerLine, Outfit } from "../../ui/ledger";
  import LedgerSheet from "../../ui/LedgerSheet.svelte";
  import Notice from "../../ui/Notice.svelte";
  import Wardrobe from "../../ui/Wardrobe.svelte";
  import { moodSuggestions } from "../chat/moods";
  import { asBefore, shownLines, shownOutfits, storedLines, storedOutfits, withLine, withoutLine } from "./starting";
  import { same } from "./story/merge";

  type Props = {
    who: Speaker;
    start: LedgerStart;
    /** Theirs, if it is stated. */
    age: number | null;
    onchange: (start: LedgerStart, where: "outfits" | "starts") => void;
    undo: (where: "outfits" | "starts", what: string) => ReturnType<Snippet>;
  };
  let { who, start, age, onchange, undo }: Props = $props();

  // What is on the screen can hold a piece without a name, or a line that is not
  // filled in, and those cannot be stored. It counts until the stored one is
  // changed by something else, such as Undo.
  let typedLines = $state.raw<readonly LedgerLine[]>([]);
  let typedOutfits = $state.raw<readonly Outfit[]>([]);
  // As they were last on the screen.
  let lastLines: readonly LedgerLine[] = [];
  let lastOutfits: readonly Outfit[] = [];
  const lines = $derived.by(() => {
    const typed = typedLines.length > 0 && same(storedLines(typedLines).fits, start.lines);
    return (lastLines = typed ? typedLines : asBefore(lastLines, shownLines(start)));
  });
  const outfits = $derived.by(() => {
    const typed = typedOutfits.length > 0 && same(storedOutfits(typedOutfits).fits, start.outfits);
    return (lastOutfits = typed ? typedOutfits : asBefore(lastOutfits, shownOutfits(start)));
  });
  const left = $derived({ lines: storedLines(lines).left, outfits: storedOutfits(outfits).left });

  function put<T extends { id: string }>(all: readonly T[], one: T): T[] {
    return all.some(({ id }) => id === one.id)
      ? all.map((old) => (old.id === one.id ? one : old))
      : [...all, one];
  }
  function setLines(now: readonly LedgerLine[]) {
    typedLines = now;
    const { fits } = storedLines(now);
    if (!same(fits, start.lines)) onchange({ ...start, lines: fits }, "starts");
  }
  function setOutfits(now: readonly Outfit[]) {
    typedOutfits = now;
    const { fits } = storedOutfits(now);
    if (!same(fits, start.outfits)) onchange({ ...start, outfits: fits }, "outfits");
  }
  const keep = (outfit: Outfit) => setOutfits(put(outfits, outfit));
</script>

{#snippet notSaved(why: readonly string[])}
  {#if why.length}
    <Notice look="warning" title="Not all of this is saved">
      {#each why as one (one)}<p>{one}</p>{/each}
    </Notice>
  {/if}
{/snippet}

<!-- What someone can wear, and what is true of them when a story begins. -->
<section>
  <header><h3>Outfits</h3>{@render undo("outfits", "the outfits")}</header>
  <p>Put on with one press in any story. The Ledger keeps track from there.</p>
  {@render notSaved(left.outfits)}
  <Wardrobe
    accent={who.accent}
    {outfits}
    onchange={keep}
    onremove={({ id }) => setOutfits(outfits.filter((one) => one.id !== id))}
  />
</section>
<section>
  <header><h3>How they begin a story</h3>{@render undo("starts", "how they begin a story")}</header>
  <p>
    Copied into their page of the Ledger when they join a story. Stories they are in already stay as
    they are. What you leave empty is left out.
  </p>
  {@render notSaved(left.lines)}
  <LedgerSheet
    moods={moodSuggestions(age)}
    begins
    page={{ who, place: "", lines: [...lines], outfits: [...outfits] }}
    onchange={(line) => setLines(withLine(lines, line))}
    onremove={(line) => setLines(withoutLine(lines, line))}
    onallow={() => {}}
    onoutfit={keep}
  />
</section>

<style>
  section {
    display: grid;
    gap: 12px;
    margin-top: 26px;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
  }
  h3 {
    font: 700 21px/1.2 var(--head);
  }
  p {
    margin: 0;
    color: var(--mut);
    font-size: 15px;
  }
</style>
