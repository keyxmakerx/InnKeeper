<script lang="ts">
  import Icon from "../../../src/ui/Icon.svelte";
  import type { LedgerPage, Outfit } from "../../../src/ui/ledger";
  import LedgerSheet from "../../../src/ui/LedgerSheet.svelte";
  import Portrait from "../../../src/ui/Portrait.svelte";
  import { toast } from "../../../src/ui/toasts.svelte.ts";
  import Wardrobe from "../../../src/ui/Wardrobe.svelte";
  import { faces } from "./data";
  import { outfits } from "./outfits";

  const wren = { id: "wren", ...faces.wren!, name: "Wren" };
  let mine = $state.raw(outfits.wren!);
  let page = $state.raw<LedgerPage>({
    who: wren,
    place: "",
    lines: [
      { id: "worn", name: "Clothing", fixed: true, pieces: outfits.wren![0]!.pieces },
      { id: "carries", name: "Carries", text: "The keys to every room but one" },
      { id: "health", name: "Health", now: 50, most: 50 },
    ],
  });

  const keep = (outfit: Outfit) => (mine = mine.some((one) => one.id === outfit.id) ? mine.map((one) => (one.id === outfit.id ? outfit : one)) : [...mine, outfit]);
</script>

<div class="page">
  <a class="back" href="#list"><Icon name="back" size={18} />Characters</a>
  <header><Portrait {...wren} size="large" /><div><h1>Wren Aldous</h1><p>Runs the inn. Hard to lie to.</p></div></header>
  <p class="rest">Her picture, sections and voice stand here, as on every character’s page.</p>

  <section>
    <h2>What she wears</h2>
    <p>Outfits you can put on her with one press, in any story. The Ledger keeps track from there.</p>
    <Wardrobe named="Wren" accent={wren.accent} outfits={mine} onchange={keep} onremove={(outfit) => {
      const was = mine;
      mine = mine.filter((one) => one.id !== outfit.id);
      toast(`${outfit.name} is deleted`, () => (mine = was));
    }} />
  </section>
  <section>
    <h2>How she begins a story</h2>
    <p>Copied into her page of the Ledger when a new story starts. Stories you are already playing stay as they are.</p>
    <LedgerSheet begins page={{ ...page, outfits: mine }} onoutfit={keep} onallow={() => {}}
      onchange={(line) => (page = { ...page, lines: page.lines.some((one) => one.id === line.id) ? page.lines.map((one) => (one.id === line.id ? line : one)) : [...page.lines, line] })}
      onremove={(line) => (page = { ...page, lines: page.lines.filter((one) => one.id !== line.id) })} />
  </section>
</div>

<style>
  .page { max-width: 720px; }
  .back { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--ink); font-weight: 600; text-decoration: none; }
  header { display: flex; align-items: center; gap: 18px; margin: 8px 0 18px; }
  p { max-width: 60ch; margin-top: 4px; color: var(--mut); }
  .rest { padding: 14px 16px; border: 1.5px dashed var(--edge); border-radius: var(--r); }
  section { padding-top: 32px; }
  section > p { margin-bottom: 14px; }
</style>
