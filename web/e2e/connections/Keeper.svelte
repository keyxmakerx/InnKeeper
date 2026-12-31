<script lang="ts">
  import Draft from "../../src/ui/Draft.svelte";
  import type { DraftField } from "../../src/ui/draft";
  import Button from "../../src/ui/Button.svelte";
  import Icon from "../../src/ui/Icon.svelte";
  import IconButton from "../../src/ui/IconButton.svelte";
  import { by, type Town, written } from "./town.svelte";
  let { town, onclose, onpicture }: { town: Town; onclose: () => void; onpicture: () => void } = $props();
  let there = $state(0);
  $effect(() => {
    if (town.asked) { there = written.length; return; }
    const timers = written.map((_, k) => setTimeout(() => { there = k + 1; if (there === written.length) town.asked = true; }, 700 + 330 * k));
    return () => timers.forEach(clearTimeout);
  });
  const fields = $derived(written.slice(0, there).map(({ id, mine, theirs }): DraftField => {
    const other = by(id);
    const state = town.drafts[id];
    return {
      id, ...(state ? { state } : {}), fixed: true,
      name: mine.covered ? "A secret connection" : `${other.name}, ${mine.what}`,
      text: mine.covered ? "Covered, so that it can surprise you. You can look at it on the page." : `${mine.line}${theirs ? `\n${by("vera").short}, for ${other.short}: ${theirs.what}. ${theirs.line}` : ""}`,
      reader: mine.reader === "everyone" ? "Everyone in the scene" : "Only Vera and the narrator",
    };
  }));
  const decided = $derived(written.every(({ id }) => town.drafts[id]));
</script>
<div class="dim"></div>
<section class="sheet" aria-label="Keeper">
  <h2><Icon name="lamp" size={24} />Keeper<span><IconButton icon="close" label="Close" onclick={onclose} /></span></h2>
  <div class="body">
    <p><b class="you">You</b> Who belongs to Vera, and what? Fill it in.</p>
    <p><b>Keeper</b> I read her page and the people of this story. {there < written.length ? "I am writing…" : "Nine things, one of them a secret. Keep what fits."}</p>
    {#if there}<Draft title="Vera Holm" src={by("vera").src} accent="green" {fields} writing={there < written.length} onchange={({ id, state }) => town.decide(id, state)} />{/if}
    {#if decided}<p><b>Keeper</b> Done, on their pages too.</p><div><Button look="main" icon="branch" onclick={onpicture}>See the mind map</Button></div>{/if}
  </div>
</section>
<style>
  .dim { position: absolute; inset: 0; background: color-mix(in srgb, var(--night) 60%, #0000); }
  .sheet { position: absolute; inset: auto 0 0; display: grid; grid-template-rows: auto minmax(0, 1fr); height: 86%; border-radius: var(--r-big) var(--r-big) 0 0; background: var(--drawer); box-shadow: var(--high), 0 0 0 1px var(--line); }
  h2 { display: flex; align-items: center; gap: 9px; padding: 12px 12px 8px 18px; color: var(--acc); }
  h2 span { margin-left: auto; color: var(--ink); }
  .body { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 14px; padding: 4px 18px 20px; overflow-y: auto; }
  b { margin-right: 0.25em; color: var(--acc); font: 700 1.04em/1 var(--head); }
  .you { color: var(--ink); }
  @media (min-width: 641px) { .dim { background: none; } .sheet { inset: auto 18px 18px auto; width: 430px; height: min(680px, calc(100% - 36px)); border-radius: var(--r-big); } }
</style>
