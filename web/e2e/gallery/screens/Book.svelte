<script lang="ts">
  import Icon from "../../../src/ui/Icon.svelte";
  import type { LedgerLine, Outfit } from "../../../src/ui/ledger";
  import Ledger from "../../../src/ui/Ledger.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import { pages as pagesOf } from "../pages";
  import { type Face, faces } from "./data";
  import { outfits } from "./outfits";

  const who = (id: string, face: Face, name = face.name) => ({ id, ...face, name });
  let pages = $state.raw(
    pagesOf([who("wren", faces.wren, "Wren"), who("ivo", faces.ivo, "Ivo"), who("ottoline", faces.ottoline)], [who("tam", faces.tam)], "The common room").map((page) => ({ ...page, outfits: outfits[page.who.id] ?? [] })),
  );
  let open = $state<string>();

  function change(id: string, line: LedgerLine) {
    pages = pages.map((page) =>
      page.who.id !== id ? page : { ...page, lines: page.lines.some((one) => one.id === line.id) ? page.lines.map((one) => (one.id === line.id ? line : one)) : [...page.lines, line] },
    );
  }
  function keep(id: string, outfit: Outfit) {
    pages = pages.map((page) => (page.who.id !== id ? page : { ...page, outfits: page.outfits.some((one) => one.id === outfit.id) ? page.outfits.map((one) => (one.id === outfit.id ? outfit : one)) : [...page.outfits, outfit] }));
  }
  function drop(id: string, line: LedgerLine) {
    const was = pages;
    pages = pages.map((page) => (page.who.id !== id ? page : { ...page, lines: page.lines.filter((one) => one.id !== line.id), removed: [...(page.removed ?? []), line.name] }));
    toast(`${line.name} is removed`, () => (pages = was));
  }
</script>

<div class="page">
  <a class="back" href="#list"><Icon name="back" size={18} />Back to the story</a>
  <h1>Ledger</h1>
  <h2 class="unseen">Everyone in the story</h2>
  <Ledger {pages} bind:open onchange={change} onremove={drop} onoutfit={keep}
    onallow={(id, name) => (pages = pages.map((page) => (page.who.id !== id ? page : { ...page, removed: page.removed?.filter((one) => one !== name) })))} />
</div>

<style>
  .page { max-width: 880px; }
  .back { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--ink); font-weight: 600; text-decoration: none; }
  h1 { margin-bottom: 18px; }
</style>
